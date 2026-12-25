"use client";

/**
 * Project workspace (C1, C3): one production path, moments at the centre,
 * delivery underneath; sources, production status and usage in the rail.
 * Settings live in a side sheet so they no longer push the work down.
 */
import { Suspense, useMemo, useState } from "react";
import NextLink from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronRight, Download, Link as LinkIcon, Loader2, Settings2, Youtube } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/sheet";
import { StatusPill } from "@/components/ui/status-pill";
import { VideoBrowser } from "@/presentation/components/youtube/VideoBrowser";
import { UrlSourceInput } from "@/presentation/components/projects/UrlSourceInput";
import { SourceList } from "@/presentation/components/projects/SourceList";
import { ProjectUsageCard } from "@/presentation/components/projects/ProjectUsageCard";
import { PipelineRunPanel } from "@/presentation/components/projects/PipelineRunPanel";
import { ProjectSettingsCard } from "@/presentation/components/projects/ProjectSettingsCard";
import { toSettingsValues } from "@/presentation/components/projects/ProjectSettingsFields";
import { ExportPackagesCard } from "@/presentation/components/projects/ExportPackagesCard";
import { MomentBoard } from "@/presentation/components/moments/MomentBoard";
import type { PlatformId } from "@/domain/entities/platform";
import { useProjectDetails } from "@/application/hooks/use-projects";
import { clipName } from "@/lib/status";
import { cn } from "@/lib/utils";
import { toastError, toastSuccess } from "@/lib/toast";

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-2xl border border-hairline bg-surface/60 p-4", className)}>{children}</div>;
}

