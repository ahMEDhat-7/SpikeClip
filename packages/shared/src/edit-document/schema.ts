/**
 * EditDocument v1 — pure schema layer (v2.2 §1, §0.2–§0.3).
 *
 * This module imports ONLY `zod`. No Node, filesystem, network, clock,
 * random, browser, NestJS, Prisma or infrastructure APIs (PROP-01).
 *
 * `EditDocumentCoreSchema` is INTERNAL. The only accepted boundary is
 * `parseEditDocument` (§1.5, B-01).
 */
import { z } from "zod";

// ── Identifier (D1) ──────────────────────────────────────────────────────────
export const Id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "INVALID_IDENTIFIER");

export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "INVALID_SHA256");

export const ByteCountString = z.string().regex(/^[0-9]+$/, "INVALID_BYTE_COUNT");

// ── Numbers (PROP-03, PROP-08) ───────────────────────────────────────────────
const SafeInt = z
  .number()
  .int()
  .refine(Number.isSafeInteger, "SAFE_INTEGER_REQUIRED");
const Ms = SafeInt.refine((n) => n >= 0, "NON_NEGATIVE_MS");
const SafePositiveInt = SafeInt.refine((n) => n > 0, "POSITIVE_INTEGER_REQUIRED");
/** Source fps: provenance only; never used for quantization (Appendix C). */
const SourceFps = z.number().finite().gt(0, "FPS_MUST_BE_POSITIVE");
/** 4-decimal grid check (PROP-04). */
const FourDp = (v: number): boolean => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-9;

export type IdType = z.infer<typeof Id>;

// ── Crop (PROP-04) ───────────────────────────────────────────────────────────
export const NormCropRectSchema = z.strictObject({
  x: z.number().finite().min(0).max(1).refine(FourDp, "CROP_GRID"),
  y: z.number().finite().min(0).max(1).refine(FourDp, "CROP_GRID"),
  width: z.number().finite().gt(0).max(1).refine(FourDp, "CROP_GRID"),
  height: z.number().finite().gt(0).max(1).refine(FourDp, "CROP_GRID"),
});
export type NormCropRect = z.infer<typeof NormCropRectSchema>;

// ── Source media ─────────────────────────────────────────────────────────────
export const SourceMediaSchema = z.strictObject({
  assetId: Id,
  sha256: Sha256Hex,
  durationMs: SafePositiveInt,
  width: SafePositiveInt,
  height: SafePositiveInt,
  fps: SourceFps,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  sampleAspectRatio: z.string().regex(/^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$/, "INVALID_SAR"),
  pixelFormat: z.string().regex(/^[A-Za-z0-9_]{1,32}$/, "INVALID_PIXEL_FORMAT"),
  variableFrameRate: z.boolean(),
  hasAudio: z.boolean(),
  audioSampleRate: SafePositiveInt.nullable(),
  audioChannels: SafePositiveInt.nullable(),
});
export type SourceMedia = z.infer<typeof SourceMediaSchema>;

// ── Output target (PROP-11) ──────────────────────────────────────────────────
export const OutputTargetSchema = z.strictObject({
  profileId: Id,
  profileVersion: SafePositiveInt,
});
export type OutputTarget = z.infer<typeof OutputTargetSchema>;

// ── Video track (D2: exactly one segment, timeline 0) ────────────────────────
export const VideoSegmentSchema = z.strictObject({
  id: Id,
  sourceStartMs: Ms,
  sourceEndMs: Ms,
  durationMs: SafePositiveInt,
  timelineStartMs: z.literal(0),
});
export type VideoSegment = z.infer<typeof VideoSegmentSchema>;

export const VideoTrackSchema = z.strictObject({
  segments: z.array(VideoSegmentSchema).length(1),
  crop: NormCropRectSchema,
});
export type VideoTrack = z.infer<typeof VideoTrackSchema>;

// ── Audio track (B-02: discriminated union tied to hasAudio) ────────────────
const NoAudioSchema = z.strictObject({ kind: z.literal("none") });
const SourceAudioSchema = z.strictObject({
  kind: z.literal("source"),
  sourceAssetId: Id,
  gainDb: z.number().finite().min(-60).max(12),
  muted: z.boolean(),
});
export const AudioTrackSchema = z.discriminatedUnion("kind", [NoAudioSchema, SourceAudioSchema]);
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

// ── Captions (D7, O10) ───────────────────────────────────────────────────────
export const CaptionStyleSchema = z.strictObject({
  id: Id,
  fontFamilyKey: z.enum(["inter", "noto-sans-arabic"]),
  fontSizePx: SafePositiveInt,
  bold: z.boolean(),
  italic: z.boolean(),
  primaryColor: z.string().regex(/^#[0-9A-F]{6}$/, "INVALID_COLOR"),
  outlineColor: z.string().regex(/^#[0-9A-F]{6}$/, "INVALID_COLOR"),
  /** Spec §1.1: `outlineWidthPx: Ms` (non-negative safe integer px). */
  outlineWidthPx: Ms,
  alignment: z.enum(["bottom-center", "center", "top-center"]),
  maxLineChars: z.number().int().min(8).max(64),
});
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;

export const CaptionCueSchema = z.strictObject({
  id: Id,
  startMs: Ms,
  endMs: Ms,
  text: z
    .string()
    .min(1)
    .max(2000)
    .refine((s) => s.trim().length > 0, "EMPTY_CAPTION_TEXT"),
  language: z.enum(["ar", "en", "und"]),
  direction: z.enum(["rtl", "ltr"]),
  styleId: Id,
});
export type CaptionCue = z.infer<typeof CaptionCueSchema>;

export const CaptionTrackSchema = z.strictObject({
  defaultStyleId: Id,
  styles: z.array(CaptionStyleSchema).max(32),
  cues: z.array(CaptionCueSchema).max(1000),
});
export type CaptionTrack = z.infer<typeof CaptionTrackSchema>;

// ── Metadata (D1, M-02) ──────────────────────────────────────────────────────
const MetadataKey = z.string().regex(/^spikeclip\.[a-z][a-z0-9.]{0,63}$/, "METADATA_KEY");
export const MetadataSchema = z
  .record(MetadataKey, z.string().max(500))
  .refine((o) => Object.keys(o).length <= 8, "METADATA_LIMIT");
export type Metadata = z.infer<typeof MetadataSchema>;

// ── Top-level content document ──────────────────────────────────────────────
/**
 * INTERNAL. Never use as an API/DB boundary — use `parseEditDocument`.
 * Contains EXACTLY the content fields; envelope fields (`clipId`,
 * `projectId`, `revision`, `hash`, `createdBy`, `createdAt`) are rejected
 * by `strictObject` (PROP-02).
 */
export const EditDocumentCoreSchema = z.strictObject({
  schemaVersion: z.literal("1"),
  timebase: z.literal("ms"),
  source: SourceMediaSchema,
  output: OutputTargetSchema,
  video: VideoTrackSchema,
  audio: AudioTrackSchema,
  captions: CaptionTrackSchema,
  metadata: MetadataSchema,
});

export type EditDocumentV1 = z.infer<typeof EditDocumentCoreSchema>;

// ── Revision envelope (PROP-02) — server-owned, never client-supplied ───────
export interface EditRevisionEnvelope {
  readonly id: string; // revision row id (server-generated)
  readonly clipId: string;
  readonly projectId: string;
  readonly revision: number;
  readonly hash: string; // revisionHash, 64 lowercase hex
  readonly createdBy: string | null;
  readonly createdAt: string; // ISO-8601 UTC
  readonly document: EditDocumentV1;
}
