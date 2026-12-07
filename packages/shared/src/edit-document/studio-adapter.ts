/**
 * M1-04 — narrow, explicit bridge from the legacy `StudioAction` union to
 * M1 edit commands (v2.2 §5.1, PROP-05/PROP-06; M1-04).
 *
 * Contract:
 * - PURE and DETERMINISTIC: same legacy input + context ⇒ same command
 *   batch. No I/O, no clock, no randomness.
 * - NO SEMANTIC DRIFT: only fields representable in the M1 command model
 *   are emitted. Legacy visual attributes with no M1 equivalent
 *   (legacy `font`/`size`/`color`/`position`/`animation`/`opacity`/`style`
 *   presets/`tone`/`fadeIn`/`fadeOut`/`x`/`y`) are DELIBERATELY DROPPED and
 *   documented per action here; the reducer is the single source of truth
 *   for document-level representation (caption styles are document-level
 *   objects, not per-legacy-action knobs).
 * - DIRECTION IS NEVER GUESSED (D7): any caption emission requires
 *   `context.direction`; its absence is an error, not a silent default.
 * - No legacy filter text, media paths or storage keys reach the commands:
 *   `AddOverlayAction.assetKey` is dropped along with the whole action
 *   (unsupported), never copied into a command field.
 */
import {
  StudioActionSchema,
  PLATFORM_PRESETS,
  type PlatformId,
} from "../studio-actions";
import { err, type Result } from "./errors";
import type { EditCommand } from "./commands";

/** Closed adapter error codes (M1-04 row 9/11). */
export const ADAPTER_ERROR_CODES = [
  "UNSUPPORTED_LEGACY_ACTION",
  "INVALID_INPUT",
  "MISSING_DIRECTION",
  "MISSING_DIRECTION_CONTEXT",
] as const;
export type AdapterErrorCode = (typeof ADAPTER_ERROR_CODES)[number];

export interface AdapterError {
  readonly code: AdapterErrorCode;
  readonly message: string;
  /** 0-based index of the offending legacy action when the error is per-action. */
  readonly index?: number;
  /** Legacy action label (e.g. "add_captions") when available. */
  readonly action?: string;
}

export interface AdapterContext {
  /** The document's single v1 segment id (I-04/D2). Required for trims. */
  readonly segmentId: string;
  /** Explicit caption direction (D7). Required when any caption is emitted. */
  readonly direction: "rtl" | "ltr";
  /** Caption language provenance (font-selection input, not direction). */
  readonly language?: "ar" | "en" | "und";
  /** Caption style id the cue references (must exist in the document). */
  readonly styleId?: string;
  /** Optional legacy platform → emits SetOutputProfile when representable. */
  readonly platform?: PlatformId;
  /** Deterministic cue id source; caller-controlled for idempotent retries. */
  readonly cueIdFor?: (index: number) => string;
}

/**
 * Maps a legacy `StudioAction[]` to an M1 `EditCommand[]` batch.
 *
 * Supported:
 * - `trim` → `SetClipRange` (legacy seconds → integer ms, rounded).
 * - `add_captions` → `AddCaptionCue` (requires `context.direction`; legacy
 *   seconds → integer ms; visual-only attributes dropped — see header).
 * - `mix_audio` → `SetAudioGain` (volume 0..1 → linear-gain dB clamped to
 *   the M1 range [-60, 12]; `volume === 0` ⇒ muted).
 * - context `platform` → `SetOutputProfile` first when the legacy platform
 *   preset is 1080×1920 (all current platforms qualify; the v1 profile id
 *   is the single vertical profile).
 *
 * Unsupported (explicit rejection, never guessed):
 * `apply_effect`, `set_speed`, `add_overlay`, `set_transition`,
 * `add_background`, `hook_overlay`.
 */
