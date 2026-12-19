import type { TranscriptSegment } from "../content/transcript";
import { DURATION_PROFILE_RANGE, type DurationProfile } from "./constants";

// ─── Stage 07 — clip boundary optimization (docs/PIPELINE-SPECIFICATION.md) ──
//
// Turns a raw candidate [start,end] (from Stage 05/06 discovery) into a clean,
// contextually complete clip boundary:
//   1. snap to sentence/segment boundaries so we never cut mid-word;
//   2. clamp to the configured duration profile (trim the tail first, head
//      second — the tail is the less relevant end of a candidate);
//   3. where the window is shorter than the profile minimum, extend into the
//      surrounding transcript so the idea is not truncated;
//   4. reject (with a human-readable reason) when no coherent content exists
//      to satisfy the profile, so we never ship a contextless clip (PRD
//      principle 2). The raw start/end are preserved by the caller in
//      `analysisJson.optimized` so the optimization is non-destructive.

export interface BoundaryOptimizationInput {
  readonly startTime: number;
  readonly endTime: number;
  /** Transcript segments (latest ContentMap) for the source, sorted by start. */
  readonly segments: readonly TranscriptSegment[];
  readonly durationProfile: DurationProfile;
  readonly options?: {
    /** Snap start/end to segment boundaries. Default true. */
    readonly snapToBoundary?: boolean;
    /** Max seconds a snap may move a boundary. Default 2.5. */
    readonly maxSnapSeconds?: number;
    /** Extend a too-short window into neighbouring transcript. Default true. */
    readonly extendToMinimum?: boolean;
  };
}

export interface BoundaryOptimized {
  readonly ok: true;
  readonly startTime: number;
  readonly endTime: number;
  readonly duration: number;
  /** True when the boundary moved from the raw candidate. */
  readonly changed: boolean;
  readonly reason: string;
}

export interface BoundaryRejected {
  readonly ok: false;
  readonly reason: string;
}

export type BoundaryResult = BoundaryOptimized | BoundaryRejected;

const EPSILON = 0.05; // guard against float drift at second granularity

function segmentContaining(
  segments: readonly TranscriptSegment[],
  t: number,
): TranscriptSegment | undefined {
  for (const s of segments) {
    if (t >= s.start && t < s.end) return s;
  }
  return undefined;
}

function firstSegmentEndingAfter(
  segments: readonly TranscriptSegment[],
  t: number,
): TranscriptSegment | undefined {
  return segments.find((s) => s.end > t);
}

function lastBoundaryBefore(
  segments: readonly TranscriptSegment[],
  t: number,
): number | undefined {
  let best: number | undefined;
  for (const s of segments) {
    if (s.end <= t + EPSILON && (best === undefined || s.end > best)) best = s.end;
  }
  return best;
}

/** First segment end (a natural cut point) at or after `t`. */
function firstBoundaryAtOrAfter(
  segments: readonly TranscriptSegment[],
  t: number,
): number | undefined {
  for (const s of segments) {
    if (s.end >= t - EPSILON) return s.end;
  }
  return undefined;
}

