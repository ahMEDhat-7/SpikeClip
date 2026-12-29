"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useProjectApi } from "@/application/providers/api-provider";
import type { Project, ProjectSource, ProjectWithDetails } from "@/domain/ports/project-api.port";

interface UseProjectsReturn {
  projects: Project[]; loading: boolean; error: string | null;
  create: (data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }) => Promise<Project>;
  remove: (projectId: string) => Promise<void>; refresh: () => Promise<void>;
}
export function useProjects(): UseProjectsReturn {
  const projectApi = useProjectApi();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSequenceRef = useRef(0);
  const requestControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(false);
  const loadProjects = useCallback(async () => {
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    const requestId = ++requestSequenceRef.current;
    try {
      const list = await projectApi.list(controller.signal);
      if (mountedRef.current && requestId === requestSequenceRef.current) { setProjects(list); setError(null); }
    } catch (err) {
      if (mountedRef.current && requestId === requestSequenceRef.current && !controller.signal.aborted) setError(err instanceof Error ? err.message : "Failed to load projects");
    } finally {
      if (mountedRef.current && requestId === requestSequenceRef.current) setLoading(false);
      if (requestControllerRef.current === controller) requestControllerRef.current = null;
    }
  }, [projectApi]);
  useEffect(() => {
    mountedRef.current = true;
    void loadProjects();
    return () => { mountedRef.current = false; requestSequenceRef.current += 1; requestControllerRef.current?.abort(); requestControllerRef.current = null; };
  }, [loadProjects]);
  const create = useCallback(async (data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }) => {
    const project = await projectApi.create(data); await loadProjects(); return project;
  }, [projectApi, loadProjects]);
  const remove = useCallback(async (projectId: string) => { await projectApi.remove(projectId); await loadProjects(); }, [projectApi, loadProjects]);
  const refresh = useCallback(async () => { setLoading(true); await loadProjects(); }, [loadProjects]);
  return { projects, loading, error, create, remove, refresh };
}

