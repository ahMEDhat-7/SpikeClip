"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useJobApi } from "@/application/providers/api-provider";
import { Job, JOB_STATUS } from "../../domain/entities/job";
import { ANALYSIS_POLL_INTERVAL_MS, ANALYSIS_MAX_POLL_ATTEMPTS } from "@/lib/constants";

export function useAnalyzeVideo(onComplete?: () => void) {
  const jobApi = useJobApi();
  const [job, setJob] = useState<Job | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const sequenceRef = useRef(0);
  const operationSequenceRef = useRef(0);
  const mountedRef = useRef(true);
  const startingRef = useRef(false);

  const stopPolling = useCallback(() => {
    sequenceRef.current += 1;
    if (pollingRef.current !== null) {
      clearTimeout(pollingRef.current);
      pollingRef.current = null;
    }
    attemptRef.current = 0;
  }, []);

  const pollJobStatus = useCallback((jobId: string) => {
    stopPolling();
    const sequence = sequenceRef.current;
    attemptRef.current = 0;

    const scheduleNext = () => {
      if (mountedRef.current && sequence === sequenceRef.current) {
        pollingRef.current = setTimeout(() => void poll(), ANALYSIS_POLL_INTERVAL_MS);
      }
    };

    const poll = async () => {
      if (!mountedRef.current || sequence !== sequenceRef.current) return;
      attemptRef.current += 1;
      if (attemptRef.current >= ANALYSIS_MAX_POLL_ATTEMPTS) {
        if (sequence === sequenceRef.current) {
          pollingRef.current = null;
          setError("Analysis is taking longer than expected. Refresh the project to check its latest status.");
          setIsLoading(false);
        }
        return;
      }

      try {
        const updated = await jobApi.getJob(jobId);
        if (!mountedRef.current || sequence !== sequenceRef.current) return;
        setJob(updated);
        setError(null);

        if (updated.status === JOB_STATUS.COMPLETED || updated.status === JOB_STATUS.FAILED) {
          pollingRef.current = null;
          setIsLoading(false);
          if (updated.status === JOB_STATUS.COMPLETED) onComplete?.();
          else setError(updated.errorMessage || "Analysis failed.");
          return;
        }
      } catch (err) {
        if (!mountedRef.current || sequence !== sequenceRef.current) return;
        setError(err instanceof Error ? err.message : "Could not refresh analysis status.");
        // Keep the recovery loop alive after transient network/provider errors.
      }
      scheduleNext();
    };

    scheduleNext();
  }, [jobApi, onComplete, stopPolling]);

  const analyze = useCallback(async (url: string) => {
    if (startingRef.current) return;
    startingRef.current = true;
    const operationId = ++operationSequenceRef.current;
    setIsLoading(true);
    setError(null);
    stopPolling();

    try {
      const newJob = await jobApi.createJob(url);
      if (!mountedRef.current || operationId !== operationSequenceRef.current) return;
      setJob(newJob);

      if (newJob.status === JOB_STATUS.COMPLETED) {
        setIsLoading(false);
        onComplete?.();
      } else if (newJob.status === JOB_STATUS.PROCESSING || newJob.status === JOB_STATUS.PENDING) {
        pollJobStatus(newJob.id);
      } else {
        setIsLoading(false);
        if (newJob.status === JOB_STATUS.FAILED) setError(newJob.errorMessage || "Analysis failed.");
      }
    } catch (err) {
      if (!mountedRef.current || operationId !== operationSequenceRef.current) return;
      setError(err instanceof Error ? err.message : "Something went wrong");
      setIsLoading(false);
    } finally {
      if (operationId === operationSequenceRef.current) startingRef.current = false;
    }
  }, [jobApi, onComplete, pollJobStatus, stopPolling]);

  const reset = useCallback(() => {
    operationSequenceRef.current += 1;
    startingRef.current = false;
    stopPolling();
    setJob(null);
    setError(null);
    setIsLoading(false);
  }, [stopPolling]);

  const loadJob = useCallback(async (id: string) => {
    const operationId = ++operationSequenceRef.current;
    startingRef.current = false;
    stopPolling();
    setIsLoading(true);
    setError(null);
    try {
      const loaded = await jobApi.getJob(id);
      if (!mountedRef.current || operationId !== operationSequenceRef.current) return;
      setJob(loaded);
      if (loaded.status === JOB_STATUS.PROCESSING || loaded.status === JOB_STATUS.PENDING) {
        pollJobStatus(loaded.id);
      } else {
        setIsLoading(false);
      }
    } catch (err) {
      if (!mountedRef.current || operationId !== operationSequenceRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load job");
      setIsLoading(false);
    }
  }, [jobApi, pollJobStatus, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationSequenceRef.current += 1;
      startingRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  return { job, isLoading, error, analyze, loadJob, reset };
}
