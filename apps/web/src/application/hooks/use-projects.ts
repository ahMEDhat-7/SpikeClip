"use client";

import { useState, useEffect, useCallback } from "react";
import { useProjectApi } from "@/application/providers/api-provider";
import type { Project, ProjectSource, ProjectWithDetails } from "@/domain/ports/project-api.port";

interface UseProjectsReturn {
  projects: Project[];
  loading: boolean;
  error: string | null;
  create: (data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }) => Promise<Project>;
  remove: (projectId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useProjects(): UseProjectsReturn {
  const projectApi = useProjectApi();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    try {
      const list = await projectApi.list();
      setProjects(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load projects");
    }
  }, [projectApi]);

  useEffect(() => {
    loadProjects().finally(() => setLoading(false));
  }, [loadProjects]);

  const create = useCallback(async (data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }) => {
    const project = await projectApi.create(data);
    await loadProjects();
    return project;
  }, [projectApi, loadProjects]);

  const remove = useCallback(async (projectId: string) => {
    await projectApi.remove(projectId);
    await loadProjects();
  }, [projectApi, loadProjects]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadProjects();
    } finally {
      setLoading(false);
    }
  }, [loadProjects]);

  return { projects, loading, error, create, remove, refresh };
}

interface UseProjectDetailsReturn {
  data: ProjectWithDetails | null;
  loading: boolean;
  error: string | null;
  addSource: (videoId: string) => Promise<ProjectSource>;
  addSourceByUrl: (url: string) => Promise<ProjectSource>;
  confirmSourceRights: (sourceId: string) => Promise<void>;
  uploadSourceMedia: (sourceId: string, file: File) => Promise<void>;
  removeSource: (sourceId: string) => Promise<void>;
  generateScenes: (sourceId: string) => Promise<{ status: string; message?: string; sceneCount?: number }>;
  updateScene: (sceneId: string, data: { startTime?: number; endTime?: number; status?: string }) => Promise<void>;
  exportClips: (sceneIds: string[], config?: { platform?: string; quality?: string; format?: string }) => Promise<{ clipIds: string[]; count: number }>;
  refresh: () => Promise<void>;
}

export function useProjectDetails(projectId: string): UseProjectDetailsReturn {
  const projectApi = useProjectApi();
  const [data, setData] = useState<ProjectWithDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    if (!projectId) return;
    try {
      const details = await projectApi.getDetails(projectId);
      setData(details);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project");
    }
  }, [projectApi, projectId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    if (!projectId) {
      setLoading(false);
      return;
    }
    loadDetails().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [loadDetails, projectId]);

  // Keep the workspace aligned with worker state while work is active. Polling
  // is per mounted project view, pauses in background tabs, and stops as soon
  // as all source/media/clip work has reached a non-active state.
  useEffect(() => {
    const hasActiveWork =
      data?.sources.some((source) =>
        source.sourceStatus === "analyzing" || source.mediaStatus === "pending",
      ) === true ||
      data?.clips.some((clip) => clip.status === "pending" || clip.status === "processing") === true;
    if (!hasActiveWork) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = () => {
      clearTimer();
      if (disposed || document.visibilityState !== "visible") return;
      timer = setTimeout(async () => {
        await loadDetails();
        if (!disposed) schedule();
      }, 2000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadDetails();
        schedule();
      } else {
        clearTimer();
      }
    };

    schedule();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      disposed = true;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [data, loadDetails]);

  const addSource = useCallback(async (videoId: string) => {
    const source = await projectApi.addSource(projectId, videoId);
    await loadDetails();
    return source;
  }, [projectApi, projectId, loadDetails]);

  const addSourceByUrl = useCallback(async (url: string) => {
    const source = await projectApi.addSourceByUrl(projectId, url);
    await loadDetails();
    return source;
  }, [projectApi, projectId, loadDetails]);

  const confirmSourceRights = useCallback(async (sourceId: string) => {
    await projectApi.confirmSourceRights(projectId, sourceId);
    await loadDetails();
  }, [projectApi, projectId, loadDetails]);

  const uploadSourceMedia = useCallback(async (sourceId: string, file: File) => {
    await projectApi.uploadSourceMedia(projectId, sourceId, file);
    await loadDetails();
  }, [projectApi, projectId, loadDetails]);

  const removeSource = useCallback(async (sourceId: string) => {
    await projectApi.removeSource(projectId, sourceId);
    await loadDetails();
  }, [projectApi, projectId, loadDetails]);

  const generateScenes = useCallback(async (sourceId: string) => {
    const result = await projectApi.generateScenes(projectId, sourceId);
    await loadDetails();
    return result;
  }, [projectApi, projectId, loadDetails]);

  const updateScene = useCallback(async (sceneId: string, updateData: { startTime?: number; endTime?: number; status?: string }) => {
    await projectApi.updateScene(projectId, sceneId, updateData);
    await loadDetails();
  }, [projectApi, projectId, loadDetails]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadDetails();
    } finally {
      setLoading(false);
    }
  }, [loadDetails]);

  const exportClips = useCallback(async (sceneIds: string[], config?: { platform?: string; quality?: string; format?: string }) => {
    return projectApi.exportClips(projectId, sceneIds, config);
  }, [projectApi, projectId]);

  return { data, loading, error, addSource, addSourceByUrl, confirmSourceRights, uploadSourceMedia, removeSource, generateScenes, updateScene, exportClips, refresh };
}
