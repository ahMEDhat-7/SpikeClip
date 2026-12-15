import { z } from "zod";

// ─── Stage 04 (audio track) transcript contract ─────────────────────────────
//
// The canonical, provider-independent shape of an ASR transcript. Providers
// normalize their raw payloads into this contract; everything downstream
// (ContentMap persistence, caption cue generation, discovery evidence) only
// ever sees these types. See docs/PIPELINE-SPECIFICATION.md §6.

/** Languages written right-to-left (caption direction metadata, FR-013). */
const RTL_LANGUAGES: ReadonlySet<string> = new Set([
  "ar", // Arabic (MSA + dialects share the primary subtag)
  "he", // Hebrew
  "fa", // Persian
  "ur", // Urdu
  "ps", // Pashto
  "sd", // Sindhi
  "ckb", // Central Kurdish
  "yi", // Yiddish
  "iw", // Legacy Hebrew subtag
]);

/**
 * Text direction for a BCP-47 language tag. Unknown/absent languages default
 * to LTR — the caller can still override per segment when the provider knows
 * better.
 */
export function directionForLanguage(language: string | null | undefined): "ltr" | "rtl" {
  if (!language) return "ltr";
  const primary = language.toLowerCase().split(/[-_]/)[0] ?? "";
  return RTL_LANGUAGES.has(primary) ? "rtl" : "ltr";
}

export const TranscriptWordSchema = z
  .object({
    /** Word start time in seconds from media start. */
    start: z.number().finite().min(0),
    /** Word end time in seconds; must not precede its start. */
    end: z.number().finite().min(0),
    text: z.string().min(1),
  })
  .refine((word) => word.end >= word.start, {
    message: "word end must not precede its start",
  });

export type TranscriptWord = z.infer<typeof TranscriptWordSchema>;

export const TranscriptSegmentSchema = z
  .object({
    /** Segment start time in seconds from media start. */
    start: z.number().finite().min(0),
    /** Segment end time in seconds; must be strictly after start. */
    end: z.number().finite().min(0),
    text: z.string().trim().min(1),
    /** BCP-47 language of this segment (code-switching is per segment). */
    language: z.string().min(2).max(35).optional(),
    /** Caption direction; filled from the language when the provider omits it. */
    direction: z.enum(["ltr", "rtl"]).optional(),
    /** Word-level timings when the provider supports them. */
    words: z.array(TranscriptWordSchema).max(5000).optional(),
  })
  .refine((segment) => segment.end > segment.start, {
    message: "segment end must be strictly after start",
  });

export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const TranscriptionResultSchema = z.object({
  /** Top-level detected language (may be absent when the provider is unsure). */
  language: z.string().min(2).max(35).optional(),
  segments: z.array(TranscriptSegmentSchema).min(1).max(50000),
});

export type TranscriptionResult = z.infer<typeof TranscriptionResultSchema>;

/** Flat form: `TranscriptSegment[]` as persisted in `ContentMap.segments`. */
const FlatTranscriptSchema = z.array(TranscriptSegmentSchema).min(1).max(50000);

export type ParsedStoredTranscript =
  | { readonly ok: true; readonly segments: TranscriptSegment[] }
  | { readonly ok: false; readonly error: string };

/**
 * Parse a persisted transcript payload.
 *
 * `ContentMap.segments` has historically been written as a flat
 * `TranscriptSegment[]` (the worker's `outcome.segments`), while the provider
 * contract is the wrapped `TranscriptionResult`. Both shapes are accepted so
 * discovery never rejects valid stored data, and anything else is reported as
 * invalid instead of being coerced (external data is never trusted, AGENTS.md).
 */
export function parseStoredTranscript(payload: unknown): ParsedStoredTranscript {
  const wrapped = TranscriptionResultSchema.safeParse(payload);
  if (wrapped.success) return { ok: true, segments: wrapped.data.segments };

  const flat = FlatTranscriptSchema.safeParse(payload);
  if (flat.success) return { ok: true, segments: flat.data };

  // Report the errors of whichever shape the payload actually resembles, so
  // the message points at the real problem instead of "expected object".
  const relevant = Array.isArray(payload) ? flat.error : wrapped.error;
  return {
    ok: false,
    error: relevant.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; "),
  };
}
