/**
 * B7 — typed client for the v1 edit-document surface (`/api/v1/clips/...`).
 *
 * Same conventions as the other API clients: cookie credentials, problem+json
 * errors surfaced as `Error` with the server's `detail`. Commands are typed
 * (`EditCommand`), never free-form objects — the server is the only authority
 * on document validity (PROP-06), but the client never sends a full document.
 */
import type { EditCommand, EditDocumentV1 } from "@spikeclip/shared";
import { redirectToLoginOnUnauthorized } from "@/lib/callback-url";

export interface EditRevisionResponse {
  readonly id: string;
  readonly revision: number;
  readonly hash: string;
  readonly document: EditDocumentV1;
}

export interface SeedCaptionsResponse {
  readonly revision: number;
  readonly added: number;
  readonly skipped: number;
  readonly total: number;
  readonly language: string;
  readonly document: EditDocumentV1;
}

export interface EditRevisionSummary {
  readonly id: string;
  readonly revision: number;
  readonly hash: string;
  readonly createdBy: string | null;
  readonly createdAt: string;
}

export type SeedCaptionsMode = "append" | "replace";

interface ProblemBody {
  readonly detail?: string;
  readonly message?: string;
  readonly code?: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ProblemBody | null;
    // S-C (C3): expired session → back to login with this location as callback.
    if (res.status === 401 && typeof window !== "undefined") {
      redirectToLoginOnUnauthorized(window.location.pathname);
    }
    const detail = body?.detail ?? body?.message ?? `HTTP ${res.status}`;
    const error = new Error(detail) as Error & { code?: string };
    if (body?.code !== undefined) error.code = body.code;
    throw error;
  }
  return (await res.json()) as T;
}

export class EditApiClient {
  /** Read a stored revision (0 synthesizes the bootstrap document). */
  async getRevision(clipId: string, revision: number): Promise<EditRevisionResponse> {
    return request<EditRevisionResponse>(
      `/api/v1/clips/${encodeURIComponent(clipId)}/edits/${revision}`,
    );
  }

  /** List stored revision summaries, newest first. */
  async listRevisions(clipId: string): Promise<readonly EditRevisionSummary[]> {
    return request<readonly EditRevisionSummary[]>(
      `/api/v1/clips/${encodeURIComponent(clipId)}/edits`,
    );
  }

  /**
   * Load the newest revision, falling back to the synthesized bootstrap
   * document (revision 0) when nothing has been persisted yet.
   */
  async getHeadRevision(clipId: string): Promise<EditRevisionResponse> {
    const summaries = await this.listRevisions(clipId);
    const newest = summaries.reduce<EditRevisionSummary | null>(
      (max, row) => (max === null || row.revision > max.revision ? row : max),
      null,
    );
    return this.getRevision(clipId, newest?.revision ?? 0);
  }

  /**
   * Apply a typed command batch and persist the next revision.
   * `baseRevision` is the revision the batch builds on (optimistic concurrency).
   */
  async createRevision(
    clipId: string,
    baseRevision: number,
    commands: readonly EditCommand[],
    idempotencyKey?: string,
  ): Promise<EditRevisionResponse> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (idempotencyKey !== undefined) headers["Idempotency-Key"] = idempotencyKey;
    return request<EditRevisionResponse>(`/api/v1/clips/${encodeURIComponent(clipId)}/edits`, {
      method: "POST",
      headers,
      body: JSON.stringify({ baseRevision, commands }),
    });
  }

  /** Generate cues from the source transcript and seed them into the document. */
  async seedCaptions(
    clipId: string,
    mode: SeedCaptionsMode = "append",
  ): Promise<SeedCaptionsResponse> {
    return request<SeedCaptionsResponse>(
      `/api/v1/clips/${encodeURIComponent(clipId)}/captions/seed`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      },
    );
  }

  /** Create a render job for a revision (returns the job DTO). */
  async createRender(
    clipId: string,
    revision: number,
    profileId?: string,
  ): Promise<{ readonly id: string; readonly status: string }> {
    return request<{ id: string; status: string }>(
      `/api/v1/clips/${encodeURIComponent(clipId)}/renders`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, ...(profileId !== undefined ? { profileId } : {}) }),
      },
    );
  }

  /** Read one render job (S-C C8 — progress polling fallback). */
  async getRender(
    clipId: string,
    renderId: string,
  ): Promise<{
    readonly id: string;
    readonly status: string;
    readonly progress: number | null;
    readonly qaOutcome: string | null;
    readonly errorCode: string | null;
    readonly errorMessage: string | null;
  }> {
    return request(
      `/api/v1/clips/${encodeURIComponent(clipId)}/renders/${encodeURIComponent(renderId)}`,
    );
  }

  /** Prepare a signed preview URL for the clip's scene range. */
  async preparePreview(
    projectId: string,
    sourceId: string,
    startTime: number,
    endTime: number,
  ): Promise<string> {
    const result = await request<{ url: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/clips/editor-source`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId, startTime, endTime }),
      },
    );
    return result.url;
  }
}

export const editApi = new EditApiClient();