interface UseProjectDetailsReturn {
  data: ProjectWithDetails | null; loading: boolean; error: string | null;
  addSource: (videoId: string) => Promise<ProjectSource>;
  addSourceByUrl: (url: string) => Promise<ProjectSource>;
  confirmSourceRights: (sourceId: string) => Promise<void>;
  uploadSourceMedia: (sourceId: string, file: File, onProgress?: (progress: number) => void, signal?: AbortSignal) => Promise<void>;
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
  const [queuedSceneSources, setQueuedSceneSources] = useState<Map<string, { updatedAt: string; sceneCount: number; requestedAt: number }>>(() => new Map());
  const [queuedClipIds, setQueuedClipIds] = useState<Map<string, number>>(() => new Map());
  const requestSequence = useRef(0);
  const requestController = useRef<AbortController | null>(null);
  const loadDetails = useCallback(async () => {
    if (!projectId) return;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const requestId = ++requestSequence.current;
    try {
      const details = await projectApi.getDetails(projectId, controller.signal);
      if (requestId !== requestSequence.current) return;
      setData(details); setError(null);
    } catch (err) {
      if (requestId === requestSequence.current && !controller.signal.aborted) setError(err instanceof Error ? err.message : "Failed to load project");
    } finally {
      if (requestController.current === controller) requestController.current = null;
    }
  }, [projectApi, projectId]);
  useEffect(() => {
    let active = true;
    requestSequence.current += 1;
    requestController.current?.abort();
    setData(null); setQueuedSceneSources(new Map()); setQueuedClipIds(new Map()); setLoading(true); setError(null);
    if (!projectId) { setLoading(false); return; }
    void loadDetails().finally(() => { if (active) setLoading(false); });
    return () => { active = false; requestSequence.current += 1; requestController.current?.abort(); requestController.current = null; };
  }, [loadDetails, projectId]);
  useEffect(() => {
    const hasActiveWork = queuedSceneSources.size > 0 || queuedClipIds.size > 0 ||
      data?.sources.some(source => source.sourceStatus === "analyzing" || source.mediaStatus === "pending") === true ||
      data?.clips.some(clip => clip.status === "pending" || clip.status === "processing") === true;
    if (!hasActiveWork) return;
    let timer: ReturnType<typeof setTimeout> | null = null; let disposed = false;
    const clearTimer = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
    const schedule = () => {
      clearTimer(); if (disposed || document.visibilityState !== "visible") return;
      timer = setTimeout(async () => { await loadDetails(); if (!disposed) schedule(); }, 2000);
    };
    const handleVisibilityChange = () => { if (document.visibilityState === "visible") { void loadDetails(); schedule(); } else clearTimer(); };
    schedule(); document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => { disposed = true; clearTimer(); document.removeEventListener("visibilitychange", handleVisibilityChange); };
  }, [data, loadDetails, queuedSceneSources, queuedClipIds]);
  useEffect(() => {
    if (data === null || queuedSceneSources.size === 0) return;
    setQueuedSceneSources(current => {
      let changed = false; const next = new Map(current);
      for (const [sourceId, baseline] of current) {
        const source = data.sources.find(item => item.id === sourceId); if (!source) continue;
        const sceneCount = data.scenes.filter(scene => scene.sourceId === sourceId).length;
        const backendChanged = source.updatedAt !== baseline.updatedAt || source.sourceStatus === "analyzing" || sceneCount > baseline.sceneCount;
        const terminal = source.sourceStatus === "error" || (backendChanged && source.sourceStatus !== "analyzing") || Date.now() - baseline.requestedAt >= 10 * 60 * 1000;
        if (terminal) { next.delete(sourceId); changed = true; }
      }
      return changed ? next : current;
    });
  }, [data, queuedSceneSources]);
  useEffect(() => {
    if (data === null || queuedClipIds.size === 0) return;
    setQueuedClipIds(current => {
      let changed = false; const next = new Map(current);
      for (const [clipId, requestedAt] of current) {
        const clip = data.clips.find(item => item.id === clipId);
        if (clip?.status === "completed" || clip?.status === "failed" || Date.now() - requestedAt >= 10 * 60 * 1000) { next.delete(clipId); changed = true; }
      }
      return changed ? next : current;
    });
  }, [data, queuedClipIds]);
  const addSource = useCallback(async (videoId: string) => { const source = await projectApi.addSource(projectId, videoId); await loadDetails(); return source; }, [projectApi, projectId, loadDetails]);
  const addSourceByUrl = useCallback(async (url: string) => { const source = await projectApi.addSourceByUrl(projectId, url); await loadDetails(); return source; }, [projectApi, projectId, loadDetails]);
  const confirmSourceRights = useCallback(async (sourceId: string) => { await projectApi.confirmSourceRights(projectId, sourceId); await loadDetails(); }, [projectApi, projectId, loadDetails]);
  const uploadSourceMedia = useCallback(async (sourceId: string, file: File, onProgress?: (progress: number) => void, signal?: AbortSignal) => { await projectApi.uploadSourceMedia(projectId, sourceId, file, onProgress, signal); await loadDetails(); }, [projectApi, projectId, loadDetails]);
  const removeSource = useCallback(async (sourceId: string) => { await projectApi.removeSource(projectId, sourceId); await loadDetails(); }, [projectApi, projectId, loadDetails]);
  const generateScenes = useCallback(async (sourceId: string) => {
    const result = await projectApi.generateScenes(projectId, sourceId);
    if (result.status === "pending") {
      const source = data?.sources.find(item => item.id === sourceId); const sceneCount = data?.scenes.filter(scene => scene.sourceId === sourceId).length ?? 0;
      setQueuedSceneSources(current => { const next = new Map(current); next.set(sourceId, { updatedAt: source?.updatedAt ?? "", sceneCount, requestedAt: Date.now() }); return next; });
    }
    await loadDetails(); return result;
  }, [projectApi, projectId, loadDetails, data]);
  const updateScene = useCallback(async (sceneId: string, updateData: { startTime?: number; endTime?: number; status?: string }) => { await projectApi.updateScene(projectId, sceneId, updateData); await loadDetails(); }, [projectApi, projectId, loadDetails]);
  const refresh = useCallback(async () => { setLoading(true); try { await loadDetails(); } finally { setLoading(false); } }, [loadDetails]);
  const exportClips = useCallback(async (sceneIds: string[], config?: { platform?: string; quality?: string; format?: string }) => {
    const result = await projectApi.exportClips(projectId, sceneIds, config);
    if (result.clipIds.length > 0) setQueuedClipIds(current => { const next = new Map(current); for (const clipId of result.clipIds) next.set(clipId, Date.now()); return next; });
    return result;
  }, [projectApi, projectId]);
  return { data, loading, error, addSource, addSourceByUrl, confirmSourceRights, uploadSourceMedia, removeSource, generateScenes, updateScene, exportClips, refresh };
}
