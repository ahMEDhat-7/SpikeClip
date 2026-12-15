/**
 * B2 — transcript → caption-cue generation.
 *
 * Pure module (PROP-01): no filesystem, network or environment access. It
 * turns the Stage 04 transcript (`TranscriptSegment[]`) into a `CaptionTrack`
 * that is valid against the v1 edit-document invariants (I-11…I-15), so the
 * output can be applied with the existing `AddCaptionCue` commands without any
 * further server-side fix-up.
 *
 * Design decisions:
 *  - **Direction is derived from the transcript language, not guessed from
 *    the text**, so Arabic segments always render RTL even when a cue contains
 *    embedded Latin tokens (code-switching).
 *  - Cue ids are deterministic (`cue-0000`, …) so re-generating from the same
 *    transcript is idempotent and diffable.
 *  - Chunking is word-aware: a cue never splits a word, and a long word is
 *    kept whole on its own line rather than being cut mid-token.
 *  - Cue times are clipped into the segment range and strictly increasing, so
 *    I-12/I-13 hold by construction.
 */
import type { CaptionCue, CaptionStyle, CaptionTrack } from "../edit-document/schema";
import { directionForLanguage, type TranscriptSegment } from "./transcript";

/**
 * Cue language enum — the transcript contract carries free-form BCP-47 tags,
 * while `CaptionCueSchema` accepts only `ar`/`en`/`und`.
 */
export type CueLanguage = "ar" | "en" | "und";

/** Maximum characters per cue before the text is chunked (FR-013 readable captions). */
export const MAX_CUE_CHARS = 30;
/** Schema-safe lower bound for `maxLineChars`. */
export const MIN_CUE_CHARS = 8;
/** Schema-safe upper bound for `maxLineChars`. */
export const MAX_LINE_CHARS = 64;
/** `CaptionTrackSchema` caps a track at 1000 cues. */
export const MAX_TRACK_CUES = 1000;
/** The style id the v1 bootstrap document seeds as `defaultStyleId`. */
export const DEFAULT_STYLE_ID = "style-default";
/** `fontFamilyKey` for Arabic-first caption styles (see edit-document/fonts.ts). */
export const ARABIC_FONT_FAMILY_KEY = "noto-sans-arabic";
/** Minimum readable on-screen duration for a generated cue. */
export const MIN_CUE_DURATION_MS = 250;

export function clampMaxLineChars(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return MAX_CUE_CHARS;
  return Math.min(MAX_LINE_CHARS, Math.max(MIN_CUE_CHARS, Math.round(value)));
}

/**
 * Pick the caption font family for a transcript language: Arabic-first styles
 * must use the bundled Noto Sans Arabic so libass resolves a shaped face.
 */
export function defaultFontFamilyKey(language: CueLanguage): CaptionStyle["fontFamilyKey"] {
  return directionForLanguage(language) === "rtl" ? ARABIC_FONT_FAMILY_KEY : "inter";
}

/** The default caption style for a transcript language (bottom-centred, outlined). */
export function synthesizeDefaultStyle(language: CueLanguage = "und"): CaptionStyle {
  return {
    id: DEFAULT_STYLE_ID,
    fontFamilyKey: defaultFontFamilyKey(language),
    fontSizePx: 48,
    bold: true,
    italic: false,
    primaryColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidthPx: 2,
    alignment: "bottom-center",
    maxLineChars: MAX_CUE_CHARS,
  };
}

/**
 * Word-aware greedy line wrapping. Existing newlines are treated as hard
 * breaks; over-long single words are kept intact (never split mid-token).
 */
export function wrapCaptionLines(text: string, maxLineChars: number = MAX_CUE_CHARS): string[] {
  const limit = clampMaxLineChars(maxLineChars);
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/u).filter((w) => w.length > 0);
    if (words.length === 0) continue;
    let current = "";
    for (const word of words) {
      if (current.length === 0) {
        current = word;
        continue;
      }
      if (current.length + 1 + word.length <= limit) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current.length > 0) lines.push(current);
  }
  return lines;
}

