"use client";

/**
 * Project pipeline state. The database-backed run API is authoritative;
 * polling is a recovery path for missed SSE/proxy events and tab suspension.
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
  const [pollTick, setPollTick] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const requestSequenceRef = useRef(0);
  const listSequenceRef = useRef(0);
  const startingRef = useRef(false);
  const listControllerRef = useRef<AbortController | null>(null);
  const pollControllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    const requestId = ++listSequenceRef.current;
    try {
      const list = await projectApi.listRuns(projectId, controller.signal);
      if (!mountedRef.current || requestId !== listSequenceRef.current) return;
      setRuns(list);
      setError(null);
    } catch (err) {
      if (!mountedRef.current || requestId !== listSequenceRef.current || controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Failed to load pipeline runs");
    } finally {
      if (listControllerRef.current === controller) listControllerRef.current = null;
      if (mountedRef.current && requestId === listSequenceRef.current) setLoading(false);
    }
  }, [projectApi, projectId]);

  useEffect(() => {
    mountedRef.current = true;
    requestSequenceRef.current += 1;
    setRuns([]);
    setLoading(Boolean(projectId));
    setError(null);
    if (projectId) void refresh();
    else setLoading(false);

    return () => {
      mountedRef.current = false;
      requestSequenceRef.current += 1;
      listSequenceRef.current += 1;
      listControllerRef.current?.abort();
      pollControllerRef.current?.abort();
      listControllerRef.current = null;
      pollControllerRef.current = null;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [projectId, refresh]);

  // Poll one authoritative run at a time. A failed request schedules another
  // attempt instead of silently disabling progress updates.
  useEffect(() => {
    const newest = runs[0];
    if (!projectId || !isActive(newest)) return;

    const requestId = requestSequenceRef.current;
    const controller = new AbortController();
    pollControllerRef.current?.abort();
    pollControllerRef.current = controller;
    timerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const fresh = await projectApi.getRun(projectId, newest.id, controller.signal);
          if (!mountedRef.current || requestId !== requestSequenceRef.current) return;
          setRuns((previous) => {
            const rest = previous.filter((run) => run.id !== fresh.id);
            return [fresh, ...rest].sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
            );
          });
          setError(null);
        } catch (err) {
          if (mountedRef.current && requestId === requestSequenceRef.current && !controller.signal.aborted) {
            setError(err instanceof Error ? err.message : "Could not refresh pipeline progress.");
          }
        } finally {
          if (pollControllerRef.current === controller) pollControllerRef.current = null;
          if (mountedRef.current && requestId === requestSequenceRef.current && !controller.signal.aborted) {
            setPollTick((tick) => tick + 1);
          }
        }
      })();
    }, POLL_INTERVAL_MS);

    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      controller.abort();
      if (pollControllerRef.current === controller) pollControllerRef.current = null;
    };
  }, [runs, projectId, projectApi, pollTick]);

  const start = useCallback(async (body: StartPipelineRunBody): Promise<PipelineRunView> => {
    if (startingRef.current) throw new Error("A pipeline run is already being started.");
    const requestId = requestSequenceRef.current;
    startingRef.current = true;
    setStarting(true);
    setError(null);
    try {
      const run = await projectApi.startRun(projectId, body);
      if (mountedRef.current && requestId === requestSequenceRef.current) {
        setRuns((previous) => [run, ...previous.filter((existing) => existing.id !== run.id)]);
      }
      return run;
    } catch (err) {
      if (mountedRef.current && requestId === requestSequenceRef.current) {
        setError(err instanceof Error ? err.message : "Failed to start pipeline run.");
      }
      throw err;
    } finally {
      startingRef.current = false;
      if (mountedRef.current) setStarting(false);
    }
  }, [projectApi, projectId]);

  const cancel = useCallback(async (runId: string): Promise<void> => {
    const requestId = requestSequenceRef.current;
    setCancelling(true);
    setError(null);
    try {
      const updated = await projectApi.cancelRun(projectId, runId);
      if (mountedRef.current && requestId === requestSequenceRef.current) {
        setRuns((previous) => previous.map((run) => (run.id === updated.id ? updated : run)));
      }
    } catch (err) {
      if (mountedRef.current && requestId === requestSequenceRef.current) {
        setError(err instanceof Error ? err.message : "Failed to cancel pipeline run.");
      }
      throw err;
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }, [projectApi, projectId]);

  const activeRun = runs.find((run) => isActive(run)) ?? null;
  return { runs, activeRun, loading, error, starting, cancelling, start, cancel, refresh };
}
