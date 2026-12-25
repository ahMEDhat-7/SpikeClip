"use client";

import { Suspense, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import React from "react";
import { Loader2, ArrowLeft, Link, Youtube, Download, CheckCircle2, XCircle, Sparkles, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { VideoBrowser } from "@/presentation/components/youtube/VideoBrowser";
import { UrlSourceInput } from "@/presentation/components/projects/UrlSourceInput";
import { SourceList } from "@/presentation/components/projects/SourceList";
import { SceneResults } from "@/presentation/components/scenes/SceneResults";
import { ProjectUsageCard } from "@/presentation/components/projects/ProjectUsageCard";
import { PipelineRunPanel } from "@/presentation/components/projects/PipelineRunPanel";
import { ProjectSettingsCard } from "@/presentation/components/projects/ProjectSettingsCard";
import { ExportPackagesCard } from "@/presentation/components/projects/ExportPackagesCard";
import { PlatformSelector } from "@/presentation/components/studio/PlatformSelector";
import { PLATFORMS, type Platform } from "@/domain/entities/platform";
import { useProjectDetails } from "@/application/hooks/use-projects";
import { useYoutubeConnection } from "@/application/hooks/use-youtube-connection";
import { toastError, toastSuccess } from "@/lib/toast";

function ProjectDetailContent() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const { connected, channel } = useYoutubeConnection();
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
  const [selectedPlatform, setSelectedPlatform] = useState<Platform | null>(PLATFORMS[0]);

  const handleGenerateScenes = async (sourceId: string) => {
    setGeneratingSourceId(sourceId);
    try {
      const result = await generateScenes(sourceId);
      if (result.status === "already_running") {
        toastError("Scene generation already in progress");
      } else if (result.status === "completed" && result.sceneCount && result.sceneCount > 0) {
        toastSuccess(`Generated ${result.sceneCount} scenes`);
      } else if (result.status === "error") {
        toastError(result.message ?? "Scene generation failed");
      } else if (result.status === "timeout") {
        toastError(result.message ?? "Generation is taking longer than expected");
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to generate scenes");
    } finally {
      setGeneratingSourceId(null);
    }
  };

  const requireRightsAcknowledgement = (): boolean => {
    if (rightsAcknowledged) return true;
    toastError("Confirm that you own this content or have permission to repurpose it first");
    return false;
  };

  const handleAddSourceByUrl = async (url: string) => {
    if (!requireRightsAcknowledgement()) {
      throw new Error("Rights confirmation is required before adding a source");
    }
    const source = await addSourceByUrl(url);
    await confirmSourceRights(source.id);
    toastSuccess("Source added and processing rights recorded");
  };

  const handleAddSource = async (videoId: string) => {
    if (!requireRightsAcknowledgement()) return;
    try {
      const source = await addSource(videoId);
      await confirmSourceRights(source.id);
      toastSuccess("Source added and processing rights recorded");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to add source");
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

  const handleToggleScene = (sceneId: string) => {
    setSelectedSceneIds((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) {
        next.delete(sceneId);
      } else {
        next.add(sceneId);
      }
      return next;
    });
  };

  const handleExport = async (sceneIds: string[]) => {
    setExporting(true);
    try {
      const result = await exportClips(sceneIds, { platform: selectedPlatform?.id });
      toastSuccess(`Enqueued ${result.count} clip(s) for export`);
      setSelectedSceneIds(new Set());
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to export clips");
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadClip = async (clipId: string) => {
    window.open(`/api/projects/${projectId}/clips/${clipId}/download`, "_blank");
  };

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-sm text-muted-foreground">{error ?? "Project not found"}</p>
        <Button variant="outline" size="sm" onClick={() => router.push("/projects")}>
          Back to Projects
        </Button>
      </div>
    );
  }

  const hasSource = data.sources.length > 0;
  const hasAnalyzed = data.sources.some((s) => s.sourceStatus === "completed");
  const isAnalyzing = data.sources.some((s) => s.sourceStatus === "analyzing");
  const hasScenes = data.scenes.length > 0;
  const hasClips = data.clips.length > 0;
  const hasCompletedClips = data.clips.some((clip) => clip.status === "completed");

  /**
   * S-C (C4): the editor reads `clipId` — a scene with no clip yet must pass
   * `sceneId` so the editor can resolve it, otherwise "Open editor" silently
   * opened `clips[0]`.
   */
  const openEditor = (sceneId: string) => {
    const clip = data.clips.find((candidate) => candidate.sceneId === sceneId);
    const handoff =
      clip !== undefined ? `clipId=${encodeURIComponent(clip.id)}` : `sceneId=${encodeURIComponent(sceneId)}`;
    router.push(
      `/projects/${projectId}/editor?${handoff}&platform=${selectedPlatform?.id || "youtube-shorts"}`,
    );
  };

  const steps = [
    { label: "Source", href: "#section-sources", done: hasSource },
    { label: "Analyze", href: "#section-pipeline", done: hasAnalyzed, active: isAnalyzing },
    { label: "Scenes", href: "#section-scenes", done: hasScenes },
    { label: "Export", href: hasClips ? "#section-clips" : "#section-exports", done: hasClips },
  ];

  const firstSceneId = data.scenes[0]?.id;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-background">
      <div className="border-b border-hairline bg-background">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 sm:px-6 py-2.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push("/projects")}
            className="text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Projects
          </Button>
          <span className="text-border" aria-hidden="true">/</span>
          <span className="truncate text-sm font-medium text-foreground">
            {data.project.name}
          </span>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6 py-8 sm:py-10">
        <div className="flex flex-col gap-4 border-b border-hairline pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight truncate">
              {data.project.name}
            </h1>
            {data.project.description && (
              <p className="text-sm text-muted-foreground">{data.project.description}</p>
            )}
            {connected && channel && (
              <p className="text-xs text-muted-foreground font-mono tabular-nums pt-0.5">
                {channel.title} · {channel.videoCount} videos
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {firstSceneId && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  router.push(
                    `/projects/${projectId}/studio?sceneId=${encodeURIComponent(firstSceneId)}&platform=${selectedPlatform?.id || "youtube-shorts"}`,
                  )
                }
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Open Studio
              </Button>
            )}
            {hasClips && (
              <Button
                size="sm"
                onClick={() => router.push(`/projects/${projectId}/editor`)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                Open Editor
              </Button>
            )}
          </div>
        </div>

        {/* Clickable workflow rail */}
        <nav
          aria-label="Project workflow steps"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-[8px] border border-hairline bg-surface-2/50 px-4 py-2.5"
        >
          {steps.map((step, i) => (
            <React.Fragment key={step.label}>
              {i > 0 && (
                <div
                  className={`hidden sm:block h-px w-8 transition-colors ${
                    step.done ? "bg-success" : "bg-hairline"
                  }`}
                  aria-hidden="true"
                />
              )}
              <a
                href={step.href}
                className="flex items-center gap-2 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-hover"
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-mono tabular-nums transition-colors ${
                    step.done
                      ? "border-success bg-success/10 text-success"
                      : step.active
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-hairline text-muted-foreground"
                  }`}
                >
                  {i + 1}
                </span>
                <span
                  className={`text-xs transition-colors ${
                    step.done || step.active ? "font-medium text-foreground" : "text-muted-foreground"
                  }`}
                >
                  {step.label}
                </span>
              </a>
            </React.Fragment>
          ))}
        </nav>

        {/* Suggested next step */}
        {!hasSource && (
          <div className="rounded-[8px] border border-dashed border-hairline bg-surface/40 px-4 py-3 text-center">
            <p className="text-xs text-muted-foreground">
              Confirm usage rights and paste a YouTube URL below to start analyzing scenes.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-6 min-w-0">
            <div id="section-pipeline" className="scroll-mt-24">
              <PipelineRunPanel
                projectId={projectId}
                sources={data.sources.map((source) => ({
                  id: source.id,
                  title: source.title,
                  youtubeUrl: source.youtubeUrl,
                  rightsConfirmed: source.rightsConfirmed,
                }))}
              />
            </div>
            <ProjectSettingsCard projectId={projectId} settings={data.project.settings ?? null} />

            <Card id="section-sources" className="scroll-mt-24">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base tabular-nums">Sources ({data.sources.length})</CardTitle>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant={addMode === "url" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setAddMode("url")}
                >
                  <Link className="h-3.5 w-3.5" aria-hidden="true" />
                  Paste URL
                </Button>
                <Button
                  variant={addMode === "browse" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setAddMode("browse")}
                >
                  <Youtube className="h-3.5 w-3.5" aria-hidden="true" />
                  Browse
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <label className="flex items-start gap-2.5 rounded-md border border-hairline bg-surface-2/60 p-3 text-xs text-muted-foreground cursor-pointer">
                <Checkbox
                  checked={rightsAcknowledged}
                  onChange={(e) => setRightsAcknowledged(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="leading-relaxed">
                  I own this content or have permission to repurpose it. Public availability does
                  not grant download or derivative-work rights.
                </span>
              </label>
              {addMode === "url" ? (
                <UrlSourceInput onAddUrl={handleAddSourceByUrl} disabled={!rightsAcknowledged} />
              ) : (
                <VideoBrowser
                  onAddVideo={handleAddSource}
                  showAddButton
                />
              )}
              <SourceList
                sources={data.sources}
                onRemove={(id) => removeSource(id)}
                onGenerateScenes={handleGenerateScenes}
                onConfirmRights={handleConfirmRights}
                generatingSourceId={generatingSourceId}
                confirmingRightsSourceId={confirmingRightsSourceId}
              />
            </CardContent>
          </Card>
          </div>

          <div className="space-y-6 min-w-0">
            <div id="section-scenes" className="scroll-mt-24">
              <SceneResults
                scenes={data.scenes}
                onRefresh={refresh}
                onSelectScene={(scene) => openEditor(scene.id)}
                onOpenEditor={(scene) => openEditor(scene.id)}
                selectedSceneIds={selectedSceneIds}
                onToggleScene={handleToggleScene}
                onExport={handleExport}
                exporting={exporting}
              />
            </div>

            <PlatformSelector selected={selectedPlatform} onSelect={setSelectedPlatform} />
          </div>
        </div>

        {data.clips.length > 0 && (
          <Card id="section-clips" className="scroll-mt-24">
            <CardHeader>
              <CardTitle className="text-base tabular-nums">Clips ({data.clips.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-hairline border-t border-b border-hairline">
                {data.clips.map((clip) => (
                  <div
                    key={clip.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium font-mono">
                        Clip {clip.id.slice(0, 8)}
                      </p>
                      {clip.errorMessage && (
                        <p className="mt-1 break-words whitespace-pre-wrap text-xs text-destructive">
                          {clip.errorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium capitalize ${
                          clip.status === "completed"
                            ? "text-success"
                            : clip.status === "failed"
                              ? "text-destructive"
                              : "text-primary"
                        }`}
                      >
                        {clip.status === "completed" && (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {clip.status === "failed" && (
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {clip.status}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          router.push(
                            `/projects/${projectId}/editor?clipId=${encodeURIComponent(clip.id)}&platform=${selectedPlatform?.id || "youtube-shorts"}`,
                          )
                        }
                      >
                        Edit
                      </Button>
                      {clip.status === "completed" && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDownloadClip(clip.id)}
                          aria-label={`Download clip ${clip.id.slice(0, 8)}`}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <div id="section-exports" className="scroll-mt-24">
          <ExportPackagesCard projectId={projectId} hasCompletedClips={hasCompletedClips} />
        </div>

        <ProjectUsageCard projectId={projectId} />
      </div>
    </div>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-background">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <ProjectDetailContent />
    </Suspense>
  );
}
