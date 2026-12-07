/**
 * v1 edit command union (v2.2 §5.1, PROP-05).
 *
 * EXACTLY these 11 command types — no `SetCaptionCueLanguage`, no
 * cue-mute, no second-segment creation (`D2`). No command carries a hash,
 * identity, storage key, filter text or media path (H-07/§5.1 rules).
 */
import { Id, type CaptionCue, type CaptionStyle, type IdType } from "./schema";

/** Batch size cap (D1). */
export const MAX_COMMANDS_PER_BATCH = 100;

export type EditCommand =
  | { readonly type: "SetClipRange"; readonly segmentId: IdType; readonly sourceStartMs: number; readonly sourceEndMs: number }
  | { readonly type: "SetCropRect"; readonly crop: Readonly<import("./schema").NormCropRect> }
  | { readonly type: "AddCaptionCue"; readonly cue: CaptionCue }
  | { readonly type: "DeleteCaptionCue"; readonly cueId: IdType }
  | { readonly type: "UpdateCaptionText"; readonly cueId: IdType; readonly text: string }
  | { readonly type: "UpdateCaptionTiming"; readonly cueId: IdType; readonly startMs: number; readonly endMs: number }
  | { readonly type: "SetCaptionStyle"; readonly style: CaptionStyle }
  | { readonly type: "SetCaptionCueStyle"; readonly cueId: IdType; readonly styleId: IdType }
  | { readonly type: "SetCueDirection"; readonly cueId: IdType; readonly direction: "rtl" | "ltr" }
  | { readonly type: "SetAudioGain"; readonly gainDb: number; readonly muted: boolean }
  | { readonly type: "SetOutputProfile"; readonly profileId: IdType };

/** Server-authoritative request envelope (PROP-06). */
export interface EditRequest {
  readonly baseRevision: number;
  readonly commands: readonly EditCommand[];
}

/** Closed command type labels (exhaustiveness guard). */
export const EDIT_COMMAND_TYPES = [
  "SetClipRange",
  "SetCropRect",
  "AddCaptionCue",
  "DeleteCaptionCue",
  "UpdateCaptionText",
  "UpdateCaptionTiming",
  "SetCaptionStyle",
  "SetCaptionCueStyle",
  "SetCueDirection",
  "SetAudioGain",
  "SetOutputProfile",
] as const;
export type EditCommandType = (typeof EDIT_COMMAND_TYPES)[number];

const COMMAND_TYPE_SET: ReadonlySet<unknown> = new Set(EDIT_COMMAND_TYPES);

/**
 * Boundary check for a command batch: known types only, correct field
 * shapes for each type, batch ≤ 100. Returns the first error with its
 * batch index. Pure; no I/O.
 */
export function validateCommands(
  commands: readonly unknown[],
): import("./errors").CommandError | null {
  if (commands.length > MAX_COMMANDS_PER_BATCH) {
    return {
      code: "INVALID_COMMAND_BATCH",
      message: `A batch may contain at most ${MAX_COMMANDS_PER_BATCH} commands.`,
      commandIndex: commands.length,
    };
  }
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i] as { readonly type?: unknown } | null;
    if (cmd === null || typeof cmd !== "object" || Array.isArray(cmd)) {
      return { code: "INVALID_COMMAND", message: "Command must be an object.", commandIndex: i };
    }
    const t = cmd.type;
    if (typeof t !== "string" || !COMMAND_TYPE_SET.has(t)) {
      return { code: "INVALID_COMMAND", message: "Unknown or missing command type.", commandIndex: i };
    }
    switch (t) {
      case "SetClipRange":
        if (!isId((cmd as { readonly segmentId?: unknown }).segmentId))
          return { code: "INVALID_COMMAND", message: "segmentId is malformed.", commandIndex: i, path: ["segmentId"] };
        break;
      case "SetCropRect":
        break; // grid/bounds validated by NormCropRectSchema at reduce time
      case "AddCaptionCue":
        break; // validated by CaptionCueSchema at reduce time
      case "DeleteCaptionCue":
      case "UpdateCaptionText":
      case "UpdateCaptionTiming":
      case "SetCaptionCueStyle":
      case "SetCueDirection":
        if (!isId((cmd as { readonly cueId?: unknown }).cueId))
          return { code: "INVALID_COMMAND", message: "cueId is malformed.", commandIndex: i, path: ["cueId"] };
        break;
      case "SetAudioGain":
        if (typeof (cmd as { readonly muted?: unknown }).muted !== "boolean")
          return { code: "INVALID_COMMAND", message: "muted must be a boolean.", commandIndex: i, path: ["muted"] };
        break;
      case "SetOutputProfile":
        if (!isId((cmd as { readonly profileId?: unknown }).profileId))
          return { code: "INVALID_COMMAND", message: "profileId is malformed.", commandIndex: i, path: ["profileId"] };
        break;
      default:
        return { code: "INVALID_COMMAND", message: "Unknown command type.", commandIndex: i };
    }
  }
  return null;
}

function isId(v: unknown): v is string {
  return typeof v === "string" && Id.safeParse(v).success;
}
