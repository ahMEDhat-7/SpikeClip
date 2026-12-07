/**
 * Pure reducer: typed edit commands over an EditDocument (v2.2 §5.2–§5.3).
 *
 * Contract:
 * - PURE: no I/O, clock, random. `applyCommands` never mutates its input
 *   document (M1-03 acceptance: immutability/mutation tests).
 * - ATOMIC batch (I-20): a failing command `n` applies NONE of the batch
 *   and returns a `CommandError` carrying `commandIndex: n-1` (0-based).
 * - NO-OP: the reducer does not detect no-ops; callers compare canonical
 *   bytes of input vs output (`canonicalizeDocument`) — an unchanged
 *   document is the caller's signal that no revision is written.
 * - Cues stay sorted by (startMs, endMs, id) (I-13); styles by id (CP-20);
 *   every mutation re-validates so the result always satisfies the
 *   profile-agnostic invariants plus the resolved profile's aspect and
 *   max-duration policy.
 */
import {
  CaptionCueSchema,
  CaptionStyleSchema,
  NormCropRectSchema,
  type CaptionCue,
  type EditDocumentV1,
} from "./schema";
import { validateInvariants, checkCropAspect, checkMaxDuration, totalDurationMs } from "./invariants";
import { normalizeUserText, hasLoneSurrogate } from "./parse";
import { err, type CommandError, type Result } from "./errors";
import type { EditCommand } from "./commands";

/** Immutable profile lookup (M1-06 registry view, H-07). No I/O. */
export interface ProfileRecordView {
  readonly id: string;
  readonly version: number;
  readonly width: number;
  readonly height: number;
  readonly maxDurationMs: number;
}

export interface ProfileRegistryView {
  /** Current (never-retired) version of a published profile id, or null. */
  readonly get: (profileId: string) => ProfileRecordView | null;
}

export interface ReducerDeps {
  readonly profiles: ProfileRegistryView;
}

const CUE_TIMING_CODE = "DOCUMENT_INVALID";

interface StepResult {
  readonly doc: EditDocumentV1 | null;
  readonly error: Omit<CommandError, "commandIndex"> | null;
}

export function applyCommands(
  doc: EditDocumentV1,
  commands: readonly EditCommand[],
  deps: ReducerDeps,
): Result<EditDocumentV1, CommandError> {
  let cur: EditDocumentV1 = structuredClone(doc);
  for (let i = 0; i < commands.length; i++) {
    const step = applyOne(cur, commands[i], deps);
    if (step.error !== null) {
      return { ok: false, error: { ...step.error, commandIndex: i } };
    }
    cur = step.doc as EditDocumentV1;
  }
  // Final cross-command consistency (catches interaction violations).
  const finalErr = validateFinal(cur, deps);
  if (finalErr !== null) {
    return { ok: false, error: { ...finalErr, commandIndex: commands.length - 1 } };
  }
  return { ok: true, value: cur };
}

function validateFinal(cur: EditDocumentV1, deps: ReducerDeps): Omit<CommandError, "commandIndex"> | null {
  const base = validateInvariants(cur);
  if (base !== null) return base;
  const profile = deps.profiles.get(cur.output.profileId);
  if (profile === null) {
    return { code: "DOCUMENT_INVALID", message: "Output profile is not in the registry." };
  }
  const aspect = checkCropAspect(cur, profile.width, profile.height);
  if (aspect !== null) return aspect;
  const duration = checkMaxDuration(cur, profile.maxDurationMs);
  if (duration !== null) return duration;
  return null;
}

type Fail = Omit<CommandError, "commandIndex">;
interface ApplyOk {
  readonly doc: EditDocumentV1;
  readonly error: null;
}
interface ApplyErr {
  readonly doc: null;
  readonly error: Fail;
}
type Apply = ApplyOk | ApplyErr;

const ok = (doc: EditDocumentV1): Apply => ({ doc, error: null });
const errCmd = (code: Fail["code"], message: string, path?: ReadonlyArray<string | number>): Apply => ({
  doc: null,
  error: err(code, message, path),
});