export function adaptStudioActions(
  actions: readonly unknown[],
  context: AdapterContext,
): Result<readonly EditCommand[], AdapterError> {
  if (!Array.isArray(actions) || actions.length === 0) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "actions must be a non-empty array." },
    };
  }

  const commands: EditCommand[] = [];

  // Output profile (before content commands) when a representable platform
  // name is supplied. Deterministic: keyed on the legacy preset table.
  if (context.platform !== undefined) {
    const preset = PLATFORM_PRESETS[context.platform];
    if (preset.resolution.width === 1080 && preset.resolution.height === 1920) {
      commands.push({ type: "SetOutputProfile", profileId: "vertical-1080x1920" });
    } else {
      return {
        ok: false,
        error: {
          code: "UNSUPPORTED_LEGACY_ACTION",
          message: "Legacy platform profile is not representable by the v1 output profile set.",
        },
      };
    }
  }

  try {
    applyAll(actions, context, (e) => commands.push(e));
  } catch (e) {
    if (e instanceof AdapterFailureError) {
      return { ok: false, error: e.info };
    }
    throw e;
  }

  return { ok: true, value: commands };
}

function applyAll(
  actions: readonly unknown[],
  context: AdapterContext,
  push: (c: EditCommand) => void,
): void {
  for (let i = 0; i < actions.length; i++) {
    const parsed = StudioActionSchema.safeParse(actions[i]);
    if (!parsed.success) {
      throw new AdapterFailureError(
        "INVALID_INPUT",
        `actions[${i}] is not a valid legacy StudioAction.`,
        i,
      );
    }
    const action = parsed.data;
    const fail = (code: AdapterErrorCode, message: string): void => {
      throw new AdapterFailureError(code, message, i, action.action);
    };

    switch (action.action) {
      case "trim": {
        const sourceStartMs = ms(action.startTime);
        const sourceEndMs = ms(action.endTime);
        if (sourceEndMs <= sourceStartMs || sourceStartMs < 0 || sourceEndMs < 0) {
          fail("INVALID_INPUT", "trim range must have endMs > startMs and be non-negative.");
        }
        push({
          type: "SetClipRange",
          segmentId: context.segmentId,
          sourceStartMs,
          sourceEndMs,
        });
        break;
      }

      case "add_captions": {
        const startMs = ms(action.start);
        const endMs = ms(action.end);
        if (endMs <= startMs) {
          fail("INVALID_INPUT", "Caption timing must have endMs > startMs.");
        }
        if (context.direction === undefined) {
          fail(
            "MISSING_DIRECTION",
            "Explicit direction is required to adapt caption actions (D7: never guessed).",
          );
        }
        push({
          type: "AddCaptionCue",
          cue: {
            id: context.cueIdFor !== undefined ? context.cueIdFor(i) : `cue-legacy-${i + 1}`,
            startMs,
            endMs,
            text: action.text,
            language: context.language ?? "und",
            direction: context.direction,
            styleId: context.styleId ?? "style-default",
          },
        });
        // Dropped (no M1 equivalent on the command surface): font, size,
        // color, position, x, y, animation, style preset, opacity,
        // backgroundColor, backgroundEnabled, strokeWidth, shadowRadius.
        break;
      }

      case "mix_audio": {
        const { volume } = action;
        const gainDb =
          volume <= 0 ? -60 : Math.max(-60, Math.min(12, 20 * Math.log10(volume)));
        push({
          type: "SetAudioGain",
          gainDb: Math.round(gainDb * 100) / 100,
          muted: volume <= 0,
        });
        // Dropped: tone, fadeIn, fadeOut, originalVolume (M1 gain model is
        // a single linear-gain scalar + mute).
        break;
      }

      default: {
        // apply_effect | set_speed | add_overlay | set_transition |
        // add_background | hook_overlay — no M1 representation (visual
        // effects, speed, overlays, transitions and backgrounds are out of
        // the M1 command union).
        fail(
          "UNSUPPORTED_LEGACY_ACTION",
          `Legacy action "${action.action}" has no M1 command representation.`,
        );
      }
    }
  }
}

/** Legacy studio actions use SECONDS; the document uses integer ms. */
function ms(seconds: number): number {
  return Math.round(seconds * 1000);
}

class AdapterFailureError extends Error {
  readonly info: AdapterError;
  constructor(code: AdapterErrorCode, message: string, index: number, action?: string) {
    super(message);
    this.info = { code, message, index, action };
  }
}
