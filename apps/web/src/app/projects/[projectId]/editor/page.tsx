"use client";

/**
 * B7 — native clip editor.
 *
 * Replaces the legacy placeholder with a real editing surface built on the
 * typed edit-document model (no third-party iframe, ADR-001/ADR-002 native
 * rendering path):
 *
 *  - loads the head revision (or the synthesized bootstrap document);
 *  - every user action produces ONE typed `EditCommand`, applied locally for
 *    immediate preview and buffered until Save posts the batch to
 *    `POST /api/v1/clips/:id/edits` (server-authoritative, PROP-06);
 *  - caption cues can be seeded from the clip's transcript
 *    (`POST /api/v1/clips/:id/captions/seed`, the B2 → B7 generator path);
 *  - a signed preview URL + crop overlay make reframing visible.
 *
 * Direction is per cue (`dir` attribute), so Arabic renders RTL regardless of
 * the UI locale; embedded Latin stays LTR inside the RTL run.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, Play, Save, Sparkles } from "lucide-react";
import {
  applyCommands,
  isArabicText,
  MAX_COMMANDS_PER_BATCH,
  PROFILE_REGISTRY,
  type CaptionCue,
  type EditCaptionStyle,
  type EditCommand,
  type EditDocumentV1,
} from "@spikeclip/shared";
import { useProjectDetails } from "@/application/hooks/use-projects";
import { editApi } from "@/infrastructure/api/edit-api.client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { CaptionCueTable } from "@/presentation/components/editor/CaptionCueTable";
import { CropControls } from "@/presentation/components/editor/CropControls";
import { SegmentControls } from "@/presentation/components/editor/SegmentControls";
import { resolveClipId } from "@/lib/clip-handoff";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

/** S-C (C8) — render job state mirrored from the v1 renders API / SSE. */
interface RenderJobState {
  readonly id: string;
  readonly status: string;
  readonly progress: number | null;
  readonly qaOutcome: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

const RENDER_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

const AUTOSAVE_IDLE_MS = 1500;

function EditorLoading() {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Loading editor…</span>
      </div>
    </div>
  );
}

function EditorContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
  const { data, loading: projectLoading, error: projectError } = useProjectDetails(projectId ?? "");

  const clips = data?.clips ?? [];
  const scenes = data?.scenes ?? [];
  const sources = data?.sources ?? [];

  const requestedClipId = searchParams.get("clipId");
  const requestedSceneId = searchParams.get("sceneId");
  // S-C (C4): resolve `clipId` → `sceneId` (clip for that scene) → first clip,
  // so "Open editor" from a scene no longer silently lands on clips[0].
  const clipId = resolveClipId(clips, requestedClipId, requestedSceneId);
  const clip = clips.find((candidate) => candidate.id === clipId);
  const scene = clip !== undefined ? scenes.find((candidate) => candidate.id === clip.sceneId) : undefined;
  const source = clip !== undefined ? sources.find((candidate) => candidate.id === clip.sourceId) : undefined;

  const [document, setDocument] = useState<EditDocumentV1 | null>(null);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<EditCommand[]>([]);
  const [docLoading, setDocLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  /** S-C (C8) — live render job state (status/progress/QA + download). */
  const [renderJob, setRenderJob] = useState<RenderJobState | null>(null);
  const [autosaving, setAutosaving] = useState(false);

  const dirty = pending.length > 0;

  const loadDocument = useCallback(async (id: string) => {
    setDocLoading(true);
    setError(null);
    setNotice(null);
    setPending([]);
    setDocument(null);
    setPreviewUrl(null);
    setVideoTime(0);
    try {
      const head = await editApi.getHeadRevision(id);
      setDocument(head.document);
      setRevision(head.revision);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDocLoading(false);
    }
  }, []);

  useEffect(() => {
    if (clipId === undefined) {
      setDocLoading(false);
      return;
    }
    void loadDocument(clipId);
  }, [clipId, loadDocument]);

  /** Apply one typed command locally for immediate preview + buffer it. */
  const pushCommand = useCallback(
    (command: EditCommand) => {
      if (document === null) return;
      const result = applyCommands(document, [command], { profiles: PROFILE_REGISTRY });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setError(null);
      setDocument(result.value);
      setPending((buffer) => [...buffer, command]);
    },
    [document],
  );

  const save = useCallback(async () => {
    if (clipId === undefined || pending.length === 0) return;
    // Snapshot what this save flushes. Commands pushed while the request is in
    // flight (the user keeps typing, or an autosave overlaps) must survive —
    // clearing the whole buffer would silently drop them (S-C C9).
    const flushed = [...pending];
    setSaving(true);
    setError(null);
    try {
      let baseRevision = revision;
      let latest = document;
      for (let index = 0; index < flushed.length; index += MAX_COMMANDS_PER_BATCH) {
        const batch = flushed.slice(index, index + MAX_COMMANDS_PER_BATCH);
        const response = await editApi.createRevision(clipId, baseRevision, batch);
        baseRevision = response.revision;
        latest = response.document;
      }
      setPending((prev) => prev.filter((command) => !flushed.includes(command)));
      setRevision(baseRevision);
      // Only overwrite the local preview when nothing new was buffered during
      // the save; otherwise the buffered commands would visually vanish even
      // though they are still queued for the next flush.
      setDocument((prev) => (prev === document ? (latest ?? prev) : prev));
      if (flushed.length > 0) setNotice(`Saved revision ${baseRevision}.`);
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      if (message.includes("REVISION_CONFLICT") || /conflict/i.test(message)) {
        setNotice("The document changed elsewhere — reloading the latest revision.");
        await loadDocument(clipId);
      }
    } finally {
      setSaving(false);
    }
  }, [clipId, document, loadDocument, pending, revision]);

  const seedCaptions = useCallback(
    async (mode: "append" | "replace") => {
      if (clipId === undefined) return;
      setSeeding(true);
      setError(null);
      try {
        const response = await editApi.seedCaptions(clipId, mode);
        setDocument(response.document);
        setRevision(response.revision);
        setPending([]);
        setNotice(
          response.added > 0
            ? `Seeded ${response.added} caption cue(s) (${response.language}).`
            : "Every cue from the transcript is already present.",
        );
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSeeding(false);
      }
    },
    [clipId],
  );

  const startRender = useCallback(async () => {
    if (clipId === undefined) return;
    setRendering(true);
    setError(null);
    try {
      const job = await editApi.createRender(clipId, revision);
      setRenderJob({
        id: job.id,
        status: job.status,
        progress: null,
        qaOutcome: null,
        errorCode: null,
        errorMessage: null,
      });
      setNotice(`Render job ${job.id.slice(0, 8)} queued.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRendering(false);
    }
  }, [clipId, revision]);

  /**
   * S-C (C8) — track a queued render: SSE from
   * `GET /v1/clips/:clipId/renders/:renderId/events`, falling back to 2 s
   * polling of `GET .../renders/:renderId` if the stream drops. Stops as soon
   * as the job reaches a terminal status.
   */
  useEffect(() => {
    if (clipId === undefined || renderJob === null) return;
    if (RENDER_TERMINAL_STATUSES.has(renderJob.status)) return;

    let cancelled = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const apply = (state: Partial<RenderJobState> & { renderId?: string }): void => {
      if (cancelled) return;
      setRenderJob((prev) => {
        if (prev === null) return prev;
        const next: RenderJobState = {
          id: state.renderId ?? state.id ?? prev.id,
          status: state.status ?? prev.status,
          progress: state.progress ?? prev.progress,
          qaOutcome: state.qaOutcome ?? prev.qaOutcome,
          errorCode: state.errorCode ?? prev.errorCode,
          errorMessage: state.errorMessage ?? prev.errorMessage,
        };
        return next;
      });
    };

    const poll = async (): Promise<void> => {
      try {
        const fresh = await editApi.getRender(clipId, renderJob.id);
        apply(fresh);
      } catch {
        // Transient read failure — the next tick retries.
      }
    };

    const startPolling = (): void => {
      if (pollTimer !== null) return;
      void poll();
      pollTimer = setInterval(() => void poll(), 2000);
    };

    try {
      source = new EventSource(
        `/api/v1/clips/${encodeURIComponent(clipId)}/renders/${encodeURIComponent(renderJob.id)}/events`,
        { withCredentials: true },
      );
      source.addEventListener("state", (event) => {
        try {
          apply(JSON.parse((event as MessageEvent).data) as Partial<RenderJobState>);
        } catch {
          // Ignore malformed frames; polling covers the gap.
        }
      });
      source.onerror = () => {
        source?.close();
        source = null;
        startPolling();
      };
    } catch {
      startPolling();
    }

    return () => {
      cancelled = true;
      source?.close();
      if (pollTimer !== null) clearInterval(pollTimer);
    };
  }, [clipId, renderJob?.id, renderJob?.status]);

  /**
   * S-C (C9) — autosave: flush pending commands after 1.5 s of inactivity via
   * the same batched revision path as the Save button. Never runs while a
   * save/seed/render is in flight (the `dirty && !busy` guard plus the
   * dependency on `pending` make it self-arming after each flush).
   */
  useEffect(() => {
    if (!dirty || saving || seeding || rendering || docLoading) return;
    if (clipId === undefined) return;
    const timer = setTimeout(() => {
      setAutosaving(true);
      void save().finally(() => setAutosaving(false));
    }, AUTOSAVE_IDLE_MS);
    return () => clearTimeout(timer);
  }, [dirty, saving, seeding, rendering, docLoading, clipId, save, pending]);

  const loadPreview = useCallback(async () => {
    if (projectId === undefined || clip === undefined || scene === undefined) return;
    setPreviewLoading(true);
    setError(null);
    try {
      const url = await editApi.preparePreview(
        projectId,
        clip.sourceId,
        scene.startTime,
        scene.endTime,
      );
      setPreviewUrl(url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPreviewLoading(false);
    }
  }, [clip, projectId, scene]);

  const segment = document?.video.segments[0];
  const style: EditCaptionStyle | undefined =
    document?.captions.styles.find((candidate) => candidate.id === document.captions.defaultStyleId) ??
    document?.captions.styles[0];

  const activeCue: CaptionCue | null = useMemo(() => {
    if (document === null || scene === undefined || segment === undefined) return null;
    const sourceMs = (videoTime + scene.startTime) * 1000;
    const timelineMs = sourceMs - segment.sourceStartMs;
    return (
      document.captions.cues.find(
        (cue) => timelineMs >= cue.startMs && timelineMs < cue.endMs,
      ) ?? null
    );
  }, [document, scene, segment, videoTime]);

  const onAddCue = useCallback(() => {
    if (document === null) return;
    const index = document.captions.cues.length;
    const last = document.captions.cues[index - 1];
    const startMs = last !== undefined ? last.endMs : 0;
    const text = "New caption";
    pushCommand({
      type: "AddCaptionCue",
      cue: {
        id: `cue-${Date.now().toString(36)}`,
        startMs,
        endMs: startMs + 2000,
        text,
        language: isArabicText(text) ? "ar" : "und",
        direction: isArabicText(text) ? "rtl" : "ltr",
        styleId: document.captions.defaultStyleId,
      },
    });
  }, [document, pushCommand]);

  const updateStyle = useCallback(
    (patch: Partial<EditCaptionStyle>) => {
      if (style === undefined) return;
      pushCommand({ type: "SetCaptionStyle", style: { ...style, ...patch } });
    },
    [pushCommand, style],
  );

  if (!projectId || projectLoading) return <EditorLoading />;

  if (projectError !== null && projectError !== undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="text-destructive" role="alert">
          {projectError}
        </p>
      </div>
    );
  }

  if (clipId === undefined || clip === undefined) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-xl font-semibold">No clips yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Generate clips from a scene first, then come back to edit them.
        </p>
        <Button asChild className="mt-6">
          <Link href={`/projects/${projectId}`}>Back to project</Link>
        </Button>
      </div>
    );
  }

  const busy = saving || seeding || rendering || docLoading;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-background">
      <header className="sticky top-16 z-20 border-b border-hairline bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 px-4 sm:px-6 py-3">
          <Button asChild variant="ghost" size="sm">
            <Link href={`/projects/${projectId}`}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Project
            </Link>
          </Button>
          <h1 className="text-sm font-semibold tracking-tight">Clip editor</h1>
          <label className="sr-only" htmlFor="clip-select">
            Clip
          </label>
          <select
            id="clip-select"
            className="h-9 rounded-md border border-input bg-card px-2.5 text-sm font-mono focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
            value={clipId}
            onChange={(event) => {
              const next = event.target.value;
              router.replace(`/projects/${projectId}/editor?clipId=${encodeURIComponent(next)}`);
            }}
          >
            {clips.map((candidate, index) => (
              <option key={candidate.id} value={candidate.id}>
                Clip {index + 1} · {candidate.id.slice(0, 8)}
              </option>
            ))}
          </select>
          <span
            className={`font-mono text-xs tabular-nums ${
              dirty ? "font-medium text-primary" : "text-muted-foreground"
            }`}
          >
            Revision {revision}
            {autosaving ? " · autosaving…" : dirty ? ` · ${pending.length} unsaved` : ""}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void seedCaptions("append")}
              disabled={busy || dirty}
              title={dirty ? "Save your changes before seeding" : undefined}
            >
              <Sparkles className="mr-1 h-4 w-4" aria-hidden="true" />
              Seed captions
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void startRender()}
              disabled={busy || revision < 1}
              title={revision < 1 ? "Save at least one revision before rendering" : undefined}
            >
              <Play className="mr-1 h-4 w-4" aria-hidden="true" />
              Render
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void save()}
              disabled={busy || !dirty}
            >
              {saving ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-1 h-4 w-4" aria-hidden="true" />
              )}
              Save
            </Button>
          </div>
        </div>
        {(error !== null || notice !== null || renderJob !== null) && (
          <div className="mx-auto max-w-7xl px-4 pb-3">
            {error !== null && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            {notice !== null && error === null && (
              <p className="rounded-md border border-hairline bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                {notice}
              </p>
            )}
            {renderJob !== null && (
              <div
                className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-muted/30 px-3 py-2 text-sm"
                data-testid="render-job-status"
                data-status={renderJob.status}
              >
                <span className="font-medium font-mono">Render {renderJob.id.slice(0, 8)}</span>
                <span
                  className={`text-xs font-medium capitalize ${
                    renderJob.status === "completed"
                      ? "text-success"
                      : renderJob.status === "failed"
                        ? "text-destructive"
                        : "text-primary"
                  }`}
                >
                  {renderJob.status}
                </span>
                {renderJob.progress !== null && (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {renderJob.progress}%
                  </span>
                )}
                {renderJob.qaOutcome !== null && (
                  <span className="text-muted-foreground">QA: {renderJob.qaOutcome}</span>
                )}
                {renderJob.errorMessage !== null && (
                  <span className="text-destructive">{renderJob.errorMessage}</span>
                )}
                {renderJob.status === "completed" && (
                  <a
                    className="ml-auto inline-flex h-8 items-center rounded-md border border-input px-3 text-sm hover:bg-muted"
                    href={`/api/v1/clips/${encodeURIComponent(clipId ?? "")}/renders/${encodeURIComponent(renderJob.id)}/download`}
                    aria-label={`Download render ${renderJob.id.slice(0, 8)}`}
                  >
                    Download
                  </a>
                )}
                {renderJob.status !== "completed" && renderJob.status !== "failed" && (
                  <Loader2 className="ml-auto h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
                )}
              </div>
            )}
          </div>
        )}
      </header>

      <div className="mx-auto grid max-w-7xl gap-5 px-4 sm:px-6 py-6 lg:grid-cols-2">
        <section className="space-y-4 min-w-0">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Preview</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {docLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading document…
                </div>
              ) : document === null ? (
                <p className="text-sm text-muted-foreground">No document available.</p>
              ) : (
                <>
                  <div className="relative overflow-hidden rounded-[10px] border border-hairline bg-black">
                    {previewUrl !== null ? (
                      <video
                        src={previewUrl}
                        controls
                        className="block h-auto w-full"
                        onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)}
                        data-testid="preview-video"
                      />
                    ) : (
                      <div className="flex aspect-video items-center justify-center">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void loadPreview()}
                          disabled={previewLoading || scene === undefined}
                        >
                          {previewLoading ? (
                            <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="mr-1 h-4 w-4" aria-hidden="true" />
                          )}
                          Load preview
                        </Button>
                      </div>
                    )}
                    {segment !== undefined && (
                      <div
                        className="pointer-events-none absolute border-2 border-primary/80"
                        style={{
                          left: `${document.video.crop.x * 100}%`,
                          top: `${document.video.crop.y * 100}%`,
                          width: `${document.video.crop.width * 100}%`,
                          height: `${document.video.crop.height * 100}%`,
                        }}
                        aria-hidden="true"
                        data-testid="crop-overlay"
                      />
                    )}
                    {activeCue !== null && (
                      <p
                        className="pointer-events-none absolute bottom-3 left-1/2 max-w-[90%] -translate-x-1/2 px-2 text-center text-lg font-bold text-white"
                        style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}
                        dir={activeCue.direction}
                        lang={activeCue.language === "und" ? undefined : activeCue.language}
                        data-testid="active-cue"
                      >
                        {activeCue.text}
                      </p>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {source !== undefined
                      ? `Source: ${source.title ?? source.youtubeUrl}`
                      : "Source metadata unavailable."}
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Clip range</CardTitle>
            </CardHeader>
            <CardContent>
              {segment !== undefined && document !== null ? (
                <SegmentControls
                  segment={segment}
                  sourceDurationMs={document.source.durationMs}
                  disabled={busy}
                  onChange={(sourceStartMs, sourceEndMs) =>
                    pushCommand({
                      type: "SetClipRange",
                      segmentId: segment.id,
                      sourceStartMs,
                      sourceEndMs,
                    })
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Crop & reframing</CardTitle>
            </CardHeader>
            <CardContent>
              {document !== null ? (
                <CropControls
                  crop={document.video.crop}
                  sourceWidth={document.source.width}
                  sourceHeight={document.source.height}
                  disabled={busy}
                  onChange={(crop) => pushCommand({ type: "SetCropRect", crop })}
                />
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
            </CardContent>
          </Card>
        </section>

        <section className="space-y-4 min-w-0">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-sm font-semibold">
                Captions
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void seedCaptions("replace")}
                  disabled={busy || dirty}
                  title={dirty ? "Save your changes before replacing captions" : "Rebuild cues from the transcript"}
                >
                  Rebuild from transcript
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {document !== null ? (
                <CaptionCueTable
                  key={revision}
                  cues={document.captions.cues}
                  activeCueId={activeCue?.id}
                  disabled={busy}
                  onAdd={onAddCue}
                  onTextChange={(cueId, text) =>
                    pushCommand({ type: "UpdateCaptionText", cueId, text })
                  }
                  onTimingChange={(cueId, startMs, endMs) =>
                    pushCommand({ type: "UpdateCaptionTiming", cueId, startMs, endMs })
                  }
                  onDelete={(cueId) => pushCommand({ type: "DeleteCaptionCue", cueId })}
                />
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Caption style</CardTitle>
            </CardHeader>
            <CardContent>
              {style !== undefined ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-alignment">
                      Position
                    </label>
                    <select
                      id="style-alignment"
                      className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
                      value={style.alignment}
                      disabled={busy}
                      onChange={(event) =>
                        updateStyle({ alignment: event.target.value as EditCaptionStyle["alignment"] })
                      }
                    >
                      <option value="bottom-center">Bottom</option>
                      <option value="center">Center</option>
                      <option value="top-center">Top</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-font-size">
                      Font size (px)
                    </label>
                    <Input
                      id="style-font-size"
                      type="number"
                      min={8}
                      max={256}
                      value={style.fontSizePx}
                      disabled={busy}
                      onChange={(event) => {
                        const fontSizePx = Number(event.target.value);
                        if (Number.isFinite(fontSizePx) && fontSizePx > 0) {
                          updateStyle({ fontSizePx: Math.round(fontSizePx) });
                        }
                      }}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-primary-color">
                      Text colour
                    </label>
                    <Input
                      id="style-primary-color"
                      type="color"
                      value={style.primaryColor.toLowerCase()}
                      disabled={busy}
                      onChange={(event) => updateStyle({ primaryColor: event.target.value.toUpperCase() })}
                      className="h-9 px-1"
                    />
                  </div>
                  <div className="flex items-end gap-2 pb-2">
                    <Checkbox
                      id="style-bold"
                      checked={style.bold}
                      disabled={busy}
                      onChange={(event) => updateStyle({ bold: event.target.checked })}
                    />
                    <label className="text-sm" htmlFor="style-bold">
                      Bold
                    </label>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  );
}

export default function ProjectEditorPage() {
  return (
    <Suspense fallback={<EditorLoading />}>
      <EditorContent />
    </Suspense>
  );
}
