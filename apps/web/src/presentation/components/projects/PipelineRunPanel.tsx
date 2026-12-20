"use client";

/**
 * S-C (C5) — pipeline progress screen for a project (FR-008…FR-011 surface).
 *
 * - Start a run for a selected source (idempotencyKey per click; 402 budget /
 *   403 rights errors from the S-B API surface as toasts).
 * - Run history newest-first with the full 11-stage rail: per-stage status,
 *   attempts, current-stage highlight and failure messages.
 * - Polls the active run every 2 s (hook) and offers cooperative cancel.
 */
import { useMemo, useState } from "react";
import { Loader2, Play, XCircle, CheckCircle2, Clock, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePipelineRuns } from "@/application/hooks/use-pipeline-runs";
import type { PipelineRunView, PipelineStageView } from "@/domain/ports/project-api.port";
import { toastError, toastSuccess } from "@/lib/toast";

const STAGE_LABELS: Readonly<Record<string, string>> = {
  acquisition: "Acquire media",
  preparation: "Prepare media",
  "content-understanding": "Understand content",
  "scene-generation": "Discover moments",
  "boundary-optimization": "Optimize boundaries",
  composition: "Compose",
  "caption-generation": "Captions",
  "edl-assembly": "Edit plan",
  render: "Render",
  "quality-assurance": "Quality check",
  export: "Export",
};

function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage;
}

function statusBadge(status: string): { label: string; variant: "default" | "secondary" | "destructive" | "outline" } {
  switch (status) {
    case "completed":
      return { label: "completed", variant: "default" };
    case "failed":
      return { label: "failed", variant: "destructive" };
    case "running":
      return { label: "running", variant: "secondary" };
    case "skipped":
      return { label: "manual", variant: "outline" };
    default:
      return { label: "pending", variant: "outline" };
  }
}

function StageRail({ stages, currentStage }: { stages: PipelineStageView[]; currentStage: string | null }) {
  return (
    <ol className="space-y-1.5" aria-label="Pipeline stages">
      {stages.map((stage) => {
        const badge = statusBadge(stage.status);
        const isCurrent = stage.stage === currentStage && stage.status === "running";
        return (
          <li
            key={stage.stage}
            className="flex items-center gap-2 rounded-md border border-hairline px-2 py-1.5 text-xs"
            data-testid={`stage-${stage.stage}`}
            data-status={stage.status}
          >
            {stage.status === "completed" ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-500" aria-hidden="true" />
            ) : stage.status === "failed" ? (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
            ) : stage.status === "running" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            ) : stage.status === "skipped" ? (
              <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className={isCurrent ? "font-medium text-foreground" : "text-foreground/80"}>
              {stageLabel(stage.stage)}
            </span>
            <span className="ml-auto flex items-center gap-2">
              {stage.attempts > 1 && (
                <span className="text-muted-foreground">attempt {stage.attempts}</span>
              )}
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </span>
            {stage.errorMessage !== null && (
              <p className="basis-full whitespace-pre-wrap text-destructive">{stage.errorMessage}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function RunCard({
  run,
  cancelling,
  onCancel,
}: {
  run: PipelineRunView;
  cancelling: boolean;
  onCancel: (runId: string) => void;
}) {
  const status = statusBadge(run.status);
  const active = run.status === "pending" || run.status === "running";
  const completedStages = run.stages.filter((stage) => stage.status === "completed").length;

  return (
    <Card data-testid="pipeline-run" data-status={run.status}>
      <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm font-semibold">
          Run {run.id.slice(0, 8)}
        </CardTitle>
        <Badge variant={status.variant}>{run.status}</Badge>
        <span className="text-xs text-muted-foreground">
          {completedStages}/{run.stages.length} stages
          {run.currentStage !== null && active ? ` · ${stageLabel(run.currentStage)}` : ""}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {active && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCancel(run.id)}
              disabled={cancelling}
              aria-label={`Cancel run ${run.id.slice(0, 8)}`}
            >
              {cancelling ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" /> : null}
              Cancel
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {run.errorMessage !== null && (
          <p className="whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
            {run.errorMessage}
          </p>
        )}
        <StageRail stages={run.stages} currentStage={run.currentStage} />
        <p className="text-xs text-muted-foreground">
          Started {run.startedAt !== null ? new Date(run.startedAt).toLocaleString() : "—"}
          {run.completedAt !== null ? ` · finished ${new Date(run.completedAt).toLocaleString()}` : ""}
        </p>
      </CardContent>
    </Card>
  );
}

export function PipelineRunPanel({
  projectId,
  sources,
}: {
  projectId: string;
  sources: ReadonlyArray<{ id: string; title: string | null; youtubeUrl: string; rightsConfirmed: boolean }>;
}) {
  const { runs, loading, error, starting, cancelling, start, cancel, refresh } = usePipelineRuns(projectId);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");

  const startableSources = useMemo(
    () => sources.filter((source) => source.rightsConfirmed),
    [sources],
  );

  const handleStart = async () => {
    if (selectedSourceId === "") {
      toastError("Select a source to process");
      return;
    }
    try {
      // Unique per click: a retried POST is idempotent, a second click is a new run.
      await start({
        sourceId: selectedSourceId,
        idempotencyKey: `${projectId}-${selectedSourceId}-${Date.now().toString(36)}`,
      });
      toastSuccess("Pipeline run started");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to start pipeline run");
    }
  };

  const handleCancel = async (runId: string) => {
    try {
      await cancel(runId);
      toastSuccess("Cancellation requested");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to cancel run");
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-lg">Pipeline</CardTitle>
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <label htmlFor={`run-source-${projectId}`} className="text-xs font-medium text-muted-foreground">
              Source
            </label>
            <select
              id={`run-source-${projectId}`}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
              value={selectedSourceId}
              onChange={(event) => setSelectedSourceId(event.target.value)}
              disabled={startableSources.length === 0}
            >
              <option value="">
                {startableSources.length === 0
                  ? "No source with confirmed rights yet"
                  : "Select a source…"}
              </option>
              {startableSources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.title ?? source.youtubeUrl}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleStart()}
            disabled={starting || selectedSourceId === ""}
            aria-label="Start pipeline run"
          >
            {starting ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="mr-1 h-4 w-4" aria-hidden="true" />
            )}
            Start run
          </Button>
        </div>

        {error !== null && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading runs…
          </div>
        ) : runs.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            No runs yet. Confirm rights, then start a run to process the source automatically.
          </p>
        ) : (
          <div className="space-y-3">
            {runs.map((run) => (
              <RunCard key={run.id} run={run} cancelling={cancelling} onCancel={(id) => void handleCancel(id)} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
