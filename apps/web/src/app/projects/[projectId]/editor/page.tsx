"use client";

import { useParams } from "next/navigation";
import { ArrowLeft, FileWarning } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

/**
 * The clip editor is being rebuilt on the native rendering path (see ADR-001 /
 * ADR-002). Until that path ships, this route renders a static, accessible
 * notification instead of embedding a third-party editor.
 *
 * This state intentionally performs no data fetching and renders no iframe, so
 * it behaves identically with or without `sceneId`/`platform` query parameters.
 */
export default function ProjectEditorPage() {
  const params = useParams();
  const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
  const projectHref = projectId ? `/projects/${projectId}` : "/projects";

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-lg space-y-6 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <FileWarning className="h-7 w-7" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">Editor temporarily unavailable</h1>
          <p className="text-sm text-muted-foreground">
            The clip editor is being rebuilt and is not available right now. Your
            project, scenes, and existing clips are unchanged.
          </p>
          <p className="text-sm text-muted-foreground">
            Return to the project to review scenes and export clips, or download the
            source video to edit it externally.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <a href={projectHref} className={buttonVariants()}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to project
          </a>
          <a href="/projects" className={buttonVariants({ variant: "outline" })}>
            All projects
          </a>
        </div>
      </div>
    </main>
  );
}
