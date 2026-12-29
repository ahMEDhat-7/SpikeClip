import type {
  ProjectApiPort, Project, ProjectSource, ProjectScene, GeneratedClip, ProjectWithDetails,
  PipelineRunView, StartPipelineRunBody, ExportPackageView,
} from "../../domain/ports/project-api.port";
import { throwApiError } from "@/lib/api-error";

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...options });
  if (!res.ok) await throwApiError(res, "The request could not be completed.", { redirectOnUnauthorized: true });
  return res.json() as Promise<T>;
}

export class ProjectApiClient implements ProjectApiPort {
  async list(signal?: AbortSignal): Promise<Project[]> { return fetchJson("/api/projects", { signal }); }
  async get(projectId: string, signal?: AbortSignal): Promise<Project> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}`, { signal }); }
  async create(data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }): Promise<Project> {
    return fetchJson("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  }
  async update(projectId: string, data: { name?: string; description?: string; settings?: Record<string, unknown> }): Promise<Project> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  }
  async remove(projectId: string): Promise<void> { await fetchJson(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" }); }
  async getDetails(projectId: string, signal?: AbortSignal): Promise<ProjectWithDetails> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/details`, { signal });
  }
  async listSources(projectId: string, signal?: AbortSignal): Promise<ProjectSource[]> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/sources`, { signal }); }
  async addSource(projectId: string, videoId: string): Promise<ProjectSource> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(videoId)}`, { method: "POST" }); }
  async addSourceByUrl(projectId: string, url: string): Promise<ProjectSource> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/sources/by-url`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
  }
  async removeSource(projectId: string, sourceId: string): Promise<void> { await fetchJson(`/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`, { method: "DELETE" }); }
  async confirmSourceRights(projectId: string, sourceId: string): Promise<ProjectSource> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}/confirm-rights`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true }) });
  }
  async uploadSourceMedia(projectId: string, sourceId: string, file: File, onProgress?: (progress: number) => void, signal?: AbortSignal): Promise<ProjectSource> {
    const form = new FormData(); form.append("file", file);
    return new Promise<ProjectSource>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", `/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}/media`);
      request.withCredentials = true;
      const abortRequest = () => request.abort();
      const cleanup = () => signal?.removeEventListener("abort", abortRequest);
      if (signal?.aborted) { reject(new DOMException("Upload was cancelled.", "AbortError")); return; }
      signal?.addEventListener("abort", abortRequest, { once: true });
      request.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(100, Math.round(event.loaded / event.total * 100)));
      });
      request.addEventListener("load", () => {
        cleanup();
        const response = new Response(request.responseText, { status: request.status, statusText: request.statusText, headers: { "Content-Type": request.getResponseHeader("Content-Type") ?? "application/json" } });
        if (request.status < 200 || request.status >= 300) { void throwApiError(response, "The original media upload failed.", { redirectOnUnauthorized: true }).catch(reject); return; }
        try { resolve(JSON.parse(request.responseText) as ProjectSource); onProgress?.(100); }
        catch { reject(new Error("The server returned an invalid upload response.")); }
      });
      request.addEventListener("error", () => { cleanup(); reject(new Error("Upload connection failed. Check your network and try again.")); });
      request.addEventListener("abort", () => { cleanup(); reject(new DOMException("Upload was cancelled.", "AbortError")); });
      request.send(form);
    });
  }
  async listScenes(projectId: string, signal?: AbortSignal): Promise<ProjectScene[]> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/scenes`, { signal }); }
  async generateScenes(projectId: string, sourceId: string): Promise<{ status: string; bullJobId?: string; sourceId?: string; message?: string }> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/scenes/generate/${encodeURIComponent(sourceId)}`, { method: "POST" });
  }
  async updateScene(projectId: string, sceneId: string, data: { startTime?: number; endTime?: number; status?: string }): Promise<ProjectScene> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  }
  async removeScene(projectId: string, sceneId: string): Promise<void> { await fetchJson(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, { method: "DELETE" }); }
  async listClips(projectId: string, signal?: AbortSignal): Promise<GeneratedClip[]> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/clips`, { signal }); }
  async getClip(projectId: string, clipId: string, signal?: AbortSignal): Promise<GeneratedClip> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}`, { signal }); }
  async removeClip(projectId: string, clipId: string): Promise<void> { await fetchJson(`/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}`, { method: "DELETE" }); }
  async exportClips(projectId: string, sceneIds: string[], config?: { platform?: string; quality?: string; format?: string }): Promise<{ clipIds: string[]; count: number }> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/clips/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sceneIds, ...config }) });
  }
  async listRuns(projectId: string, signal?: AbortSignal): Promise<PipelineRunView[]> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/pipeline-runs`, { signal }); }
  async startRun(projectId: string, body: StartPipelineRunBody): Promise<PipelineRunView> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/pipeline-runs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  async getRun(projectId: string, runId: string, signal?: AbortSignal): Promise<PipelineRunView> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/pipeline-runs/${encodeURIComponent(runId)}`, { signal }); }
  async cancelRun(projectId: string, runId: string): Promise<PipelineRunView> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/pipeline-runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" }); }
  async listExports(projectId: string, signal?: AbortSignal): Promise<ExportPackageView[]> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/exports`, { signal }); }
  async createExport(projectId: string): Promise<ExportPackageView> { return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/exports`, { method: "POST" }); }
  async downloadExport(projectId: string, exportId: string): Promise<{ url: string }> {
    return fetchJson(`/api/projects/${encodeURIComponent(projectId)}/exports/${encodeURIComponent(exportId)}/download`, { method: "POST" });
  }
}
