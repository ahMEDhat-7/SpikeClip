"use client";

/**
 * Native clip editor (B7) — redesigned (C10) and made safe (B1–B4).
 *
 *  - Every user action is ONE typed `EditCommand`, applied locally for
 *    immediate preview and buffered; Save/autosave posts the batch to
 *    `POST /api/v1/clips/:id/edits` (server-authoritative).
 *  - Current state lives in refs, so Save, Render and autosave never act on
 *    a stale closure. Render flushes pending edits first, so it always
 *    renders what the user sees (B1).
 *  - Inputs stay editable while saving (B3); switching clips or leaving
 *    saves first and asks before discarding anything (B2).
 *  - A revision conflict rebases pending edits onto the latest head instead
 *    of throwing them away (B4).
 *  - The preview shows the real 9:16 output (crop applied, captions styled),
 *    with the full frame one tap away, plus a caption timeline.
 *
 * Direction is per cue (`dir`), so Arabic renders RTL regardless of locale.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Download,
  Loader2,
  Play,
  Save,
  Scissors,
  Smartphone,
  Sparkles,
  Square,
} from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";
import { CaptionCueTable } from "@/presentation/components/editor/CaptionCueTable";
import { CropControls } from "@/presentation/components/editor/CropControls";
import { SegmentControls } from "@/presentation/components/editor/SegmentControls";
import { EditorTimeline } from "@/presentation/components/editor/EditorTimeline";
import { resolveClipId } from "@/lib/clip-handoff";
import { clipName } from "@/lib/status";
import { toastError, toastSuccess } from "@/lib/toast";
import { cn } from "@/lib/utils";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

function isConflict(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "REVISION_CONFLICT" || /REVISION_CONFLICT|conflict/i.test(errorMessage(err));
}

/** Render job state mirrored from the v1 renders API / SSE. */
interface RenderJobState {
  readonly id: string;
  readonly status: string;
  readonly progress: number | null;
  readonly qaOutcome: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

const RENDER_TERMINAL_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled"]);
const AUTOSAVE_IDLE_MS = 1500;
const OUTPUT_WIDTH_PX = 1080;

type ToolTab = "captions" | "style" | "framing" | "trim";
const TOOL_TABS: ReadonlyArray<{ id: ToolTab; label: string }> = [
  { id: "captions", label: "Captions" },
  { id: "style", label: "Style" },
  { id: "framing", label: "Framing" },
  { id: "trim", label: "Trim" },
];

function EditorLoading() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4" role="status">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Loading editor…</span>
      </div>
    </div>
  );
}

function EditorMessage({
  title,
  body,
  projectId,
  children,
}: {
  title: string;
  body: string;
  projectId: string | undefined;
  children?: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
        <Scissors className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {children}
        <Button asChild variant={children ? "outline" : "default"}>
          <Link href={`/projects/${projectId ?? ""}`}>Back to project</Link>
        </Button>
      </div>
    </div>
  );
}

const ALIGN_CLASS: Record<EditCaptionStyle["alignment"], string> = {
  "bottom-center": "bottom-[14%]",
  center: "top-1/2 -translate-y-1/2",
  "top-center": "top-[12%]",
};

function EditorContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
  const {
    data,
    loading: projectLoading,
    error: projectError,
    exportClips,
    refresh,
  } = useProjectDetails(projectId ?? "");

  const clips = data?.clips ?? [];
  const scenes = data?.scenes ?? [];
  const sources = data?.sources ?? [];

  const requestedClipId = searchParams.get("clipId");
  const requestedSceneId = searchParams.get("sceneId");
  const clipId = resolveClipId(clips, requestedClipId, requestedSceneId);
  const clip = clips.find((candidate) => candidate.id === clipId);
  const scene = clip !== undefined ? scenes.find((candidate) => candidate.id === clip.sceneId) : undefined;
  const source = clip !== undefined ? sources.find((candidate) => candidate.id === clip.sourceId) : undefined;

  const [document, setDocumentState] = useState<EditDocumentV1 | null>(null);
  const [revision, setRevisionState] = useState(0);
  const [pending, setPendingState] = useState<EditCommand[]>([]);
  const [docLoading, setDocLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [renderJob, setRenderJob] = useState<RenderJobState | null>(null);
  const [view, setView] = useState<"output" | "full">("output");
  const [tool, setTool] = useState<ToolTab>("captions");
  const [pendingLeave, setPendingLeave] = useState<{ kind: "clip"; clipId: string } | { kind: "href"; href: string } | null>(null);

  // Refs mirror the latest state so async flows never read a stale closure.
  const docRef = useRef<EditDocumentV1 | null>(null);
  const revisionRef = useRef(0);
  const pendingRef = useRef<EditCommand[]>([]);
  const clipIdRef = useRef<string | undefined>(clipId);
  const saveInFlight = useRef<Promise<boolean> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  clipIdRef.current = clipId;

  const setDocument = useCallback((next: EditDocumentV1 | null) => {
    docRef.current = next;
    setDocumentState(next);
  }, []);
  const setRevision = useCallback((next: number) => {
    revisionRef.current = next;
    setRevisionState(next);
  }, []);
  const setPending = useCallback((next: EditCommand[]) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);

  const dirty = pending.length > 0;

  const loadDocument = useCallback(
    async (id: string) => {
      setDocLoading(true);
      setError(null);
      setNotice(null);
      setPending([]);
      setDocument(null);
      setPreviewUrl(null);
      setVideoTime(0);
      setRenderJob(null);
      try {
        const head = await editApi.getHeadRevision(id);
        setDocument(head.document);
        setRevision(head.revision);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setDocLoading(false);
      }
    },
    [setDocument, setPending, setRevision],
  );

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
      const current = docRef.current;
      if (current === null) return;
      const result = applyCommands(current, [command], { profiles: PROFILE_REGISTRY });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setError(null);
      setDocument(result.value);
      setPending([...pendingRef.current, command]);
    },
    [setDocument, setPending],
  );

  /**
   * Flush pending commands. Resolves `true` when nothing is left unsaved.
   * Concurrent callers share the in-flight save.
   */
  const save = useCallback((): Promise<boolean> => {
    if (saveInFlight.current !== null) {
      return saveInFlight.current.then((ok) => (ok && pendingRef.current.length > 0 ? save() : ok));
    }
    const id = clipIdRef.current;
    if (id === undefined || pendingRef.current.length === 0) return Promise.resolve(true);

    const run = async (allowRebase: boolean): Promise<boolean> => {
      const flushed = [...pendingRef.current];
      let saved = 0;
      let baseRevision = revisionRef.current;
      let latest: EditDocumentV1 | null = null;
      try {
        for (let index = 0; index < flushed.length; index += MAX_COMMANDS_PER_BATCH) {
          const batch = flushed.slice(index, index + MAX_COMMANDS_PER_BATCH);
          const response = await editApi.createRevision(id, baseRevision, batch);
          baseRevision = response.revision;
          latest = response.document;
          saved = index + batch.length;
          revisionRef.current = baseRevision;
        }
        // Commands typed while the request was in flight survive the flush.
        const remaining = pendingRef.current.filter((command) => !flushed.includes(command));
        let nextDoc = latest ?? docRef.current;
        if (remaining.length > 0 && latest !== null) {
          const replay = applyCommands(latest, remaining, { profiles: PROFILE_REGISTRY });
          nextDoc = replay.ok ? replay.value : docRef.current;
        }
        setRevision(baseRevision);
        setPending(remaining);
        setDocument(nextDoc);
        setNotice(`Saved revision ${baseRevision}.`);
        return remaining.length === 0;
      } catch (err) {
        if (saved > 0) {
          setRevision(baseRevision);
          const savedCommands = flushed.slice(0, saved);
          setPending(pendingRef.current.filter((command) => !savedCommands.includes(command)));
        }
        if (allowRebase && isConflict(err)) {
          // B4 — someone else saved first: replay our edits on their head.
          try {
            const head = await editApi.getHeadRevision(id);
            const unsaved = [...pendingRef.current];
            const rebased = applyCommands(head.document, unsaved, { profiles: PROFILE_REGISTRY });
            if (rebased.ok) {
              setRevision(head.revision);
              setDocument(rebased.value);
              setNotice("This clip changed elsewhere — your edits were re-applied on the latest version.");
              return await run(false);
            }
            setRevision(head.revision);
            setDocument(head.document);
            setPending([]);
            setError(
              `This clip changed elsewhere and ${unsaved.length} of your edit(s) no longer fit. The latest version is loaded.`,
            );
            return true;
          } catch (reloadErr) {
            setError(errorMessage(reloadErr));
            return false;
          }
        }
        setError(`Couldn't save: ${errorMessage(err)}. Your edits are kept — try again.`);
        return false;
      }
    };

    setSaving(true);
    setError(null);
    const promise = run(true).finally(() => {
      saveInFlight.current = null;
      setSaving(false);
    });
    saveInFlight.current = promise;
    return promise;
  }, [setDocument, setPending, setRevision]);

  const seedCaptions = useCallback(
    async (mode: "append" | "replace") => {
      const id = clipIdRef.current;
      if (id === undefined) return;
      if (!(await save())) return;
      setSeeding(true);
      setError(null);
      try {
        const response = await editApi.seedCaptions(id, mode);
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
    [save, setDocument, setPending, setRevision],
  );

  /** B1 — save first, then render exactly the revision the user is looking at. */
  const startRender = useCallback(async () => {
    const id = clipIdRef.current;
    if (id === undefined) return;
    setRendering(true);
    try {
      const saved = await save();
      if (!saved || pendingRef.current.length > 0) {
        setError("Save your edits before rendering — the last save didn't go through.");
        return;
      }
      if (revisionRef.current < 1) {
        setError("Make at least one edit before rendering.");
        return;
      }
      const job = await editApi.createRender(id, revisionRef.current);
      setRenderJob({ id: job.id, status: job.status, progress: null, qaOutcome: null, errorCode: null, errorMessage: null });
      setNotice(`Rendering revision ${revisionRef.current}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRendering(false);
    }
  }, [save]);

  /** Track a queued render: SSE, falling back to 2 s polling. */
  useEffect(() => {
    if (clipId === undefined || renderJob === null) return;
    if (RENDER_TERMINAL_STATUSES.has(renderJob.status)) return;

    let cancelled = false;
    let stream: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const apply = (state: Partial<RenderJobState> & { renderId?: string }): void => {
      if (cancelled) return;
      setRenderJob((prev) =>
        prev === null
          ? prev
          : {
              id: state.renderId ?? state.id ?? prev.id,
              status: state.status ?? prev.status,
              progress: state.progress ?? prev.progress,
              qaOutcome: state.qaOutcome ?? prev.qaOutcome,
              errorCode: state.errorCode ?? prev.errorCode,
              errorMessage: state.errorMessage ?? prev.errorMessage,
            },
      );
    };

    const poll = async (): Promise<void> => {
      try {
        apply(await editApi.getRender(clipId, renderJob.id));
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
      stream = new EventSource(
        `/api/v1/clips/${encodeURIComponent(clipId)}/renders/${encodeURIComponent(renderJob.id)}/events`,
        { withCredentials: true },
      );
      stream.addEventListener("state", (event) => {
        try {
          apply(JSON.parse((event as MessageEvent).data) as Partial<RenderJobState>);
        } catch {
          // Ignore malformed frames; polling covers the gap.
        }
      });
      stream.onerror = () => {
        stream?.close();
        stream = null;
        startPolling();
      };
    } catch {
      startPolling();
    }

    return () => {
      cancelled = true;
      stream?.close();
      if (pollTimer !== null) clearInterval(pollTimer);
    };
  }, [clipId, renderJob?.id, renderJob?.status]);

  /** Autosave after 1.5 s idle. Typing is never blocked (B3). */
  useEffect(() => {
    if (!dirty || seeding || rendering || docLoading || clipId === undefined) return;
    const timer = setTimeout(() => void save(), AUTOSAVE_IDLE_MS);
    return () => clearTimeout(timer);
  }, [dirty, seeding, rendering, docLoading, clipId, save, pending]);

  /** Warn before closing the tab with unsaved edits (B2). */
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const switchClip = useCallback(
    async (next: string) => {
      if (next === clipIdRef.current) return;
      if (await save()) {
        router.replace(`/projects/${projectId}/editor?clipId=${encodeURIComponent(next)}`);
      } else {
        setPendingLeave({ kind: "clip", clipId: next });
      }
    },
    [projectId, router, save],
  );

  const leaveTo = useCallback(
    async (href: string) => {
      if (await save()) router.push(href);
      else setPendingLeave({ kind: "href", href });
    },
    [router, save],
  );

  const loadPreview = useCallback(async () => {
    if (projectId === undefined || clip === undefined || scene === undefined) return;
    setPreviewLoading(true);
    setError(null);
    try {
      setPreviewUrl(await editApi.preparePreview(projectId, clip.sourceId, scene.startTime, scene.endTime));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPreviewLoading(false);
    }
  }, [clip, projectId, scene]);

  const makeClip = useCallback(async () => {
    if (requestedSceneId === null) return;
    setMaking(true);
    try {
      await exportClips([requestedSceneId]);
      toastSuccess("Making this clip — it opens here when it's ready");
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to make clip");
    } finally {
      setMaking(false);
    }
  }, [exportClips, refresh, requestedSceneId]);

  const segment = document?.video.segments[0];
  const style: EditCaptionStyle | undefined =
    document?.captions.styles.find((candidate) => candidate.id === document.captions.defaultStyleId) ??
    document?.captions.styles[0];

  const timelineMs = useMemo(() => {
    if (scene === undefined || segment === undefined) return 0;
    return Math.max(0, (videoTime + scene.startTime) * 1000 - segment.sourceStartMs);
  }, [scene, segment, videoTime]);

  const activeCue: CaptionCue | null = useMemo(() => {
    if (document === null || scene === undefined || segment === undefined) return null;
    return document.captions.cues.find((cue) => timelineMs >= cue.startMs && timelineMs < cue.endMs) ?? null;
  }, [document, scene, segment, timelineMs]);

  const seek = useCallback(
    (ms: number) => {
      if (scene === undefined || segment === undefined) return;
      const t = Math.max(0, (segment.sourceStartMs + ms) / 1000 - scene.startTime);
      setVideoTime(t);
      if (videoRef.current !== null) videoRef.current.currentTime = t;
    },
    [scene, segment],
  );

  const onAddCue = useCallback(() => {
    const current = docRef.current;
    if (current === null) return;
    const last = current.captions.cues[current.captions.cues.length - 1];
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
        styleId: current.captions.defaultStyleId,
      },
    });
  }, [pushCommand]);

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
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <p className="text-danger" role="alert">
          {projectError}
        </p>
      </div>
    );
  }

  if (clipId === undefined || clip === undefined) {
    if (requestedClipId !== null) {
      return (
        <EditorMessage
          title="Clip not found"
          body="This clip may have been removed. Pick a moment on the project page to keep editing."
          projectId={projectId}
        />
      );
    }
    if (requestedSceneId !== null && scenes.some((s) => s.id === requestedSceneId)) {
      return (
        <EditorMessage
          title="This moment has no clip yet"
          body="Make a clip from it first — you can edit captions, framing and trim once it exists."
          projectId={projectId}
        >
          <Button onClick={() => void makeClip()} disabled={making}>
            {making ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Scissors className="mr-1.5 h-4 w-4" aria-hidden="true" />}
            Make clip
          </Button>
        </EditorMessage>
      );
    }
    return (
      <EditorMessage
        title="No clips yet"
        body="Generate clips from a scene first, then come back to edit them."
        projectId={projectId}
      />
    );
  }

  const inputsLocked = docLoading || seeding;
  const sortedClips = clips.map((candidate, index) => {
    const s = scenes.find((sc) => sc.id === candidate.sceneId);
    return { id: candidate.id, label: s ? clipName(s.rank ?? index + 1, s.startTime, s.endTime) : `Clip ${index + 1}` };
  });
  const crop = document?.video.crop;
  const durationMs = segment?.durationMs ?? (scene ? scene.duration * 1000 : 0);

  const captionOverlay =
    activeCue !== null ? (
      <p
        className={cn(
          "pointer-events-none absolute left-1/2 w-[88%] -translate-x-1/2 text-center leading-tight",
          view === "output" && style ? ALIGN_CLASS[style.alignment] : "bottom-3",
          view === "output" && style?.alignment === "center" && "-translate-y-1/2",
        )}
        style={{
          color: view === "output" && style ? style.primaryColor : "#fff",
          fontWeight: view === "output" && style && !style.bold ? 600 : 800,
          fontSize: view === "output" && style ? `${(style.fontSizePx / OUTPUT_WIDTH_PX) * 100}cqw` : "1.125rem",
          textShadow:
            view === "output" && style
              ? `0 0 ${Math.max(1, style.outlineWidthPx / 2)}px ${style.outlineColor}, 0 2px 4px rgba(0,0,0,0.85)`
              : "0 1px 3px rgba(0,0,0,0.9)",
        }}
        dir={activeCue.direction}
        lang={activeCue.language === "und" ? undefined : activeCue.language}
        data-testid="active-cue"
      >
        {activeCue.text}
      </p>
    ) : null;

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col lg:min-h-dvh">
      {/* Sticky below the mobile app bar, flush on desktop (B10). */}
      <header className="sticky top-14 z-30 border-b border-hairline bg-background/90 backdrop-blur lg:top-0">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
          <Button asChild variant="ghost" size="sm" className="h-9 px-2">
            <Link
              href={`/projects/${projectId}`}
              onClick={(event) => {
                if (pendingRef.current.length === 0) return;
                event.preventDefault();
                void leaveTo(`/projects/${projectId}`);
              }}
            >
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
              Project
            </Link>
          </Button>
          <h1 className="text-sm font-semibold">Clip editor</h1>
          <label className="sr-only" htmlFor="clip-select">
            Clip
          </label>
          <select
            id="clip-select"
            className="h-9 min-w-0 max-w-[14rem] rounded-lg border border-input bg-background px-2 text-sm"
            value={clipId}
            onChange={(event) => void switchClip(event.target.value)}
          >
            {sortedClips.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <span
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium tabular",
              dirty ? "border-warning/30 bg-warning/10 text-warning" : "border-hairline text-muted-foreground",
            )}
            aria-live="polite"
          >
            {saving ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : !dirty ? (
              <Check className="h-3 w-3" aria-hidden="true" />
            ) : null}
            Revision {revision}
            {saving ? " · saving…" : dirty ? ` · ${pending.length} unsaved` : ""}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => void seedCaptions("append")}
              disabled={inputsLocked || rendering}
            >
              <Sparkles className="mr-1 h-4 w-4" aria-hidden="true" />
              Seed captions
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => void save()}
              disabled={!dirty || saving || inputsLocked}
            >
              {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-1 h-4 w-4" aria-hidden="true" />}
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9"
              onClick={() => void startRender()}
              disabled={inputsLocked || rendering || (revision < 1 && !dirty)}
              title={revision < 1 && !dirty ? "Make at least one edit before rendering" : "Saves your edits, then renders"}
            >
              {rendering ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="mr-1 h-4 w-4" aria-hidden="true" />}
              Render
            </Button>
          </div>
        </div>
        {(error !== null || notice !== null || renderJob !== null) && (
          <div className="mx-auto max-w-7xl space-y-2 px-4 pb-2.5 sm:px-6">
            {error !== null && (
              <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
                {error}
              </p>
            )}
            {notice !== null && error === null && (
              <p className="text-xs text-muted-foreground" role="status">
                {notice}
              </p>
            )}
            {renderJob !== null && (
              <div
                className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-surface/60 px-3 py-2 text-sm"
                data-testid="render-job-status"
                data-status={renderJob.status}
              >
                <span className="font-medium">Render</span>
                <StatusPill status={renderJob.status} progress={renderJob.progress} />
                {renderJob.qaOutcome !== null && (
                  <StatusPill status={renderJob.qaOutcome} label={`Quality: ${renderJob.qaOutcome.replace(/_/g, " ")}`} />
                )}
                {renderJob.errorMessage !== null && <span className="text-danger">{renderJob.errorMessage}</span>}
                {renderJob.status === "completed" && (
                  <Button asChild size="sm" variant="secondary" className="ml-auto h-8">
                    <a
                      href={`/api/v1/clips/${encodeURIComponent(clipId)}/renders/${encodeURIComponent(renderJob.id)}/download`}
                      aria-label="Download render"
                    >
                      <Download className="mr-1 h-4 w-4" aria-hidden="true" />
                      Download
                    </a>
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </header>

      <div className="mx-auto grid w-full max-w-7xl flex-1 gap-6 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* Preview */}
        <section aria-label="Preview" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex rounded-lg border border-hairline p-0.5" role="radiogroup" aria-label="Preview mode">
              {(
                [
                  { id: "output", label: "9:16 output", icon: Smartphone },
                  { id: "full", label: "Full frame", icon: Square },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={view === mode.id}
                  onClick={() => setView(mode.id)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view === mode.id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <mode.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {mode.label}
                </button>
              ))}
            </div>
            {scene && <span className="text-xs text-muted-foreground tabular">{clipName(scene.rank, scene.startTime, scene.endTime)}</span>}
          </div>

          {docLoading ? (
            <div className="flex aspect-[9/16] max-h-[70vh] items-center justify-center rounded-3xl border border-hairline bg-muted/30 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Loading document…
            </div>
          ) : document === null ? (
            <p className="text-sm text-muted-foreground">No document available.</p>
          ) : (
            <div className={cn("mx-auto", view === "output" ? "w-full max-w-[19rem]" : "w-full")}>
              <div
                className={cn(
                  "relative overflow-hidden bg-black",
                  view === "output"
                    ? "aspect-[9/16] rounded-[2rem] border-[6px] border-foreground/10 shadow-2xl"
                    : "aspect-video rounded-xl",
                )}
                style={{ containerType: "inline-size" }}
              >
                {previewUrl !== null ? (
                  <video
                    ref={videoRef}
                    src={previewUrl}
                    controls={view === "full"}
                    playsInline
                    className={cn("block", view === "output" ? "absolute max-w-none object-fill" : "h-full w-full object-contain")}
                    style={
                      view === "output" && crop
                        ? {
                            width: `${100 / crop.width}%`,
                            height: `${100 / crop.height}%`,
                            left: `${(-crop.x / crop.width) * 100}%`,
                            top: `${(-crop.y / crop.height) * 100}%`,
                          }
                        : undefined
                    }
                    onClick={(event) => {
                      if (view !== "output") return;
                      const v = event.currentTarget;
                      if (v.paused) void v.play();
                      else v.pause();
                    }}
                    onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)}
                    data-testid="preview-video"
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                    {source?.thumbnailUrl && (
                      <img src={source.thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40 blur-[1px]" />
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="relative"
                      onClick={() => void loadPreview()}
                      disabled={previewLoading || scene === undefined}
                    >
                      {previewLoading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="mr-1 h-4 w-4" aria-hidden="true" />}
                      Load preview
                    </Button>
                  </div>
                )}
                {view === "full" && segment !== undefined && crop && (
                  <div
                    className="pointer-events-none absolute border-2 border-primary shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                    style={{
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.width * 100}%`,
                      height: `${crop.height * 100}%`,
                    }}
                    aria-hidden="true"
                    data-testid="crop-overlay"
                  />
                )}
                {captionOverlay}
              </div>
              <p className="mt-2 truncate text-center text-xs text-muted-foreground">
                {source !== undefined ? `Source: ${source.title ?? source.youtubeUrl}` : "Source metadata unavailable."}
              </p>
            </div>
          )}

          {document !== null && (
            <EditorTimeline
              durationMs={durationMs}
              cues={document.captions.cues}
              playheadMs={timelineMs}
              activeCueId={activeCue?.id}
              onSeek={seek}
            />
          )}
        </section>

        {/* Tools */}
        <section aria-label="Editing tools" className="min-w-0 space-y-4">
          <div role="tablist" aria-label="Editing tools" className="flex gap-1 overflow-x-auto border-b border-hairline">
            {TOOL_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tool-tab-${tab.id}`}
                aria-selected={tool === tab.id}
                aria-controls={`tool-panel-${tab.id}`}
                onClick={() => setTool(tab.id)}
                className={cn(
                  "-mb-px h-10 shrink-0 border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tool === tab.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`tool-panel-${tool}`} aria-labelledby={`tool-tab-${tool}`}>
            {document === null ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : tool === "captions" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    Edit text in place — Arabic cues are right-to-left automatically.
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9"
                    onClick={() => void seedCaptions("replace")}
                    disabled={inputsLocked || rendering}
                    title="Rebuild cues from the transcript"
                  >
                    Rebuild from transcript
                  </Button>
                </div>
                <CaptionCueTable
                  key={clipId}
                  cues={document.captions.cues}
                  activeCueId={activeCue?.id}
                  disabled={inputsLocked}
                  onAdd={onAddCue}
                  onTextChange={(cueId, text) => pushCommand({ type: "UpdateCaptionText", cueId, text })}
                  onTimingChange={(cueId, startMs, endMs) => pushCommand({ type: "UpdateCaptionTiming", cueId, startMs, endMs })}
                  onDelete={(cueId) => pushCommand({ type: "DeleteCaptionCue", cueId })}
                />
              </div>
            ) : tool === "style" ? (
              style !== undefined ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-alignment">
                      Position
                    </label>
                    <select
                      id="style-alignment"
                      className="h-10 w-full rounded-lg border border-input bg-background px-2 text-sm"
                      value={style.alignment}
                      disabled={inputsLocked}
                      onChange={(event) => updateStyle({ alignment: event.target.value as EditCaptionStyle["alignment"] })}
                    >
                      <option value="bottom-center">Bottom</option>
                      <option value="center">Center</option>
                      <option value="top-center">Top</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-font-size">
                      Font size (px at 1080 wide)
                    </label>
                    <Input
                      id="style-font-size"
                      type="number"
                      min={8}
                      max={256}
                      value={style.fontSizePx}
                      disabled={inputsLocked}
                      onChange={(event) => {
                        const fontSizePx = Number(event.target.value);
                        if (Number.isFinite(fontSizePx) && fontSizePx > 0) updateStyle({ fontSizePx: Math.round(fontSizePx) });
                      }}
                      className="h-10"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="style-primary-color">
                      Text colour
                    </label>
                    <Input
                      id="style-primary-color"
                      type="color"
                      value={style.primaryColor.toLowerCase()}
                      disabled={inputsLocked}
                      onChange={(event) => updateStyle({ primaryColor: event.target.value.toUpperCase() })}
                      className="h-10 px-1"
                    />
                  </div>
                  <label className="flex h-10 items-center gap-2 self-end rounded-lg border border-hairline px-3 text-sm" htmlFor="style-bold">
                    <Checkbox
                      id="style-bold"
                      checked={style.bold}
                      disabled={inputsLocked}
                      onChange={(event) => updateStyle({ bold: event.target.checked })}
                    />
                    Bold
                  </label>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No caption style.</p>
              )
            ) : tool === "framing" ? (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Choose which part of the wide frame ends up in the vertical clip. Switch the preview to Full frame to see the box.
                </p>
                <CropControls
                  crop={document.video.crop}
                  sourceWidth={document.source.width}
                  sourceHeight={document.source.height}
                  disabled={inputsLocked}
                  onChange={(next) => pushCommand({ type: "SetCropRect", crop: next })}
                />
              </div>
            ) : segment !== undefined ? (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">Tighten where the clip starts and ends in the source video.</p>
                <SegmentControls
                  segment={segment}
                  sourceDurationMs={document.source.durationMs}
                  disabled={inputsLocked}
                  onChange={(sourceStartMs, sourceEndMs) =>
                    pushCommand({ type: "SetClipRange", segmentId: segment.id, sourceStartMs, sourceEndMs })
                  }
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No segment.</p>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={pendingLeave !== null}
        title="Discard unsaved edits?"
        description="The last save didn't go through. Leaving now loses the edits that weren't saved."
        confirmLabel="Discard and leave"
        cancelLabel="Stay"
        tone="danger"
        onConfirm={() => {
          const target = pendingLeave;
          setPendingLeave(null);
          setPending([]);
          if (target?.kind === "clip") router.replace(`/projects/${projectId}/editor?clipId=${encodeURIComponent(target.clipId)}`);
          else if (target?.kind === "href") router.push(target.href);
        }}
        onCancel={() => setPendingLeave(null)}
      />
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
