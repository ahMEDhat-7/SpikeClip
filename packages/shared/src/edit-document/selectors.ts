/**
 * Read-only selectors over an EditDocument (v2.2 §5.3 / M1-03).
 * Pure; no I/O.
 */
import type { CaptionCue, CaptionStyle, EditDocumentV1 } from "./schema";

/** Sum of segment durations (one segment in v1) — PROP-03 derived duration. */
export function totalDurationMs(doc: EditDocumentV1): number {
  return doc.video.segments.reduce((acc, s) => acc + s.durationMs, 0);
}

/**
 * `sourceTimeAt(timelineMs)`: half-open, end-exclusive (§3).
 * Returns `null` at/after the total (never wraps or clamps).
 */
export function sourceTimeAt(doc: EditDocumentV1, timelineMs: number): number | null {
  const seg = doc.video.segments[0];
  if (seg === undefined) return null;
  if (timelineMs < 0 || timelineMs >= seg.durationMs) return null;
  return seg.sourceStartMs + timelineMs;
}

/** Cues in canonical (startMs, endMs, id) order (I-13). */
export function orderedCues(doc: EditDocumentV1): CaptionCue[] {
  return [...doc.captions.cues];
}

/** Styles in canonical `id` order (CP-20). */
export function orderedStyles(doc: EditDocumentV1): CaptionStyle[] {
  return [...doc.captions.styles].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The document's single v1 segment (I-04/D2), or null if absent. */
export function primarySegment(doc: EditDocumentV1): EditDocumentV1["video"]["segments"][number] | null {
  return doc.video.segments[0] ?? null;
}
