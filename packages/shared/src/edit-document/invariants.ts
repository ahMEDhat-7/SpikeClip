/**
 * EditDocument cross-field invariants — the Parse-enforceable subset
 * (v2.2 §2.1: I-04…I-16) plus the profile-aware checks I-08 (aspect)
 * and the §8.1 max-duration policy.
 *
 * `validateInvariants` is a pure function on an already schema-parsed
 * document: it runs AFTER `EditDocumentCoreSchema` accepted the value, so
 * all shapes are known. It returns the FIRST violated invariant (closed
 * `DocumentError` list) or `null`. No I/O, no clock, no random.
 */
import type { EditDocumentV1 } from "./schema";
import { err, type DocumentError } from "./errors";

const CROP_ASPECT_TOLERANCE = 5e-4; // PROP-04 follow-up / TECH-18
const MIN_DERIVED_PX = 2; // M-04

export function totalDurationMs(doc: EditDocumentV1): number {
  return doc.video.segments.reduce((acc, s) => acc + s.durationMs, 0);
}

/** I-08: derived pixel crop aspect vs output profile aspect. */
export function checkCropAspect(doc: EditDocumentV1, profileWidth: number, profileHeight: number): DocumentError | null {
  const { source, video } = doc;
  const cropW0 = video.crop.width * source.width;
  const cropH0 = video.crop.height * source.height;
  if (cropW0 < MIN_DERIVED_PX || cropH0 < MIN_DERIVED_PX) {
    return err("CROP_ASPECT_MISMATCH", "Crop is smaller than the 2px minimum.", ["video", "crop"]);
  }
  const deviation = Math.abs(cropW0 / cropH0 - profileWidth / profileHeight);
  if (deviation > CROP_ASPECT_TOLERANCE) {
    return err("CROP_ASPECT_MISMATCH", "Crop aspect does not match the output profile within tolerance.", [
      "video",
      "crop",
    ]);
  }
  return null;
}

/** §8.1 duration policy: over-limit documents are rejected, never truncated. */
export function checkMaxDuration(doc: EditDocumentV1, maxDurationMs: number): DocumentError | null {
  const total = totalDurationMs(doc);
  if (total > maxDurationMs) {
    return err("DOCUMENT_EXCEEDS_MAX_DURATION", "Document duration exceeds the profile maximum.", ["video", "segments"]);
  }
  return null;
}

/** I-04…I-16 (profile-agnostic subset). Returns the first violation or null. */
export function validateInvariants(doc: EditDocumentV1): DocumentError | null {
  const seg = doc.video.segments[0];

  // I-05 / I-06: derived duration and timeline start.
  if (seg.durationMs !== seg.sourceEndMs - seg.sourceStartMs) {
    return err("DOCUMENT_INVALID", "Segment durationMs must equal sourceEndMs - sourceStartMs.", [
      "video",
      "segments",
      0,
      "durationMs",
    ]);
  }
  if (seg.timelineStartMs !== 0) {
    return err("DOCUMENT_INVALID", "timelineStartMs must be 0 in v1.", ["video", "segments", 0, "timelineStartMs"]);
  }

  // I-07: half-open interval inside the source.
  if (seg.sourceEndMs <= seg.sourceStartMs) {
    return err("DOCUMENT_INVALID", "sourceEndMs must be greater than sourceStartMs.", ["video", "segments", 0]);
  }
  if (seg.sourceEndMs > doc.source.durationMs) {
    return err("DOCUMENT_INVALID", "sourceEndMs cannot exceed source.durationMs.", ["video", "segments", 0]);
  }

  // Crop rectangle inside the frame on the grid.
  const { crop } = doc.video;
  if (crop.x + crop.width > 1 + 1e-9 || crop.y + crop.height > 1 + 1e-9) {
    return err("DOCUMENT_INVALID", "Crop rectangle extends outside the source frame.", ["video", "crop"]);
  }

  // I-09: audio union tied to source.hasAudio (B-02).
  if (doc.source.hasAudio === false && doc.audio.kind !== "none") {
    return err("DOCUMENT_INVALID", "Silent source requires audio.kind 'none'.", ["audio"]);
  }
  if (doc.source.hasAudio === true) {
    if (doc.audio.kind === "none") {
      return err("DOCUMENT_INVALID", "Source with audio requires audio.kind 'source'.", ["audio"]);
    }
    if (doc.audio.sourceAssetId !== doc.source.assetId) {
      return err("DOCUMENT_INVALID", "Audio asset must match the source asset.", ["audio", "sourceAssetId"]);
    }
    // I-09: sample metadata consistency with the source probe.
    if (doc.source.audioSampleRate === null || doc.source.audioChannels === null) {
      return err("DOCUMENT_INVALID", "Audio source requires source audioSampleRate and audioChannels.", ["source"]);
    }
  } else if (doc.audio.kind === "none" && (doc.source.audioSampleRate !== null || doc.source.audioChannels !== null)) {
    // hasAudio=false carries no audio metadata (fixture-0 convention).
    return err("DOCUMENT_INVALID", "Silent source must not carry audio sample metadata.", ["source"]);
  }

  const total = totalDurationMs(doc);
  const { cues, styles, defaultStyleId } = doc.captions;

  // I-14: unique IDs within their arrays.
  const segmentIds = new Set(doc.video.segments.map((s) => s.id));
  if (segmentIds.size !== doc.video.segments.length) {
    return err("DOCUMENT_INVALID", "Segment IDs must be unique.", ["video", "segments"]);
  }
  const styleIds = new Set(styles.map((s) => s.id));
  if (styleIds.size !== styles.length) {
    return err("DOCUMENT_INVALID", "Caption style IDs must be unique.", ["captions", "styles"]);
  }

  // I-15: default style must exist.
  if (!styleIds.has(defaultStyleId)) {
    return err("DOCUMENT_INVALID", "defaultStyleId does not resolve to a style.", ["captions", "defaultStyleId"]);
  }

  const cueIds = new Set<string>();
  let prev: (typeof cues)[number] | null = null;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    // I-14: cue ID uniqueness.
    if (cueIds.has(cue.id)) {
      return err("DOCUMENT_INVALID", "Caption cue IDs must be unique.", ["captions", "cues", i, "id"]);
    }
    cueIds.add(cue.id);

    // I-15: cue style must resolve.
    if (!styleIds.has(cue.styleId)) {
      return err("DOCUMENT_INVALID", "cue.styleId does not resolve to a style.", ["captions", "cues", i, "styleId"]);
    }

    // I-11: cue timing inside [0, total] and end > start.
    if (cue.endMs <= cue.startMs) {
      return err("DOCUMENT_INVALID", "Cue endMs must be greater than startMs.", ["captions", "cues", i]);
    }
    if (cue.startMs < 0 || cue.endMs > total) {
      return err("DOCUMENT_INVALID", "Cue timing must lie within [0, totalDurationMs].", ["captions", "cues", i]);
    }

    if (prev) {
      // I-13: sorted by (startMs, endMs, id).
      const sorted =
        prev.startMs < cue.startMs ||
        (prev.startMs === cue.startMs && (prev.endMs < cue.endMs || (prev.endMs === cue.endMs && prev.id < cue.id)));
      if (!sorted) {
        return err("DOCUMENT_INVALID", "Cues must be sorted by (startMs, endMs, id).", ["captions", "cues"]);
      }
      // I-12: no overlap.
      if (cue.startMs < prev.endMs) {
        return err("CAPTION_CUES_OVERLAP", "Caption cues must not overlap.", ["captions", "cues", i]);
      }
    }
    prev = cue;
  }

  return null;
}
