"use client";

/**
 * S-C (C5) — pipeline progress screen for a project (FR-008…FR-011 surface).
 */
import { useMemo, useState } from "react";
import { Loader2, Play, XCircle, CheckCircle2, Clock, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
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

function statusMeta(status: string): { label: string; className: string } {
  switch (status) {
    case "completed":
      return { label: "completed", className: "text-success" };
    case "failed":
      return { label: "failed", className: "text-destructive" };
    case "running":
      return { label: "running", className: "text-primary" };
    case "skipped":
      return { label: "manual", className: "text-muted-foreground" };
    default:
      return { label: "pending", className: "text-muted-foreground" };
  }
}

function StageRail({ stages, currentStage }: { stages: PipelineStageView[]; currentStage: string | null }) {
  return (
    <ol className="divide-y divide-hairline border-t border-b border-hairline" aria-label="Pipeline stages">
      {stages.map((stage) => {
        const meta = statusMeta(stage.status);
        const isCurrent = stage.stage === currentStage && stage.status === "running";
        return (
          <li
            key={stage.stage}
            className={`flex flex-wrap items-center gap-2 py-2 text-xs ${
              isCurrent ? "bg-surface/60 px-2 -mx-2 rounded-sm" : ""
            }`}
            data-testid={`stage-${stage.stage}`}
            data-status={stage.status}
          >
            {stage.status === "completed" ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
            ) : stage.status === "failed" ? (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
            ) : stage.status === "running" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            ) : stage.status === "skipped" ? (
              <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className={isCurrent ? "font-medium text-foreground" : "text-foreground/85"}>
              {stageLabel(stage.stage)}
            </span>
            <span className="ml-auto flex items-center gap-2 tabular-nums">
              {stage.attempts > 1 && (
                <span className="text-muted-foreground">attempt {stage.attempts}</span>
              )}
              <span className={`font-medium ${meta.className}`}>{meta.label}</span>
            </span>
            {stage.errorMessage !== null && (
              <p className="basis-full whitespace-pre-wrap pt-1 text-destructive">{stage.errorMessage}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function RunSection({
  run,
  cancelling,
  onCancel,
}: {
  run: PipelineRunView;
  cancelling: boolean;
  onCancel: (runId: string) => void;
}) {
  const status = statusMeta(run.status);
  const active = run.status === "pending" || run.status === "running";
  const completedStages = run.stages.filter((stage) => stage.status === "completed").length;

  return (
    <div className="space-y-2.5 border-t border-hairline pt-4" data-testid="pipeline-run" data-status={run.status}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold font-mono">
          Run {run.id.slice(0, 8)}
        </span>
        <span className={`text-xs font-medium ${status.className}`}>{run.status}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {completedStages}/{run.stages.length} stages
          {run.currentStage !== null && active ? ` · ${stageLabel(run.currentStage)}` : ""}
        </span>
        {active && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => onCancel(run.id)}
            disabled={cancelling}
            aria-label={`Cancel run ${run.id.slice(0, 8)}`}
          >
            {cancelling ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : null}
            Cancel
          </Button>
        )}
      </div>
      {run.errorMessage !== null && (
        <p className="whitespace-pre-wrap rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive">
          {run.errorMessage}
        </p>
      )}
      <StageRail stages={run.stages} currentStage={run.currentStage} />
      <p className="text-xs text-muted-foreground tabular-nums">
        Started {run.startedAt !== null ? new Date(run.startedAt).toLocaleString() : "—"}
        {run.completedAt !== null ? ` · finished ${new Date(run.completedAt).toLocaleString()}` : ""}
      </p>
    </div>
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
        <CardTitle className="text-base">Pipeline</CardTitle>
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="space-y-1.5 flex-1 min-w-0">
            <label htmlFor={`run-source-${projectId}`} className="text-xs font-medium text-muted-foreground">
              Source
            </label>
            <select
              id={`run-source-${projectId}`}
              className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:opacity-50"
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
            className="h-9"
            onClick={() => void handleStart()}
            disabled={starting || selectedSourceId === ""}
            aria-label="Start pipeline run"
          >
            {starting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Start run
          </Button>
        </div>

        {error !== null && (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading runs…
          </div>
        ) : runs.length === 0 ? (
          <p className="border-t border-hairline pt-4 pb-2 text-center text-sm text-muted-foreground">
            No runs yet. Confirm rights, then start a run to process the source automatically.
          </p>
        ) : (
          <div className="space-y-4">
            {runs.map((run) => (
              <RunSection key={run.id} run={run} cancelling={cancelling} onCancel={(id) => void handleCancel(id)} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