function applyOne(cur: EditDocumentV1, cmd: EditCommand, deps: ReducerDeps): Apply {
  switch (cmd.type) {
    case "SetClipRange": {
      const seg = cur.video.segments[0];
      if (seg === undefined || seg.id !== cmd.segmentId) {
        return errCmd("DOCUMENT_INVALID", "Unknown segmentId (v1 has exactly one segment).", ["video", "segments"]);
      }
      if (!isNonNegativeSafeInt(cmd.sourceStartMs) || !isNonNegativeSafeInt(cmd.sourceEndMs)) {
        return errCmd("INVALID_COMMAND", "sourceStartMs/sourceEndMs must be non-negative integers (ms).", ["sourceStartMs"]);
      }
      if (cmd.sourceEndMs <= cmd.sourceStartMs) {
        return errCmd(CUE_TIMING_CODE, "sourceEndMs must be greater than sourceStartMs.");
      }
      if (cmd.sourceEndMs > cur.source.durationMs) {
        return errCmd(CUE_TIMING_CODE, "sourceEndMs cannot exceed source.durationMs.");
      }
      const next = structuredClone(cur);
      const s = next.video.segments[0];
      s.sourceStartMs = cmd.sourceStartMs;
      s.sourceEndMs = cmd.sourceEndMs;
      s.durationMs = cmd.sourceEndMs - cmd.sourceStartMs;
      s.timelineStartMs = 0;
      return ok(next);
    }

    case "SetCropRect": {
      const parsed = NormCropRectSchema.safeParse(cmd.crop);
      if (!parsed.success) {
        return errCmd("INVALID_COMMAND", "Crop must be on the 4-decimal normalized grid.", ["crop"]);
      }
      const crop = parsed.data;
      if (crop.x + crop.width > 1 + 1e-9 || crop.y + crop.height > 1 + 1e-9) {
        return errCmd("DOCUMENT_INVALID", "Crop extends outside the source frame.", ["crop"]);
      }
      const profile = deps.profiles.get(cur.output.profileId);
      if (profile === null) {
        return errCmd("DOCUMENT_INVALID", "Current output profile is not in the registry.");
      }
      const next = structuredClone(cur);
      next.video.crop = crop;
      const aspect = checkCropAspect(next, profile.width, profile.height);
      if (aspect !== null) return errCmd(aspect.code, aspect.message, aspect.path);
      return ok(next);
    }

    case "AddCaptionCue": {
      const parsed = CaptionCueSchema.safeParse(cmd.cue);
      if (!parsed.success) {
        return errCmd("INVALID_COMMAND", "Caption cue is malformed.", ["cue"]);
      }
      const cue = parsed.data;
      if (hasLoneSurrogate(cue.text)) {
        return errCmd("INVALID_COMMAND", "Caption text contains an invalid surrogate sequence.", ["cue", "text"]);
      }
      const text = normalizeUserText(cue.text);
      const total = totalDurationMs(cur);
      if (cue.endMs <= cue.startMs || cue.endMs > total) {
        return errCmd(CUE_TIMING_CODE, "Cue timing must lie within the clip with endMs > startMs.", ["cue"]);
      }
      const ids = new Set(cur.captions.cues.map((c) => c.id));
      if (ids.has(cue.id)) {
        return errCmd("DOCUMENT_INVALID", "A cue with this id already exists.", ["cue", "id"]);
      }
      const styleIds = new Set(cur.captions.styles.map((s) => s.id));
      if (!styleIds.has(cue.styleId)) {
        return errCmd("DOCUMENT_INVALID", "cue.styleId does not resolve to a style.", ["cue", "styleId"]);
      }
      const next = structuredClone(cur);
      next.captions.cues.push({ ...cue, text });
      const sortedErr = sortCues(next);
      if (sortedErr !== null) return errCmd(sortedErr.code, sortedErr.message, sortedErr.path);
      const overlapErr = checkOverlaps(next);
      if (overlapErr !== null) return errCmd(overlapErr.code, overlapErr.message, overlapErr.path);
      return ok(next);
    }

    case "DeleteCaptionCue": {
      const idx = cur.captions.cues.findIndex((c) => c.id === cmd.cueId);
      if (idx === -1) {
        return errCmd("DOCUMENT_INVALID", "cueId does not resolve to a cue.", ["cueId"]);
      }
      const next = structuredClone(cur);
      next.captions.cues.splice(idx, 1);
      return ok(next);
    }

    case "UpdateCaptionText": {
      const cue = cur.captions.cues.find((c) => c.id === cmd.cueId);
      if (cue === undefined) {
        return errCmd("DOCUMENT_INVALID", "cueId does not resolve to a cue.", ["cueId"]);
      }
      if (typeof cmd.text !== "string" || cmd.text.length === 0 || cmd.text.length > 2000) {
        return errCmd("INVALID_COMMAND", "Caption text must be 1..2000 characters.", ["text"]);
      }
      if (cmd.text.trim().length === 0) {
        return errCmd("EMPTY_CAPTION_TEXT", "Caption text must not be blank.", ["text"]);
      }
      if (hasLoneSurrogate(cmd.text)) {
        return errCmd("INVALID_COMMAND", "Caption text contains an invalid surrogate sequence.", ["text"]);
      }
      const next = structuredClone(cur);
      const target = next.captions.cues.find((c) => c.id === cmd.cueId) as CaptionCue;
      target.text = normalizeUserText(cmd.text);
      return ok(next);
    }

    case "UpdateCaptionTiming": {
      const idx = cur.captions.cues.findIndex((c) => c.id === cmd.cueId);
      if (idx === -1) {
        return errCmd("DOCUMENT_INVALID", "cueId does not resolve to a cue.", ["cueId"]);
      }
      if (!isNonNegativeSafeInt(cmd.startMs) || !isNonNegativeSafeInt(cmd.endMs)) {
        return errCmd("INVALID_COMMAND", "startMs/endMs must be non-negative integers (ms).");
      }
      const total = totalDurationMs(cur);
      if (cmd.endMs <= cmd.startMs) {
        return errCmd(CUE_TIMING_CODE, "endMs must be greater than startMs.", ["endMs"]);
      }
      if (cmd.startMs < 0 || cmd.endMs > total) {
        return errCmd(CUE_TIMING_CODE, "Cue timing must lie within [0, totalDurationMs].");
      }
      const next = structuredClone(cur);
      const target = next.captions.cues.find((c) => c.id === cmd.cueId) as CaptionCue;
      target.startMs = cmd.startMs;
      target.endMs = cmd.endMs;
      const sortedErr = sortCues(next);
      if (sortedErr !== null) return errCmd(sortedErr.code, sortedErr.message, sortedErr.path);
      const overlapErr = checkOverlaps(next);
      if (overlapErr !== null) return errCmd(overlapErr.code, overlapErr.message, overlapErr.path);
      return ok(next);
    }

    case "SetCaptionStyle": {
      const parsed = CaptionStyleSchema.safeParse(cmd.style);
      if (!parsed.success) {
        return errCmd("INVALID_COMMAND", "Caption style is malformed.", ["style"]);
      }
      const style = parsed.data;
      const styles = cur.captions.styles;
      const exists = styles.some((s) => s.id === style.id);
      if (!exists && styles.length >= 32) {
        return errCmd("DOCUMENT_LIMIT_EXCEEDED", "A document may reference at most 32 caption styles.", ["captions", "styles"]);
      }
      const next = structuredClone(cur);
      if (exists) {
        const i = next.captions.styles.findIndex((s) => s.id === style.id);
        next.captions.styles[i as number] = style;
      } else {
        next.captions.styles.push(style);
        next.captions.styles.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      }
      return ok(next);
    }

    case "SetCaptionCueStyle": {
      const cue = cur.captions.cues.find((c) => c.id === cmd.cueId);
      if (cue === undefined) {
        return errCmd("DOCUMENT_INVALID", "cueId does not resolve to a cue.", ["cueId"]);
      }
      if (!cur.captions.styles.some((s) => s.id === cmd.styleId)) {
        return errCmd("DOCUMENT_INVALID", "styleId does not resolve to a style.", ["styleId"]);
      }
      const next = structuredClone(cur);
      const target = next.captions.cues.find((c) => c.id === cmd.cueId) as CaptionCue;
      target.styleId = cmd.styleId;
      return ok(next);
    }

    case "SetCueDirection": {
      const cue = cur.captions.cues.find((c) => c.id === cmd.cueId);
      if (cue === undefined) {
        return errCmd("DOCUMENT_INVALID", "cueId does not resolve to a cue.", ["cueId"]);
      }
      if (cmd.direction !== "rtl" && cmd.direction !== "ltr") {
        return errCmd("INVALID_COMMAND", "direction must be 'rtl' or 'ltr'.", ["direction"]);
      }
      const next = structuredClone(cur);
      const target = next.captions.cues.find((c) => c.id === cmd.cueId) as CaptionCue;
      target.direction = cmd.direction;
      return ok(next);
    }

    case "SetAudioGain": {
      if (typeof cmd.gainDb !== "number" || !Number.isFinite(cmd.gainDb) || cmd.gainDb < -60 || cmd.gainDb > 12) {
        return errCmd("INVALID_COMMAND", "gainDb must be finite in [-60, 12] dB.", ["gainDb"]);
      }
      const next = structuredClone(cur);
      if (next.audio.kind !== "source") {
        return errCmd("DOCUMENT_INVALID", "Audio gain requires a source audio track.", ["audio"]);
      }
      next.audio.gainDb = cmd.gainDb;
      next.audio.muted = cmd.muted;
      return ok(next);
    }

    case "SetOutputProfile": {
      const profile = deps.profiles.get(cmd.profileId);
      if (profile === null) {
        return errCmd("INVALID_COMMAND", "profileId is not in the registry.", ["profileId"]);
      }
      if (cur.output.profileId === cmd.profileId && cur.output.profileVersion === profile.version) {
        // No-op: the document already targets this profile.
        return ok(cur);
      }
      const next = structuredClone(cur);
      next.output = { profileId: profile.id, profileVersion: profile.version };
      // Profile change may invalidate aspect/duration — enforced by validateFinal.
      return ok(next);
    }

    default: {
      const exhaustive: never = cmd;
      void exhaustive;
      return errCmd("INVALID_COMMAND", "Unknown command type.");
    }
  }
}

/** Sort cues by (startMs, endMs, id) in place; returns null when the order
 *  was already canonical (I-13 requires the stored form to be canonical). */
function sortCues(doc: EditDocumentV1): Fail | null {
  doc.captions.cues.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs < b.startMs ? -1 : 1;
    if (a.endMs !== b.endMs) return a.endMs < b.endMs ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return null;
}

function checkOverlaps(doc: EditDocumentV1): Fail | null {
  const cues = doc.captions.cues;
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].startMs < cues[i - 1].endMs) {
      return {
        code: "CAPTION_CUES_OVERLAP",
        message: "Caption cues must not overlap.",
        path: ["captions", "cues", i],
      };
    }
  }
  return null;
}

function isNonNegativeSafeInt(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}
