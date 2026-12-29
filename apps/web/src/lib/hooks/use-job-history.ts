"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useJobApi } from "@/application/providers/api-provider";
import { Job } from "@/domain/entities/job";
import { toastError } from "@/lib/toast";

export function useJobHistory(userId?: string) {
  const jobApi = useJobApi();
  const [jobHistory, setJobHistory] = useState<Job[]>([]);
  const requestSequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async () => {
    if (!userId) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setJobHistory([]);
      return;
    }

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestSequenceRef.current;
    try {
      const jobs = await jobApi.getJobs(controller.signal);
      if (requestId === requestSequenceRef.current && !controller.signal.aborted) {
        setJobHistory(jobs);
      }
    } catch {
      if (requestId === requestSequenceRef.current && !controller.signal.aborted) {
        toastError("Failed to load job history.");
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, [userId, jobApi]);

  useEffect(() => {
    if (userId) {
      void loadHistory();
    } else {
      setJobHistory([]);
    }
    return () => {
      requestSequenceRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [userId, loadHistory]);

  return { jobHistory, loadHistory };
}
