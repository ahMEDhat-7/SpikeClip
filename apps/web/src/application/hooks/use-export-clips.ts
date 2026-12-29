"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useJobApi } from "@/application/providers/api-provider";
import { ClipResponse, StudioExportConfig } from "../../domain/ports/job-api.port";
import { CLIP_STATUS } from "../../domain/entities/job";

interface ProgressEvent {
  jobId: string;
  clipId?: string;
  progress: number;
  step: string;
}

export function useExportClips(jobId: string | null) {
  const jobApi = useJobApi();
  const [clips, setClips] = useState<ClipResponse[]>([]);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const pollControllerRef = useRef<AbortController | null>(null);
  const loadControllerRef = useRef<AbortController | null>(null);
  const pollingRef = useRef<NodeJS.Timeout | null>(null);
  const pollCountRef = useRef(0);
  const exportingRef = useRef(false);
  const lifecycleRef = useRef(0);

  const cleanup = useCallback(() => {
    pollControllerRef.current?.abort();
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    pollControllerRef.current = null;
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    pollCountRef.current = 0;
  }, []);

  const startSSE = useCallback(
    (jid: string, lifecycle: number) => {
      cleanup();
      const pollController = new AbortController();
      pollControllerRef.current = pollController;
      let polling = false;
      let refreshingClips = false;

      const es = new EventSource(`/api/clips/job/${jid}/progress`, {
        withCredentials: true,
      });
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        if (lifecycle !== lifecycleRef.current) return;
        try {
          const data: unknown = JSON.parse(event.data);
          if (
            typeof data !== "object" || data === null ||
            !("jobId" in data) || data.jobId !== jid ||
            !("progress" in data) || typeof data.progress !== "number" ||
            !Number.isFinite(data.progress) || data.progress < 0 || data.progress > 100 ||
            !("step" in data) || typeof data.step !== "string" ||
            ("clipId" in data && data.clipId !== undefined && typeof data.clipId !== "string")
          ) return;
          const progressEvent = data as ProgressEvent;

          // Refresh clip list when a clip completes or fails
          if ((progressEvent.step === "completed" || progressEvent.step === "failed") && !refreshingClips) {
            refreshingClips = true;
            void jobApi.getClips(jid, pollController.signal).then((currentClips) => {
              if (lifecycle !== lifecycleRef.current) return;
              setClips(currentClips);
              const allDone = currentClips.every(
                (c) => c.status === CLIP_STATUS.COMPLETED || c.status === CLIP_STATUS.FAILED
              );
              if (allDone && currentClips.length > 0) {
                setIsExporting(false);
                es.close();
                if (eventSourceRef.current === es) eventSourceRef.current = null;
              }
            }).catch(() => {
              // The next event or polling fallback can refresh the list.
            }).finally(() => {
              refreshingClips = false;
            });
          }

          // Update individual clip progress if clipId is present
          if (progressEvent.clipId && lifecycle === lifecycleRef.current) {
            setClips((prev) =>
              prev.map((c) =>
                c.id === progressEvent.clipId
                  ? { ...c, progress: progressEvent.progress } as ClipResponse
                  : c
              )
            );
          }
        } catch {
          // Ignore malformed messages
        }
      };

      es.onerror = () => {
        if (lifecycle !== lifecycleRef.current) return;
        // SSE connection lost — fall back to polling
        es.close();
        eventSourceRef.current = null;

        // Fallback: poll every 2s
        pollCountRef.current = 0;
        pollingRef.current = setInterval(async () => {
          if (polling) return;
          polling = true;
          pollCountRef.current++;
          if (pollCountRef.current >= 120) {
            cleanup();
            setIsExporting(false);
            setError("Export timed out. Please refresh and try again.");
            return;
          }
          try {
            const currentClips = await jobApi.getClips(jid, pollController.signal);
            if (lifecycle !== lifecycleRef.current) return;
            setClips(currentClips);
            const allDone = currentClips.every(
              (c) => c.status === CLIP_STATUS.COMPLETED || c.status === CLIP_STATUS.FAILED
            );
            if (allDone && currentClips.length > 0) {
              cleanup();
              setIsExporting(false);
            }
          } catch {
            // polling error — ignore, will retry
          } finally {
            polling = false;
          }
        }, 2000);
      };
    },
    [cleanup, jobApi]
  );

  const exportClips = useCallback(
    async (
      scenes: Array<{ start_time: number; end_time: number; peak_intensity?: number }>,
      studioConfig?: StudioExportConfig
    ) => {
      if (!jobId || exportingRef.current || isExporting) return;
      const lifecycle = lifecycleRef.current;
      exportingRef.current = true;
      setIsExporting(true);
      setError(null);

      try {
        const result = await jobApi.exportClips(jobId, scenes, studioConfig);
        if (lifecycle !== lifecycleRef.current) return;
        setClips(
          result.clipJobIds.map((id, i) => ({
            id,
            jobId: result.jobId,
            sceneIndex: i,
            startTime: scenes[i]?.start_time ?? 0,
            endTime: scenes[i]?.end_time ?? 0,
            status: CLIP_STATUS.PENDING,
            createdAt: new Date().toISOString(),
          }))
        );
        startSSE(jobId, lifecycle);
      } catch (err) {
        if (lifecycle !== lifecycleRef.current) return;
        const message = err instanceof Error ? err.message : "Export failed";
        setError(message);
        setIsExporting(false);
      } finally {
        if (lifecycle === lifecycleRef.current) exportingRef.current = false;
      }
    },
    [jobId, startSSE, isExporting]
  );

  const loadClips = useCallback(async () => {
    if (!jobId) return;
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const lifecycle = lifecycleRef.current;
    try {
      const currentClips = await jobApi.getClips(jobId, controller.signal);
      if (lifecycle !== lifecycleRef.current) return;
      setClips(currentClips);
      if (currentClips.some((c) => c.status === CLIP_STATUS.PENDING || c.status === CLIP_STATUS.PROCESSING)) {
        setIsExporting(true);
        startSSE(jobId, lifecycle);
      }
    } catch {
      if (lifecycle === lifecycleRef.current && !controller.signal.aborted) setError("Failed to load existing clips.");
    } finally {
      if (loadControllerRef.current === controller) loadControllerRef.current = null;
    }
  }, [jobId, startSSE, jobApi]);

  useEffect(() => {
    lifecycleRef.current += 1;
    setClips([]);
    setIsExporting(false);
    setError(null);
    exportingRef.current = false;
    cleanup();
    return () => {
      lifecycleRef.current += 1;
      exportingRef.current = false;
      cleanup();
    };
  }, [cleanup, jobId]);

  return {
    clips,
    isExporting,
    error,
    exportClips,
    loadClips,
  };
}