function ProjectDetailContent() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const {
    data,
    loading,
    error,
    addSource,
    addSourceByUrl,
    confirmSourceRights,
    removeSource,
    generateScenes,
    exportClips,
    refresh,
  } = useProjectDetails(projectId);
  const [addMode, setAddMode] = useState<"url" | "browse">("url");
  const [rightsAcknowledged, setRightsAcknowledged] = useState(false);
  const [generatingSourceId, setGeneratingSourceId] = useState<string | null>(null);
  const [confirmingRightsSourceId, setConfirmingRightsSourceId] = useState<string | null>(null);
  const [selectedSceneIds, setSelectedSceneIds] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [platform, setPlatform] = useState<PlatformId>("youtube-shorts");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<{ id: string; title: string } | null>(null);
  const [removing, setRemoving] = useState(false);

  const captionLanguages = useMemo(() => {
    const language = toSettingsValues(data?.project.settings ?? null).language;
    return language === "ar" ? ["AR"] : language === "en" ? ["EN"] : ["AUTO"];
  }, [data?.project.settings]);

  const handleGenerateScenes = async (sourceId: string) => {
    setGeneratingSourceId(sourceId);
    try {
      const result = await generateScenes(sourceId);
      if (result.status === "already_running") {
        toastError("A scan is already running for this source");
      } else if (result.status === "completed" && result.sceneCount && result.sceneCount > 0) {
        toastSuccess(`Found ${result.sceneCount} moments`);
      } else if (result.status === "error") {
        toastError(result.message ?? "Quick scan failed");
      } else if (result.status === "timeout") {
        toastError(result.message ?? "The scan is taking longer than expected");
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Quick scan failed");
    } finally {
      setGeneratingSourceId(null);
    }
  };

  /**
   * Adds a source and records rights in one step (B8). If the source is added
   * but recording rights fails, the user is told to retry from the row.
   */
  const addWithRights = async (add: () => Promise<{ id: string }>) => {
    if (!rightsAcknowledged) {
      toastError("Confirm that you own this content or have permission to repurpose it first");
      throw new Error("Rights confirmation is required before adding a source");
    }
    const source = await add();
    try {
      await confirmSourceRights(source.id);
      toastSuccess("Source added — rights recorded");
      setRightsAcknowledged(false);
    } catch {
      toastError("Source added, but rights weren't recorded. Use Confirm rights on the source.");
      await refresh();
    }
  };

  const handleAddSourceByUrl = (url: string) => addWithRights(() => addSourceByUrl(url));

  const handleAddSource = async (videoId: string) => {
    try {
      await addWithRights(() => addSource(videoId));
    } catch (err) {
      if (rightsAcknowledged) toastError(err instanceof Error ? err.message : "Failed to add source");
    }
  };

  const handleConfirmRights = async (sourceId: string) => {
    setConfirmingRightsSourceId(sourceId);
    try {
      await confirmSourceRights(sourceId);
      toastSuccess("Processing rights confirmed");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to confirm rights");
    } finally {
      setConfirmingRightsSourceId(null);
    }
  };

  const handleRemove = async () => {
    if (pendingRemoval === null) return;
    setRemoving(true);
    try {
      await removeSource(pendingRemoval.id);
      toastSuccess("Source removed");
      setPendingRemoval(null);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to remove source");
    } finally {
      setRemoving(false);
    }
  };

  const handleToggleScene = (sceneId: string) => {
    setSelectedSceneIds((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) next.delete(sceneId);
      else next.add(sceneId);
      return next;
    });
  };

  const handleMakeClips = async (sceneIds: string[]) => {
    if (sceneIds.length === 0) return;
    setExporting(true);
    try {
      const result = await exportClips(sceneIds, { platform });
      toastSuccess(`Making ${result.count} clip${result.count === 1 ? "" : "s"}`);
      setSelectedSceneIds(new Set());
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to make clips");
    } finally {
      setExporting(false);
    }
  };

  const openEditor = (clipId: string) => {
    router.push(`/projects/${projectId}/editor?clipId=${encodeURIComponent(clipId)}&platform=${platform}`);
  };

  const downloadClip = (clipId: string) => {
    window.open(`/api/projects/${projectId}/clips/${clipId}/download`, "_blank", "noopener");
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Loading project…</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-danger" role="alert">
          {error || "Project not found"}
        </p>
        <Button variant="outline" onClick={() => router.push("/projects")}>
          Back to projects
        </Button>
      </div>
    );
  }

  const sceneById = new Map(data.scenes.map((s) => [s.id, s]));
  const deliveredClips = [...data.clips].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const hasCompletedClips = data.clips.some((clip) => clip.status === "completed");

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {/* Header */}
      <div className="space-y-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground">
          <NextLink href="/projects" className="rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Projects
          </NextLink>
          <ChevronRight className="h-3 w-3" aria-hidden="true" />
          <span className="truncate text-foreground/80" aria-current="page">
            {data.project.name}
          </span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{data.project.name}</h1>
            {data.project.description && (
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{data.project.description}</p>
            )}
          </div>
          <Button variant="outline" className="h-10" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Settings
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Rail first on mobile: you add a source before you see moments. */}
        <aside className="space-y-4 lg:order-2" aria-label="Sources and production">
          <Panel className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                Sources <span className="text-muted-foreground tabular">({data.sources.length})</span>
              </h2>
              <div className="flex rounded-lg border border-hairline p-0.5" role="tablist" aria-label="Add source method">
                {(
                  [
                    { id: "url", label: "Link", icon: LinkIcon },
                    { id: "browse", label: "My channel", icon: Youtube },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={addMode === tab.id}
                    onClick={() => setAddMode(tab.id)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      addMode === tab.id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <tab.icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-background/40 p-3 text-xs leading-relaxed text-muted-foreground">
              <Checkbox
                checked={rightsAcknowledged}
                onChange={(e) => setRightsAcknowledged(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I own this content or have permission to repurpose it. Public availability doesn&apos;t grant
                download or remix rights.
              </span>
            </label>

            {addMode === "url" ? (
              <UrlSourceInput onAddUrl={handleAddSourceByUrl} disabled={!rightsAcknowledged} />
            ) : (
              <div className={cn(!rightsAcknowledged && "pointer-events-none opacity-50")} aria-disabled={!rightsAcknowledged}>
                <VideoBrowser onAddVideo={handleAddSource} showAddButton />
              </div>
            )}

            <SourceList
              sources={data.sources}
              onRemove={(id) => {
                const source = data.sources.find((s) => s.id === id);
                setPendingRemoval({ id, title: source?.title ?? "this source" });
              }}
              onGenerateScenes={handleGenerateScenes}
              onConfirmRights={handleConfirmRights}
              generatingSourceId={generatingSourceId}
              confirmingRightsSourceId={confirmingRightsSourceId}
            />
          </Panel>

          <Panel>
            <PipelineRunPanel
              projectId={projectId}
              sources={data.sources.map((source) => ({
                id: source.id,
                title: source.title,
                youtubeUrl: source.youtubeUrl,
                rightsConfirmed: source.rightsConfirmed,
              }))}
            />
          </Panel>

          <div className="hidden lg:block">
            <ProjectUsageCard projectId={projectId} />
          </div>
        </aside>

        <div className="min-w-0 space-y-8 lg:order-1">
          <MomentBoard
            scenes={data.scenes}
            sources={data.sources}
            clips={data.clips}
            selectedIds={selectedSceneIds}
            onToggle={handleToggleScene}
            onSelectAll={(ids) => setSelectedSceneIds(new Set(ids))}
            onClear={() => setSelectedSceneIds(new Set())}
            onMakeClips={(ids) => void handleMakeClips(ids)}
            onEdit={openEditor}
            onDownload={downloadClip}
            exporting={exporting}
            platform={platform}
            onPlatformChange={setPlatform}
            captionLanguages={captionLanguages}
          />

          {deliveredClips.length > 0 && (
            <section aria-labelledby="delivery-title" className="space-y-3">
              <div>
                <h2 id="delivery-title" className="text-lg font-semibold">
                  Clips <span className="text-muted-foreground tabular">({deliveredClips.length})</span>
                </h2>
                <p className="text-xs text-muted-foreground">Everything you&apos;ve made from this project.</p>
              </div>
              <ul className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-surface/60">
                {deliveredClips.map((clip) => {
                  const scene = sceneById.get(clip.sceneId);
                  const name = clipName(scene?.rank, scene?.startTime, scene?.endTime);
                  return (
                    <li key={clip.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{name}</p>
                        <p className="text-xs text-muted-foreground">
                          {clip.platform ? clip.platform.replace(/-/g, " ") : "Vertical"} · {clip.aspectRatio ?? "9:16"}
                        </p>
                        {clip.errorMessage && (
                          <p className="mt-1 line-clamp-2 break-words text-xs text-danger" title={clip.errorMessage}>
                            {clip.errorMessage}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusPill status={clip.status} progress={clip.progress} />
                        {clip.status === "completed" && (
                          <>
                            <Button variant="ghost" size="sm" className="h-9" onClick={() => openEditor(clip.id)}>
                              Edit
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-9 w-9"
                              onClick={() => downloadClip(clip.id)}
                              aria-label={`Download ${name}`}
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <ExportPackagesCard projectId={projectId} hasCompletedClips={hasCompletedClips} />

          <div className="lg:hidden">
            <ProjectUsageCard projectId={projectId} />
          </div>
        </div>
      </div>

      <Sheet
        open={settingsOpen}
        title="Production settings"
        description="Defaults for language, captions and framing used by new runs."
        onClose={() => setSettingsOpen(false)}
      >
        <ProjectSettingsCard projectId={projectId} settings={data.project.settings ?? null} />
      </Sheet>

      <ConfirmDialog
        open={pendingRemoval !== null}
        title="Remove source?"
        description={
          <>
            <strong className="text-foreground">{pendingRemoval?.title}</strong> will be removed from this project.
            This can&apos;t be undone.
          </>
        }
        confirmLabel="Remove source"
        tone="danger"
        busy={removing}
        onConfirm={() => void handleRemove()}
        onCancel={() => setPendingRemoval(null)}
      />
    </div>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      }
    >
      <ProjectDetailContent />
    </Suspense>
  );
}
