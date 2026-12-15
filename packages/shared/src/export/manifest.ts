/**
 * B4 — export package manifest (`metadata.json`, FR-017).
 *
 * Every export ZIP carries this file so a downloaded package is self-describing:
 * which project/source it came from, which clips were included, why anything
 * was excluded, and the QA outcome backing each inclusion ("include only
 * validated clips"). It is validated on write so a package can never ship a
 * manifest that consumers would later reject.
 */
import { z } from "zod";

export const EXPORT_MANIFEST_FORMAT_VERSION = 1;

/** QA outcomes that make a render eligible for packaging (FR-016/FR-017). */
export const PACKAGABLE_QA_OUTCOMES = ["pass", "pass_with_warnings"] as const;
export type PackagableQaOutcome = (typeof PACKAGABLE_QA_OUTCOMES)[number];

export const ExportClipEntrySchema = z
  .object({
    /** `RenderJob` id — stable, non-guessable reference into the API. */
    renderId: z.string().min(1),
    clipId: z.string().min(1),
    /** Path inside the archive (relative, `/`-separated). */
    path: z.string().min(1),
    bytes: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative().nullable(),
    qaOutcome: z.enum(PACKAGABLE_QA_OUTCOMES),
    /** Render-time QA summary; `null` when only packaging-time checks ran. */
    qaChecksPassed: z.number().int().nonnegative().nullable(),
  })
  .strict();

export type ExportClipEntry = z.infer<typeof ExportClipEntrySchema>;

export const ExportExcludedEntrySchema = z
  .object({
    renderId: z.string().min(1),
    reason: z.string().min(1).max(300),
  })
  .strict();

export type ExportExcludedEntry = z.infer<typeof ExportExcludedEntrySchema>;

export const ExportManifestSchema = z
  .object({
    formatVersion: z.literal(EXPORT_MANIFEST_FORMAT_VERSION),
    /** ISO-8601 UTC. */
    generatedAt: z.string().min(20),
    generator: z.string().min(1).max(100),
    project: z.object({ id: z.string().min(1), name: z.string().max(300) }).strict(),
    source: z
      .object({
        id: z.string().min(1),
        youtubeVideoId: z.string().max(64),
        youtubeUrl: z.string().max(500),
        title: z.string().max(500).nullable(),
      })
      .strict()
      .nullable(),
    clips: z.array(ExportClipEntrySchema).min(1).max(1000),
    excluded: z.array(ExportExcludedEntrySchema).max(1000),
    /** Bytes of the largest included clip — consumers can pre-check disk. */
    totalClipBytes: z.number().int().nonnegative(),
  })
  .strict();

export type ExportManifest = z.infer<typeof ExportManifestSchema>;

/** Human-readable filename for a packaged clip (`clip-01.mp4`, 1-based). */
export function exportClipFilename(index: number): string {
  return `clip-${String(index + 1).padStart(2, "0")}.mp4`;
}

/** Serialize a manifest with stable formatting (deterministic packages). */
export function serializeExportManifest(manifest: ExportManifest): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
}
