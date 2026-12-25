"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StudioLayout } from "@/presentation/components/studio/StudioLayout";
import { useProjectDetails } from "@/application/hooks/use-projects";

interface SceneData {
  id: string;
  startTime: number;
  endTime: number;
  duration: number;
  sourceId: string;
}

function StudioContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const sceneId = searchParams.get("sceneId");
  const platform = searchParams.get("platform") || "youtube-shorts";

  const { data, loading, error } = useProjectDetails(projectId);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [scene, setScene] = useState<SceneData | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [prepareError, setPrepareError] = useState<string | null>(null);

  useEffect(() => {
    if (!sceneId) {
      setPrepareError("Scene not specified");
      setPreparing(false);
      return;
    }
    if (loading) return;
    if (error || !data) {
      setPreparing(false);
      return;
    }

    const foundScene = data.scenes.find((s: SceneData) => s.id === sceneId);
    if (!foundScene) {
      setPrepareError("Scene not found");
      setPreparing(false);
      return;
    }

    setScene(foundScene);

    let cancelled = false;
    const prepareSource = async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/clips/editor-source`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            sourceId: foundScene.sourceId,
            startTime: foundScene.startTime,
            endTime: foundScene.endTime,
          }),
        });

        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.message || `Failed to prepare source (${res.status})`);
        }

        const result = (await res.json()) as { url: string };
        if (!cancelled) setSourceUrl(result.url);
      } catch (err) {
        if (!cancelled) {
          setPrepareError(err instanceof Error ? err.message : "Failed to prepare source");
        }
      } finally {
        if (!cancelled) setPreparing(false);
      }
    };

    void prepareSource();
    return () => {
      cancelled = true;
    };
  }, [data, sceneId, projectId, loading, error]);

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Loading project...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="max-w-lg break-words text-sm text-muted-foreground">{error ?? "Project not found"}</p>
        <Button variant="outline" size="sm" onClick={() => router.push("/projects")}>
          Back to Projects
        </Button>
      </div>
    );
  }

  if (preparing) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Preparing source video...</p>
          <p className="max-w-sm text-xs text-muted-foreground">This can take a moment while the source segment is prepared.</p>
        </div>
      </div>
    );
  }

  if (prepareError || !scene || !sourceUrl) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-4 px-4 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-foreground">Unable to open studio</p>
          <p className="break-words text-xs text-muted-foreground leading-relaxed">
            {prepareError ?? "Could not prepare source video."}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => router.push(`/projects/${projectId}`)}>
            Back to Project
          </Button>
          {sceneId && (
            <Button
              size="sm"
              onClick={() =>
                router.push(
                  `/projects/${projectId}/editor?sceneId=${encodeURIComponent(sceneId)}&platform=${encodeURIComponent(platform)}`,
                )
              }
            >
              Open Clip Editor
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <StudioLayout
      projectId={projectId}
      sceneId={sceneId!}
      jobId={projectId}
      sourceUrl={sourceUrl}
      platform={platform}
      sceneStart={scene.startTime}
      sceneEnd={scene.endTime}
      projectName={data.project.name}
    />
  );
}

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-background">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <StudioContent />
    </Suspense>
  );
}
