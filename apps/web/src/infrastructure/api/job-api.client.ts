import {
  JobApiPort,
  JobResponse,
  ClipResponse,
  StudioExportConfig,
  MusicUploadResponse,
  TranslateResponse,
  PreviewResponse,
  TranslateContext,
} from "../../domain/ports/job-api.port";
import type { StudioAction } from "@spikeclip/shared";
import { getApiBase } from "../../lib/api-base";
import { throwApiError } from "@/lib/api-error";

const API_BASE = getApiBase();

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) await throwApiError(res, "The request could not be completed.", { redirectOnUnauthorized: true });
  return res.json() as Promise<T>;
}

export class JobApiClient implements JobApiPort {
  async createJob(url: string, signal?: AbortSignal): Promise<JobResponse> {
    const res = await fetch(`${API_BASE}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      signal,
      body: JSON.stringify({ url }),
    });

    if (!res.ok) await throwApiError(res, "Failed to create job", { redirectOnUnauthorized: true });

    return parseJson<JobResponse>(res);
  }

  async getJob(id: string, signal?: AbortSignal): Promise<JobResponse> {
    const res = await fetch(`${API_BASE}/jobs/${id}`, {
      credentials: "include",
      signal,
    });

    if (!res.ok) await throwApiError(res, "Failed to get job", { redirectOnUnauthorized: true });

    return parseJson<JobResponse>(res);
  }

  async getJobs(signal?: AbortSignal): Promise<JobResponse[]> {
    const res = await fetch(`${API_BASE}/jobs`, {
      credentials: "include",
      signal,
    });

    if (!res.ok) await throwApiError(res, "Failed to get jobs", { redirectOnUnauthorized: true });

    return parseJson<JobResponse[]>(res);
  }

  async processJob(id: string): Promise<JobResponse> {
    const res = await fetch(`${API_BASE}/jobs/${id}/process`, {
      method: "POST",
      credentials: "include",
    });

    if (!res.ok) await throwApiError(res, "Failed to process job", { redirectOnUnauthorized: true });

    return parseJson<JobResponse>(res);
  }

  async exportClips(
    id: string,
    scenes: Array<{ start_time: number; end_time: number; peak_intensity?: number }>,
    studioConfig?: StudioExportConfig
  ): Promise<{ jobId: string; clipJobIds: string[] }> {
    const res = await fetch(`${API_BASE}/jobs/${id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ scenes, ...studioConfig }),
    });

    if (!res.ok) await throwApiError(res, "Failed to export clips", { redirectOnUnauthorized: true });

    return parseJson<{ jobId: string; clipJobIds: string[] }>(res);
  }

  async getClips(jobId: string, signal?: AbortSignal): Promise<ClipResponse[]> {
    const res = await fetch(`${API_BASE}/clips/job/${jobId}`, {
      credentials: "include",
      signal,
    });

    if (!res.ok) await throwApiError(res, "Failed to get clips", { redirectOnUnauthorized: true });

    return parseJson<ClipResponse[]>(res);
  }

  async uploadMusic(file: File): Promise<MusicUploadResponse> {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch(`${API_BASE}/music/upload`, {
      method: "POST",
      credentials: "include",
      body: formData,
    });

    if (!res.ok) await throwApiError(res, "Failed to upload music", { redirectOnUnauthorized: true });

    return parseJson<MusicUploadResponse>(res);
  }

  async deleteMusic(key: string): Promise<void> {
    const res = await fetch(`${API_BASE}/music/${encodeURIComponent(key)}`, {
      method: "DELETE",
      credentials: "include",
    });

    if (!res.ok) await throwApiError(res, "Failed to delete music", { redirectOnUnauthorized: true });
  }

  async translatePrompt(
    prompt: string,
    sceneStart: number,
    sceneEnd: number,
    platform: string,
    context?: TranslateContext,
    history?: Array<{ role: "user" | "assistant"; content: string }>
  ): Promise<TranslateResponse> {
    const res = await fetch(`${API_BASE}/studio/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ prompt, sceneStart, sceneEnd, platform, ...context, history }),
    });

    if (!res.ok) await throwApiError(res, "Failed to translate prompt", { redirectOnUnauthorized: true });

    return parseJson<TranslateResponse>(res);
  }

  async generatePreview(sceneId: string, actions: StudioAction[], platform: string): Promise<PreviewResponse> {
    const res = await fetch(`${API_BASE}/studio/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ sceneId, actions, platform }),
    });

    if (!res.ok) await throwApiError(res, "Failed to generate preview", { redirectOnUnauthorized: true });

    return parseJson<PreviewResponse>(res);
  }

  async saveActions(jobId: string, studioEdits: Record<number, StudioAction[]>): Promise<void> {
    const res = await fetch(`${API_BASE}/studio/${jobId}/actions`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ studioEdits }),
    });

    if (!res.ok) await throwApiError(res, "Failed to save revisions", { redirectOnUnauthorized: true });
  }

  async getProject(jobId: string, signal?: AbortSignal): Promise<{ project: Record<string, unknown> | null }> {
    const res = await fetch(`${API_BASE}/studio/${jobId}/project`, {
      credentials: "include",
      signal,
    });

    if (!res.ok) await throwApiError(res, "Failed to get project", { redirectOnUnauthorized: true });

    return parseJson<{ project: Record<string, unknown> | null }>(res);
  }

  async saveProject(jobId: string, project: Record<string, unknown> | null): Promise<void> {
    const res = await fetch(`${API_BASE}/studio/${jobId}/project`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ project }),
    });

    if (!res.ok) await throwApiError(res, "Failed to save project", { redirectOnUnauthorized: true });
  }

  async prepareSource(jobId: string, start: number, end: number, force = false): Promise<{ url: string; key: string }> {
    const res = await fetch(`${API_BASE}/studio/${jobId}/source`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ start, end, force }),
    });

    if (!res.ok) await throwApiError(res, "Failed to prepare source", { redirectOnUnauthorized: true });

    return parseJson<{ url: string; key: string }>(res);
  }
}

export const jobApi = new JobApiClient();
