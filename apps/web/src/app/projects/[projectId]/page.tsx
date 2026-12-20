"use client";

import { Suspense, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import React from "react";
import { Loader2, ArrowLeft, Plus, Link, Youtube, Download, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { PLATFORMS, type Platform, type PlatformId } from "@/domain/entities/platform";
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
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{error ?? "Project not found"}</p>
        <Button variant="outline" onClick={() => router.push("/projects")}>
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
    { label: "Source", done: hasSource },
    { label: "Analyze", done: hasAnalyzed, active: isAnalyzing },
    { label: "Scenes", done: hasScenes },
    { label: "Export", done: hasClips },
  ];

  return (
    <div className="min-h-screen bg-background">
      <div className="flex items-center gap-3 border-b bg-background/80 px-4 py-2 backdrop-blur-sm">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/projects")}
        >
          <ArrowLeft className="mr-1 h-4 w-4" />
          Projects
        </Button>
        <span className="truncate text-sm font-medium text-foreground/80">
          {data.project.name}
        </span>
      </div>

      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">{data.project.name}</h1>
            {data.project.description && (
              <p className="text-muted-foreground">{data.project.description}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {connected && channel && (
              <span className="text-sm text-muted-foreground">
                {channel.title} ({channel.videoCount} videos)
              </span>
            )}
          </div>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-2 py-2">
          {steps.map((step, i) => (
            <React.Fragment key={step.label}>
              {i > 0 && (
                <div className={`h-px w-8 transition-colors ${step.done ? "bg-green-500" : "bg-muted"}`} />
              )}
              <div className="flex items-center gap-1.5">
                <div className={`h-2 w-2 rounded-full transition-colors ${
                  step.done ? "bg-green-500" : step.active ? "bg-blue-500 animate-pulse" : "bg-muted"
                }`} />
                <span className={`text-xs transition-colors ${
                  step.done || step.active ? "text-foreground" : "text-muted-foreground"
                }`}>
                  {step.label}
                </span>
              </div>
            </React.Fragment>
          ))}
        </div>

        {/* Suggested next step */}
        {!hasSource && (
          <Card className="border-dashed">
            <CardContent className="py-4 text-center">
              <p className="text-sm text-muted-foreground">
                Paste a YouTube URL above to get started
              </p>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <PipelineRunPanel
              projectId={projectId}
              sources={data.sources.map((source) => ({
                id: source.id,
                title: source.title,
                youtubeUrl: source.youtubeUrl,
                rightsConfirmed: source.rightsConfirmed,
              }))}
            />
            <ProjectSettingsCard projectId={projectId} settings={data.project.settings ?? null} />

            <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-lg">Sources ({data.sources.length})</CardTitle>
              <div className="flex gap-1">
                <Button
                  variant={addMode === "url" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setAddMode("url")}
                >
                  <Link className="mr-1 h-3 w-3" />
                  Paste URL
                </Button>
                <Button
                  variant={addMode === "browse" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setAddMode("browse")}
                >
                  <Youtube className="mr-1 h-3 w-3" />
                  Browse
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <label className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
                <Checkbox
                  checked={rightsAcknowledged}
                  onChange={(e) => setRightsAcknowledged(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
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

          <div className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-lg">Scenes ({data.scenes.length})</CardTitle>
              </CardHeader>
              <CardContent>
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
              </CardContent>
            </Card>

            <PlatformSelector selected={selectedPlatform} onSelect={setSelectedPlatform} />
          </div>
        </div>

        {data.clips.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Clips ({data.clips.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {data.clips.map((clip) => (
                  <div
                    key={clip.id}
                    className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        Clip {clip.id.slice(0, 8)}
                      </p>
                      {clip.errorMessage && (
                        <p className="mt-1 break-words whitespace-pre-wrap text-xs text-destructive">
                          {clip.errorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <Badge variant={
                        clip.status === "completed" ? "default" :
                        clip.status === "failed" ? "destructive" :
                        "secondary"
                      }>
                        {clip.status}
                      </Badge>
                      {clip.status === "completed" && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDownloadClip(clip.id)}
                          aria-label={`Download clip ${clip.id.slice(0, 8)}`}
                        >
                          <Download className="h-3 w-3" />
                        </Button>
                      )}
                      {clip.status === "failed" && (
                        <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
                      )}
                      {clip.status === "completed" && (
                        <CheckCircle2 className="h-4 w-4 text-green-500" aria-hidden="true" />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <ExportPackagesCard projectId={projectId} hasCompletedClips={hasCompletedClips} />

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
