"use client";

/**
 * Project workspace (C1, C3): one production path, moments at the centre,
 * delivery underneath; sources, production status and usage in the rail.
 * Settings live in a side sheet so they no longer push the work down.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useRouter } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import { ChevronRight, Download, Link as LinkIcon, Loader2, Settings2, Youtube } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import { VideoBrowser } from "@/presentation/components/youtube/VideoBrowser";
import { UrlSourceInput } from "@/presentation/components/projects/UrlSourceInput";
import { SourceList, SourceListSkeleton } from "@/presentation/components/projects/SourceList";
import { ProjectUsageCard } from "@/presentation/components/projects/ProjectUsageCard";
import { PipelineRunPanel } from "@/presentation/components/projects/PipelineRunPanel";
import { ProjectSettingsCard } from "@/presentation/components/projects/ProjectSettingsCard";
import { toSettingsValues } from "@/presentation/components/projects/ProjectSettingsFields";
import { ExportPackagesCard } from "@/presentation/components/projects/ExportPackagesCard";
import { MomentBoard } from "@/presentation/components/moments/MomentBoard";
import type { PlatformId } from "@/domain/entities/platform";
import { UPLOAD_MAX_SIZE_BYTES } from "@spikeclip/shared";
import { useProjectDetails } from "@/application/hooks/use-projects";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { formatDate } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { toastError, toastSuccess } from "@/lib/toast";

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-2xl border border-hairline bg-surface/60 p-4", className)}>{children}</div>;
}

function ProjectSkeleton() {
  const t = useTranslations("workspace.project");
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:py-8" role="status" aria-busy="true">
      <div className="space-y-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-9 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
        </div>
        <div className="space-y-4">
          <div className="rounded-2xl border border-hairline bg-surface/60 p-4">
            <SourceListSkeleton />
          </div>
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      </div>
      <span className="sr-only">{t("loading")}</span>
    </div>
  );
}

function ProjectDetailContent() {
  const params = useParams();
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("workspace.project");
  const tCommon = useTranslations("common");
  const { clipName } = useWorkspaceLabels();
  const projectId = params.projectId as string;
  const {
    data,
    loading,
    error,
    addSource,
    addSourceByUrl,
    confirmSourceRights,
    uploadSourceMedia,
    removeSource,
    generateScenes,
    exportClips,
    refresh,
  } = useProjectDetails(projectId);
  const [addMode, setAddMode] = useState<"url" | "browse">("url");
  const [rightsAcknowledged, setRightsAcknowledged] = useState(false);
  const [generatingSourceId, setGeneratingSourceId] = useState<string | null>(null);
  const [confirmingRightsSourceId, setConfirmingRightsSourceId] = useState<string | null>(null);
  const [uploadingSourceId, setUploadingSourceId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    uploadControllerRef.current?.abort();
  }, []);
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
        toastError(t("toastAlreadyRunning"));
      } else if (result.status === "completed" && result.sceneCount && result.sceneCount > 0) {
        toastSuccess(t("toastFoundMoments", { count: result.sceneCount }));
      } else if (result.status === "error") {
        toastError(result.message ?? t("toastScanFailed"));
      } else if (result.status === "timeout") {
        toastError(result.message ?? t("toastScanTimeout"));
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastScanFailed"));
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
      toastError(t("toastRightsRequired"));
      throw new Error(t("rightsError"));
    }
    const source = await add();
    try {
      await confirmSourceRights(source.id);
      toastSuccess(t("toastSourceAdded"));
      setRightsAcknowledged(false);
    } catch {
      toastError(t("toastRightsNotRecorded"));
      await refresh();
    }
  };

  const handleAddSourceByUrl = (url: string) => addWithRights(() => addSourceByUrl(url));

  const handleAddSource = async (videoId: string) => {
    try {
      await addWithRights(() => addSource(videoId));
    } catch (err) {
      if (rightsAcknowledged) toastError(err instanceof Error ? err.message : t("toastAddSourceFailed"));
    }
  };

  const handleConfirmRights = async (sourceId: string) => {
    setConfirmingRightsSourceId(sourceId);
    try {
      await confirmSourceRights(sourceId);
      toastSuccess(t("toastRightsConfirmed"));
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastConfirmRightsFailed"));
    } finally {
      setConfirmingRightsSourceId(null);
    }
  };

  const handleUploadSourceMedia = async (sourceId: string, file: File) => {
    const maxBytes = UPLOAD_MAX_SIZE_BYTES;
    if (file.size <= 0 || file.size > maxBytes) {
      toastError(file.size > maxBytes ? t("toastMediaUploadTooLarge") : t("toastMediaUploadFailed"));
      return;
    }
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const supportedExtensions = new Set(["mp4", "mov", "m4v", "webm", "mkv"]);
    if (!file.type.startsWith("video/") && !supportedExtensions.has(extension)) {
      toastError(t("toastMediaUploadInvalidType"));
      return;
    }
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingSourceId(sourceId);
    setUploadProgress(0);
    try {
      await uploadSourceMedia(sourceId, file, setUploadProgress, controller.signal);
      toastSuccess(t("toastMediaUploaded"));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        toastError(err instanceof Error ? err.message : t("toastMediaUploadFailed"));
      }
    } finally {
      if (uploadControllerRef.current === controller) uploadControllerRef.current = null;
      setUploadingSourceId(null);
      setUploadProgress(0);
    }
  };

  const handleCancelUpload = () => {
    uploadControllerRef.current?.abort();
  };

  const handleRemove = async () => {
    if (pendingRemoval === null) return;
    setRemoving(true);
    try {
      await removeSource(pendingRemoval.id);
      toastSuccess(t("toastSourceRemoved"));
      setPendingRemoval(null);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastRemoveFailed"));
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
      toastSuccess(t("toastMakingClips", { count: result.count }));
      setSelectedSceneIds(new Set());
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastMakeClipsFailed"));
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
    return <ProjectSkeleton />;
  }

  if (error || !data) {
    return (
      <div data-testid="project-error" className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-danger" role="alert">
          {error || t("notFound")}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button data-testid="project-retry" variant="outline" onClick={() => void refresh()}>
            {t("retry")}
          </Button>
          <Button variant="ghost" onClick={() => router.push("/projects")}>
            {t("backToProjects")}
          </Button>
        </div>
      </div>
    );
  }

  const sceneById = new Map(data.scenes.map((s) => [s.id, s]));
  const deliveredClips = [...data.clips].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const hasCompletedClips = data.clips.some((clip) => clip.status === "completed");

  return (
    <div data-testid="project-workspace" className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {/* Header */}
      <div className="space-y-3">
        <nav aria-label={t("breadcrumb")} className="flex items-center gap-1 text-xs text-muted-foreground">
          <Link href="/projects" className="rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("backToProjects")}
          </Link>
          <ChevronRight className="h-3 w-3 rtl:rotate-180" aria-hidden="true" />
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
            <Settings2 className="me-1.5 h-4 w-4" aria-hidden="true" />
            {t("settings")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Rail first on mobile: you add a source before you see moments. */}
        <aside data-testid="project-sources" className="space-y-4 lg:order-2" aria-label={t("sourcesAria")}>
          <Panel className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                {t("sources")} <span className="text-muted-foreground tabular">({data.sources.length})</span>
              </h2>
              <div className="flex rounded-lg border border-hairline p-0.5" role="tablist" aria-label={t("addSourceMethod")}>
                {(
                  [
                    { id: "url", label: t("link"), icon: LinkIcon },
                    { id: "browse", label: t("myChannel"), icon: Youtube },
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
              <span>{t("rightsAck")}</span>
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
                setPendingRemoval({ id, title: source?.title ?? t("thisSource") });
              }}
              onGenerateScenes={handleGenerateScenes}
              onConfirmRights={handleConfirmRights}
              onUploadMedia={handleUploadSourceMedia}
              generatingSourceId={generatingSourceId}
              confirmingRightsSourceId={confirmingRightsSourceId}
              uploadingSourceId={uploadingSourceId}
              uploadProgress={uploadProgress}
              onCancelUpload={handleCancelUpload}
            />
          </Panel>

          <Panel>
            <div data-testid="project-pipeline">
            <PipelineRunPanel
              projectId={projectId}
              onRunSettled={refresh}
              sources={data.sources.map((source) => ({
                id: source.id,
                title: source.title,
                youtubeUrl: source.youtubeUrl,
                rightsConfirmed: source.rightsConfirmed,
                mediaStatus: source.mediaStatus,
              }))}
            />
            </div>
          </Panel>

          <div className="hidden lg:block">
            <ProjectUsageCard projectId={projectId} />
          </div>
        </aside>

        <div data-testid="project-moments" className="min-w-0 space-y-8 lg:order-1">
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
            <section data-testid="project-delivered-clips" aria-labelledby="delivery-title" className="space-y-3">
              <div>
                <h2 id="delivery-title" className="text-lg font-semibold">
                  {t("clipsTitle")} <span className="text-muted-foreground tabular">({deliveredClips.length})</span>
                </h2>
                <p className="text-xs text-muted-foreground">{t("clipsSubtitle")}</p>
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
                          {clip.platform ? clip.platform.replace(/-/g, " ") : t("vertical")} · {clip.aspectRatio ?? "9:16"}
                          {clip.createdAt ? ` · ${formatDate(locale, new Date(clip.createdAt), { day: "numeric", month: "short" })}` : ""}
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
                              {t("edit")}
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-9 w-9"
                              onClick={() => downloadClip(clip.id)}
                              aria-label={t("downloadAria", { name })}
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

          <div data-testid="project-export-packages">
            <ExportPackagesCard projectId={projectId} hasCompletedClips={hasCompletedClips} />
          </div>

          <div className="lg:hidden">
            <ProjectUsageCard projectId={projectId} />
          </div>
        </div>
      </div>

      <Sheet
        open={settingsOpen}
        title={t("settingsSheetTitle")}
        description={t("settingsSheetDescription")}
        onClose={() => setSettingsOpen(false)}
        closeLabel={tCommon("close")}
      >
        <ProjectSettingsCard projectId={projectId} settings={data.project.settings ?? null} />
      </Sheet>

      <ConfirmDialog
        open={pendingRemoval !== null}
        title={t("removeTitle")}
        description={t.rich("removeDescription", {
          title: pendingRemoval?.title ?? "",
          strong: (chunks) => <strong className="text-foreground">{chunks}</strong>,
        })}
        confirmLabel={t("removeConfirm")}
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
    <Suspense fallback={<ProjectSkeleton />}>
      <ProjectDetailContent />
    </Suspense>
  );
}