/** Split a segment's text into cue-sized chunks (word-aware, punctuation kept). */
function chunkSegmentText(text: string, maxCharsPerCue: number): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= maxCharsPerCue) return [trimmed];

  const lines = wrapCaptionLines(trimmed, maxCharsPerCue);
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if (current.length === 0) {
      current = line;
      continue;
    }
    if (current.length + 1 + line.length <= maxCharsPerCue) {
      current = `${current} ${line}`;
    } else {
      chunks.push(current);
      current = line;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function cueId(index: number): string {
  return `cue-${index.toString().padStart(4, "0")}`;
}

/** Map a BCP-47 segment language onto the cue language enum (`ar`/`en`/`und`). */
function cueLanguage(segment: TranscriptSegment): "ar" | "en" | "und" {
  const primary = (segment.language ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  if (primary === "ar") return "ar";
  if (primary === "en") return "en";
  return "und";
}

/**
 * Direction for a segment: the provider's explicit value wins, otherwise it
 * is derived from the BCP-47 language (code-switching is per segment).
 */
function cueDirection(segment: TranscriptSegment): "rtl" | "ltr" {
  return segment.direction ?? directionForLanguage(segment.language);
}

export interface GenerateCuesOptions {
  /** Characters per cue before chunking; clamped to [8, 64]. Defaults to 30. */
  readonly maxCharsPerCue?: number;
  /** Hard cap on generated cues (schema max is 1000). */
  readonly maxCues?: number;
  /** Style id every cue references; must exist in the returned track. */
  readonly styleId?: string;
  /** The style to include; defaults to `synthesizeDefaultStyle` for the dominant language. */
  readonly style?: CaptionStyle;
}

/**
 * Build a `CaptionTrack` from ordered transcript segments.
 *
 * Cue timing: each segment's window is divided evenly across its chunks, so
 * cues are strictly increasing and never overlap. Empty/degenerate segments
 * (endMs <= startMs) are skipped.
 */
export function generateCuesFromTranscript(
  segments: readonly TranscriptSegment[],
  options: GenerateCuesOptions = {},
): CaptionTrack {
  const maxCharsPerCue = clampMaxLineChars(options.maxCharsPerCue);
  const maxCues = Math.min(MAX_TRACK_CUES, Math.max(1, options.maxCues ?? MAX_TRACK_CUES));
  const styleId = options.styleId ?? DEFAULT_STYLE_ID;

  const dominantLanguage: CueLanguage = segments.some((s) => cueLanguage(s) === "ar")
    ? "ar"
    : segments.some((s) => cueLanguage(s) === "en")
      ? "en"
      : "und";
  const baseStyle = options.style ?? synthesizeDefaultStyle(dominantLanguage);
  const style: CaptionStyle = baseStyle.id === styleId ? baseStyle : { ...baseStyle, id: styleId };

  const cues: CaptionCue[] = [];
  for (const segment of segments) {
    if (cues.length >= maxCues) break;
    // The transcript contract is second-based; caption cues are millisecond-based.
    const startMs = Math.round(segment.start * 1000);
    const endMs = Math.round(segment.end * 1000);
    const windowMs = endMs - startMs;
    if (windowMs <= 0) continue;

    const chunks = chunkSegmentText(segment.text, maxCharsPerCue);
    if (chunks.length === 0) continue;

    // Guarantee a readable minimum: if the window is too short for one cue per
    // chunk, collapse to a single cue rather than emitting zero-length cues.
    const usableChunks = windowMs >= chunks.length * MIN_CUE_DURATION_MS ? chunks : [chunks.join(" ")];
    const perChunkMs = Math.floor(windowMs / usableChunks.length);

    usableChunks.forEach((chunk, chunkIndex) => {
      if (cues.length >= maxCues) return;
      const chunkStart = startMs + chunkIndex * perChunkMs;
      const chunkEnd = Math.min(endMs, chunkStart + perChunkMs);
      if (chunkEnd <= chunkStart) return;
      cues.push({
        id: cueId(cues.length),
        startMs: chunkStart,
        endMs: chunkEnd,
        text: chunk,
        language: cueLanguage(segment),
        direction: cueDirection(segment),
        styleId,
      });
    });
  }

  cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || (a.id < b.id ? -1 : 1));

  // Transcript input is trusted only to be ordered: enforce the I-12/I-13
  // invariants explicitly so overlapping or out-of-order segments can never
  // produce an invalid document.
  let previousEndMs = 0;
  const normalized: CaptionCue[] = [];
  for (const cue of cues) {
    const startMs = Math.max(cue.startMs, previousEndMs);
    if (cue.endMs - startMs <= 0) continue;
    normalized.push({ ...cue, startMs });
    previousEndMs = cue.endMs;
  }

  return {
    defaultStyleId: styleId,
    styles: [style],
    cues: normalized,
  };
}
