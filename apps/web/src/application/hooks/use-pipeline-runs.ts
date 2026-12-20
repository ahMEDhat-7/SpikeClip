"use client";

/**
 * S-C (C5) — pipeline run state for the project progress screen.
 *
 * Start / list / cancel wrap the S-B run API. While any run is active the
 * newest run is re-fetched every 2 s (ARCHITECTURE §8 polling fallback —
 * still well inside the PRD's "progress visible within 5 seconds" budget);
 * polling stops as soon as the run reaches a terminal status.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useProjectApi } from "@/application/providers/api-provider";
import type { PipelineRunView, StartPipelineRunBody } from "@/domain/ports/project-api.port";

const POLL_INTERVAL_MS = 2000;

const ACTIVE_STATUSES: ReadonlySet<PipelineRunView["status"]> = new Set(["pending", "running"]);

function isActive(run: PipelineRunView | null | undefined): boolean {
  return run !== null && run !== undefined && ACTIVE_STATUSES.has(run.status);
}

export interface UsePipelineRunsReturn {
  runs: PipelineRunView[];
  activeRun: PipelineRunView | null;
  loading: boolean;
  error: string | null;
  starting: boolean;
  cancelling: boolean;
  start: (body: StartPipelineRunBody) => Promise<PipelineRunView>;
  cancel: (runId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function usePipelineRuns(projectId: string): UsePipelineRunsReturn {
  const projectApi = useProjectApi();
  const [runs, setRuns] = useState<PipelineRunView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    try {
      const list = await projectApi.listRuns(projectId);
      if (!mountedRef.current) return;
      setRuns(list);
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load pipeline runs");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [projectApi, projectId]);

  // Initial load.
  useEffect(() => {
    mountedRef.current = true;
    if (projectId) void refresh();
    else setLoading(false);
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [projectId, refresh]);

  // Poll the newest run while it is active.
  useEffect(() => {
    const newest = runs[0];
    if (!isActive(newest)) return;

    timerRef.current = setTimeout(() => {
      void (async () => {
        if (!mountedRef.current || !projectId) return;
        try {
          const fresh = await projectApi.getRun(projectId, newest.id);
          if (!mountedRef.current) return;
          setRuns((prev) => {
            const rest = prev.filter((run) => run.id !== fresh.id);
            return [fresh, ...rest].sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
            );
          });
        } catch {
          // A transient poll failure must not kill progress; the next tick retries.
        }
      })();
    }, POLL_INTERVAL_MS);

    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [runs, projectId, projectApi]);

  const start = useCallback(
    async (body: StartPipelineRunBody): Promise<PipelineRunView> => {
      setStarting(true);
      setError(null);
      try {
        const run = await projectApi.startRun(projectId, body);
        setRuns((prev) => {
          const rest = prev.filter((existing) => existing.id !== run.id);
          return [run, ...rest];
        });
        return run;
      } finally {
        if (mountedRef.current) setStarting(false);
      }
    },
    [projectApi, projectId],
  );

  const cancel = useCallback(
    async (runId: string): Promise<void> => {
      setCancelling(true);
      setError(null);
      try {
        const updated = await projectApi.cancelRun(projectId, runId);
        setRuns((prev) => prev.map((run) => (run.id === updated.id ? updated : run)));
      } finally {
        if (mountedRef.current) setCancelling(false);
      }
    },
    [projectApi, projectId],
  );

  const activeRun = runs.find((run) => isActive(run)) ?? null;

  return { runs, activeRun, loading, error, starting, cancelling, start, cancel, refresh };
}
