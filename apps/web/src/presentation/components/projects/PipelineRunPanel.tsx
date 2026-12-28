"use client";

/**
 * Production panel — the one automatic path from source to finished clips
 * (C1, C2). The 11 pipeline stages are grouped into four phases users can
 * read at a glance (Understand → Discover → Compose → Deliver); the full
 * stage list stays one click away for troubleshooting.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2, Play, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import { usePipelineRuns } from "@/application/hooks/use-pipeline-runs";
import type { PipelineRunView, PipelineStageView } from "@/domain/ports/project-api.port";
import { formatDate } from "@/i18n/format";
import type { AppLocale } from "@/i18n/routing";
import { PHASES, phaseStatesFromRun, stageTranslationKey } from "@/lib/pipeline-phases";
import { toastError, toastSuccess } from "@/lib/toast";
import { PhaseStrip } from "./PhaseStrip";

function StageList({ stages, currentStage }: { stages: PipelineStageView[]; currentStage: string | null }) {
  const t = useTranslations("workspace");
  return (
    <ol className="space-y-1" aria-label={t("pipeline.pipelineStagesAria")}>
      {PHASES.map((phase) => {
        const inPhase = stages.filter((s) => phase.stages.includes(s.stage));
        if (inPhase.length === 0) return null;
        return (
          <li key={phase.id} className="space-y-1">
            <p className="pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t(`phases.items.${phase.id}.label`)}
            </p>
            <ol className="space-y-1">
              {inPhase.map((stage) => {
                const isCurrent = stage.stage === currentStage && stage.status === "running";
                const key = stageTranslationKey(stage.stage);
                const label = key !== null ? t(`phases.${key}` as never) : stage.stage.replace(/[-_]+/g, " ");
                return (
                  <li
                    key={stage.stage}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-background/40 px-2.5 py-1.5 text-xs"
                    data-testid={`stage-${stage.stage}`}
                    data-status={stage.status}
                  >
                    <span className={isCurrent ? "font-medium text-foreground" : "text-foreground/80"}>
                      {label}
                    </span>
                    <span className="ms-auto flex items-center gap-2">
                      {stage.attempts > 1 && (
                        <span className="text-muted-foreground">{t("pipeline.attempt", { count: stage.attempts })}</span>
                      )}
                      <StatusPill status={stage.status} />
                    </span>
                    {stage.errorMessage !== null && (
                      <p className="basis-full whitespace-pre-wrap break-words text-danger">{stage.errorMessage}</p>
                    )}
                  </li>
                );
              })}
            </ol>
          </li>
        );
      })}
    </ol>
  );
}

function RunCard({
  run,
  name,
  cancelling,
  onCancel,
  defaultOpen,
}: {
  run: PipelineRunView;
  name: string;
  cancelling: boolean;
  onCancel: (runId: string) => void;
  defaultOpen: boolean;
}) {
  const t = useTranslations("workspace.pipeline");
  const tw = useTranslations("workspace");
  const locale = useLocale() as AppLocale;
  const active = run.status === "pending" || run.status === "running";
  const completedStages = run.stages.filter((stage) => stage.status === "completed").length;
  const phases = phaseStatesFromRun(run);
  const currentStageKey = run.currentStage !== null ? stageTranslationKey(run.currentStage) : null;
  const currentStageLabel =
    currentStageKey !== null
      ? tw(`phases.${currentStageKey}` as never)
      : run.currentStage?.replace(/[-_]+/g, " ") ?? "";
  const started = run.startedAt !== null ? formatDate(locale, new Date(run.startedAt), { dateStyle: "medium", timeStyle: "short" }) : "—";
  const finished = run.completedAt !== null ? formatDate(locale, new Date(run.completedAt), { dateStyle: "medium", timeStyle: "short" }) : null;

  return (
    <div
      className="space-y-3 rounded-xl border border-hairline bg-surface/60 p-3"
      data-testid="pipeline-run"
      data-status={run.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">{name}</p>
        <StatusPill status={run.status} />
        <span className="text-xs text-muted-foreground tabular">
          {t("stagesCount", { completed: completedStages, total: run.stages.length })}
          {run.currentStage !== null && active ? t("currentStage", { stage: currentStageLabel }) : ""}
        </span>
        {active && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ms-auto"
            onClick={() => onCancel(run.id)}
            disabled={cancelling}
            aria-label={t("cancelAria", { name })}
          >
            {cancelling ? <Loader2 className="me-1 h-3 w-3 animate-spin" aria-hidden="true" /> : null}
            {t("cancel")}
          </Button>
        )}
      </div>

      <PhaseStrip states={phases} />

      {run.errorMessage !== null && (
        <p className="whitespace-pre-wrap break-words rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
          {run.errorMessage}
        </p>
      )}

      <details className="group" open={defaultOpen}>
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          {t("stageDetails")}
        </summary>
        <StageList stages={run.stages} currentStage={run.currentStage} />
        <p className="pt-2 text-xs text-muted-foreground">
          {t("started", { date: started })}
          {finished !== null ? t("finished", { date: finished }) : ""}
        </p>
      </details>
    </div>
  );
}

export function PipelineRunPanel({
  projectId,
  sources,
  onRunSettled,
}: {
  projectId: string;
  sources: ReadonlyArray<{ id: string; title: string | null; youtubeUrl: string; rightsConfirmed: boolean; mediaStatus: string }>;
  onRunSettled?: () => void;
}) {
  const t = useTranslations("workspace.pipeline");
  const locale = useLocale() as AppLocale;
  const { runs, loading, error, starting, cancelling, start, cancel, refresh } = usePipelineRuns(projectId);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const userPicked = useRef(false);
  const previousStatuses = useRef(new Map<string, PipelineRunView["status"]>());

  useEffect(() => {
    for (const run of runs) {
      const previous = previousStatuses.current.get(run.id);
      const wasActive = previous === "pending" || previous === "running";
      const isTerminal = run.status !== "pending" && run.status !== "running";
      if (wasActive && isTerminal) onRunSettled?.();
      previousStatuses.current.set(run.id, run.status);
    }
  }, [runs, onRunSettled]);

  const startableSources = useMemo(
    () => sources.filter((source) => source.rightsConfirmed && source.mediaStatus === "available"),
    [sources],
  );

  // One eligible source → preselect it, so the primary action is one click.
  useEffect(() => {
    if (selectedSourceId !== "" && !startableSources.some((s) => s.id === selectedSourceId)) {
      setSelectedSourceId("");
    } else if (!userPicked.current && selectedSourceId === "" && startableSources.length === 1) {
      setSelectedSourceId(startableSources[0].id);
    }
  }, [selectedSourceId, startableSources]);

  const hasActiveRun = runs.some((run) => run.status === "pending" || run.status === "running");

  const handleStart = async () => {
    if (selectedSourceId === "") {
      toastError(t("errorSelectSource"));
      return;
    }
    try {
      // Unique per click: a retried POST is idempotent, a second click is a new run.
      await start({
        sourceId: selectedSourceId,
        idempotencyKey: `${projectId}-${selectedSourceId}-${Date.now().toString(36)}`,
      });
      toastSuccess(t("toastStarted"));
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastStartFailed"));
    }
  };

  const handleCancel = async (runId: string) => {
    try {
      await cancel(runId);
      toastSuccess(t("toastCancelRequested"));
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastCancelFailed"));
    }
  };

  const [latest, ...older] = runs;

  const runLabel = (index: number, createdAt: string | null): string => {
    const date = createdAt ? new Date(createdAt) : null;
    if (date && !Number.isNaN(date.getTime())) {
      return t("runNameWithDate", {
        index,
        date: formatDate(locale, date, { day: "numeric", month: "short" }),
      });
    }
    return t("runName", { index });
  };

  return (
    <section aria-labelledby={`production-${projectId}`} className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`production-${projectId}`} className="text-base font-semibold">
            {t("sectionTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("sectionSubtitle")}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0"
          onClick={() => void refresh()}
          aria-label={t("refreshAria")}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1.5">
          <label htmlFor={`run-source-${projectId}`} className="text-xs font-medium text-muted-foreground">
            {t("sourceLabel")}
          </label>
          <select
            id={`run-source-${projectId}`}
            className="h-10 w-full rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={selectedSourceId}
            onChange={(event) => {
              userPicked.current = true;
              setSelectedSourceId(event.target.value);
            }}
            disabled={startableSources.length === 0}
          >
            <option value="">
              {startableSources.length === 0 ? t("noEligibleSource") : t("selectSource")}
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
          className="h-10"
          onClick={() => void handleStart()}
          disabled={starting || selectedSourceId === ""}
          aria-label={t("startAria")}
        >
          {starting ? (
            <Loader2 className="me-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="me-1.5 h-4 w-4" aria-hidden="true" />
          )}
          {hasActiveRun ? t("startAnother") : t("makeClips")}
        </Button>
      </div>

      {error !== null && (
        <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <div className="space-y-2 py-2" aria-busy="true">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : latest === undefined ? (
        <div className="space-y-3 rounded-xl border border-dashed border-hairline p-3">
          <PhaseStrip states={{ understand: "waiting", discover: "waiting", compose: "waiting", deliver: "waiting" }} />
          <p className="text-xs text-muted-foreground">{t("noRuns")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          <RunCard
            run={latest}
            name={runLabel(runs.length, latest.createdAt)}
            cancelling={cancelling}
            onCancel={(id) => void handleCancel(id)}
            defaultOpen={latest.status === "failed"}
          />
          {older.length > 0 && (
            <details className="group">
              <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
                {t("previousRuns", { count: older.length })}
              </summary>
              <div className="space-y-3 pt-2">
                {older.map((run, index) => (
                  <RunCard
                    key={run.id}
                    run={run}
                    name={runLabel(runs.length - index - 1, run.createdAt)}
                    cancelling={cancelling}
                    onCancel={(id) => void handleCancel(id)}
                    defaultOpen={false}
                  />
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
