/**
 * B4 — packaging eligibility rule (FR-017: "include only validated clips").
 *
 * Pure and shared so the rule that decides what enters a package is the same
 * code the API reports on and the worker executes — a package can never
 * contain a clip the API would have called ineligible.
 */
import { PACKAGABLE_QA_OUTCOMES, type PackagableQaOutcome } from "./manifest";

/** Render statuses whose output may be packaged. */
const PACKAGABLE_RENDER_STATUSES = ["completed", "completed_with_warnings"] as const;

/** One `RenderJob` considered for packaging. */
export interface RenderCandidate {
  readonly renderId: string;
  readonly clipId: string;
  readonly status: string;
  readonly qaOutcome: string | null;
  /** QA checks reported as `pass` at render time; `null` when unavailable. */
  readonly qaChecksPassed: number | null;
  readonly hasArtifact: boolean;
  readonly storageKey: string | null;
  /** Clip duration in milliseconds when known. */
  readonly durationMs: number | null;
}

export interface PackagableRender extends RenderCandidate {
  readonly qaOutcome: PackagableQaOutcome;
  readonly storageKey: string;
}

export interface ExcludedRender {
  readonly renderId: string;
  readonly reason: string;
}

export interface PackagingPartition {
  readonly packagable: readonly PackagableRender[];
  readonly excluded: readonly ExcludedRender[];
}

function isPackagableStatus(status: string): boolean {
  return (PACKAGABLE_RENDER_STATUSES as readonly string[]).includes(status);
}

function isPackagableQa(qaOutcome: string | null): qaOutcome is PackagableQaOutcome {
  return qaOutcome !== null && (PACKAGABLE_QA_OUTCOMES as readonly string[]).includes(qaOutcome);
}

/**
 * Split candidates into what may enter the archive and what must be recorded
 * as excluded (with a human-readable reason — never silently dropped).
 *
 * Order is preserved so archive contents are deterministic.
 */
export function partitionRenderCandidates(
  candidates: readonly RenderCandidate[],
): PackagingPartition {
  const packagable: PackagableRender[] = [];
  const excluded: ExcludedRender[] = [];

  for (const candidate of candidates) {
    if (!isPackagableStatus(candidate.status)) {
      excluded.push({ renderId: candidate.renderId, reason: `render status is "${candidate.status}"` });
      continue;
    }
    if (!candidate.hasArtifact || candidate.storageKey === null) {
      excluded.push({ renderId: candidate.renderId, reason: "render has no stored artifact" });
      continue;
    }
    if (!isPackagableQa(candidate.qaOutcome)) {
      excluded.push({
        renderId: candidate.renderId,
        reason:
          candidate.qaOutcome === null
            ? "no QA result for this render"
            : `QA outcome "${candidate.qaOutcome}"`,
      });
      continue;
    }
    packagable.push({ ...candidate, storageKey: candidate.storageKey, qaOutcome: candidate.qaOutcome });
  }

  return { packagable, excluded };
}
