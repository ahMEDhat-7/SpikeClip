/**
 * B6 per-project usage API helpers (FR-019).
 *
 * Mirrors `ProjectUsageReport` from the API. The server is the authority:
 * these types only describe what comes back so the UI can render. Cost is
 * always labelled an estimate — the API returns the cost-table version with
 * it so two reports with different assumptions are never compared silently.
 */

import { getApiBase } from "./api-base";

const API_BASE = getApiBase();

export interface ProviderUsageRow {
  provider: string;
  model: string;
  count: number;
  minutes: number;
  lastAt: string;
}

export interface RendererUsageRow {
  rendererVersion: string;
  count: number;
  durationMs: number;
  outputMinutes: number;
}

export interface StorageUsageRow {
  kind: string;
  /** BigInt-safe decimal string — never parse to Number. */
  bytes: string;
  count: number;
}

export interface CostEstimateView {
  version: string;
  transcriptionMicros: number;
  renderMicros: number;
  totalMicros: number;
}

export interface ProjectUsageReport {
  projectId: string;
  transcription: {
    count: number;
    minutes: number;
    byProvider: ProviderUsageRow[];
  };
  renders: {
    count: number;
    succeeded: number;
    failed: number;
    processingMs: number;
    outputMinutes: number;
    byRenderer: RendererUsageRow[];
  };
  storage: {
    totalBytes: string;
    byKind: StorageUsageRow[];
  };
  exports: {
    count: number;
    completed: number;
    bytes: number;
  };
  estimatedCost: CostEstimateView;
}

export class UsageApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "UsageApiError";
  }
}

export async function getProjectUsage(projectId: string): Promise<ProjectUsageReport> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}/usage`, {
    credentials: "include",
  });
  if (!res.ok) {
    let message = "Could not load usage";
    try {
      const body: unknown = await res.json();
      if (
        body !== null &&
        typeof body === "object" &&
        "message" in body &&
        typeof (body as { message: unknown }).message === "string"
      ) {
        message = (body as { message: string }).message;
      }
    } catch {
      // non-JSON error body — keep the generic message
    }
    throw new UsageApiError(message, res.status);
  }
  return (await res.json()) as ProjectUsageReport;
}