export function optimizeBoundaries(input: BoundaryOptimizationInput): BoundaryResult {
  const snap = input.options?.snapToBoundary ?? true;
  const maxSnap = input.options?.maxSnapSeconds ?? 2.5;
  const extend = input.options?.extendToMinimum ?? true;
  const range = DURATION_PROFILE_RANGE[input.durationProfile];
  const { minSec, maxSec } = range;
  const segments = [...input.segments].sort((a, b) => a.start - b.start);

  const rawStart = input.startTime;
  const rawEnd = input.endTime;
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawEnd <= rawStart) {
    return { ok: false, reason: "Candidate has no positive duration to optimize." };
  }

  let start = rawStart;
  let end = rawEnd;

  // 1. Snap to sentence boundaries (within maxSnap seconds each way). A
  //    boundary that already lands on a sentence edge (±EPSILON) is kept —
  //    snapping must not nudge an exact cut into the next sentence.
  if (snap && segments.length > 0) {
    const startSeg =
      segmentContaining(segments, rawStart) ?? firstSegmentEndingAfter(segments, rawStart);
    if (
      startSeg !== undefined &&
      Math.abs(startSeg.start - rawStart) > EPSILON &&
      Math.abs(startSeg.end - rawStart) > EPSILON &&
      Math.abs(startSeg.start - rawStart) <= maxSnap
    ) {
      start = startSeg.start;
    }
    const endSeg =
      segmentContaining(segments, rawEnd) ?? lastBoundarySegment(segments, rawEnd);
    if (
      endSeg !== undefined &&
      Math.abs(endSeg.end - rawEnd) > EPSILON &&
      Math.abs(endSeg.start - rawEnd) > EPSILON &&
      Math.abs(endSeg.end - rawEnd) <= maxSnap
    ) {
      end = endSeg.end;
    }
  }

  if (end <= start + EPSILON) {
    return {
      ok: false,
      reason: "Snapping to sentence boundaries collapsed the window to zero length.",
    };
  }

  // 2. Trim the tail first (tail is the less relevant end), then the head, until
  //    the clip is within the profile maximum.
  if (end - start > maxSec) {
    const target = start + maxSec;
    const cut = firstBoundaryAtOrAfter(segments, target);
    // Prefer a natural boundary that still leaves at least the minimum; else
    // a hard clamp at start+maxSec so we always produce a bounded window.
    if (cut !== undefined && cut - start >= minSec - EPSILON) {
      end = cut;
    } else {
      end = start + maxSec;
    }
  }

  // 3. If still shorter than the minimum, extend ONLY into real transcript
  //    content: grow the end to the next boundary at/after the minimum point,
  //    then pull the start back to a boundary. A boundary that does not exist
  //    (end of media / silence) stops the extension instead of fabricating a
  //    silent window — a silent extension would be exactly the contextless
  //    clip Stage 07 must reject (FR-011).
  if (extend && end - start < minSec) {
    const needed = start + minSec;
    const growEnd = firstBoundaryAtOrAfter(segments, needed);
    if (growEnd !== undefined && growEnd <= start + maxSec + EPSILON) {
      end = growEnd;
    }
    if (end - start < minSec) {
      const pullStart = lastBoundaryBefore(segments, end - minSec);
      if (pullStart !== undefined && pullStart >= 0 && end - pullStart >= minSec - EPSILON) {
        start = pullStart;
      }
    }
  }

  const duration = end - start;
  if (duration < minSec - EPSILON) {
    return {
      ok: false,
      reason: `No coherent content to reach the ${minSec}s minimum for profile "${input.durationProfile}" — the candidate is only ${duration.toFixed(1)}s after snapping. Adjust the duration profile or re-pick this candidate.`,
    };
  }

  // 4. Sanity: a window that is mostly silence is not a standalone moment
  //    (PRD context-before-virality). A quarter of the window being spoken
  //    content is the floor — real speech-heavy clips sit far above it.
  const coverage = transcriptCoverage(segments, start, end);
  if (segments.length > 0 && coverage < 0.25) {
    return {
      ok: false,
      reason: "The optimized window contains no transcript content; it would be a non-standalone clip.",
    };
  }

  const changed = Math.abs(start - rawStart) > EPSILON || Math.abs(end - rawEnd) > EPSILON;
  return {
    ok: true,
    startTime: start,
    endTime: end,
    duration,
    changed,
    reason: changed
      ? `Snapped to sentence boundaries and clamped to the ${input.durationProfile}s profile (${duration.toFixed(1)}s).`
      : `Candidate already within the ${input.durationProfile}s profile (${duration.toFixed(1)}s).`,
  };
}

function lastBoundarySegment(
  segments: readonly TranscriptSegment[],
  t: number,
): TranscriptSegment | undefined {
  let best: TranscriptSegment | undefined;
  for (const s of segments) {
    if (s.start >= t - EPSILON && (best === undefined || s.start > best.start)) best = s;
  }
  return best;
}

/** Fraction of [start,end] covered by transcript segments (0..1). */
function transcriptCoverage(
  segments: readonly TranscriptSegment[],
  start: number,
  end: number,
): number {
  const span = end - start;
  if (span <= 0) return 0;
  let covered = 0;
  for (const s of segments) {
    const a = Math.max(start, s.start);
    const b = Math.min(end, s.end);
    if (b > a) covered += b - a;
  }
  return covered / span;
}
