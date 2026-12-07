/**
 * ASS serializer (v2.2 §10.3) — pure module (PROP-01).
 *
 * `writeAss(cues, styles, profile)` produces the server-generated subtitle file
 * that the renderer burns in. Caption text never reaches `argv` (§9.1 rule 3):
 * this string is the only place user text is materialised, so everything here
 * is about making that materialisation inert (I-27, `CP-21`, `M-09`).
 *
 * Verified behaviour of libass 0.17.5 in `spikeclip-base:ci` (probes recorded in
 * `TEST-RESULTS.md` / `M1-07`):
 *
 * - `MarginV` is honoured for `\an2` (`y = playResY − MarginV`) and `\an8`
 *   (`y = MarginV`) but is **ignored entirely for `\an5`** — both `MarginV=0`
 *   and `MarginV=200` rendered byte-identical frames at the frame centre.
 *   `center` alignment therefore positions with a server-generated `{\pos}`
 *   override; the probe also proved `{\pos}` keeps margin-based wrapping intact
 *   (identical line widths with and without it).
 * - Margins derived from `profile.safeArea.caption` keep both English and Arabic
 *   line boxes inside the caption safe area (measured spans 74..1005 of 65..1015).
 * - Cue `direction` (D7) produces **no** byte difference: leading RLM/LRM marks
 *   were probed and rendered byte-identical frames, so libass derives paragraph
 *   direction from the text itself. v1 styles are centre-only, so alignment is
 *   direction-independent as well. `direction` remains schema- and
 *   adapter-enforced (there is no `"auto"` value; `MISSING_DIRECTION` is
 *   rejected in M1-04) — the renderer never *guesses*, it simply has nothing
 *   left to decide. See `TEST-CAPTIONS-DIRECTION`.
 */
import { Id, type CaptionCue, type CaptionStyle } from "../schema";
import type { RenderProfile } from "../profiles";
import { resolveFont } from "./fonts";

/** §10.3.2 — the v1 ASS design space. Equals the `vertical-1080x1920` frame. */
export const PLAY_RES_X = 1080;
export const PLAY_RES_Y = 1920;

/** ASS hard line break. Never produced from user text — see `escapeAssText`. */
const ASS_LINE_BREAK = "\\N";

export const ASS_STYLE_FORMAT =
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";

export const ASS_EVENT_FORMAT =
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";

/** §10.3.4 — document alignment → ASS numpad alignment code. */
const ASS_ALIGNMENT = {
  "bottom-center": 2,
  center: 5,
  "top-center": 8,
} as const satisfies Readonly<Record<CaptionStyle["alignment"], 2 | 5 | 8>>;

/** Raised when the document cannot be serialised. Fail closed; never emitted. */
export class AssSerializationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "AssSerializationError";
  }
}

interface CaptionLayout {
  readonly marginL: number;
  readonly marginR: number;
  readonly marginVBottom: number;
  readonly marginVTop: number;
  readonly posX: number;
  readonly posY: number;
}

// ── §10.3.2 geometry ─────────────────────────────────────────────────────────

/**
 * Output px → ASS script units, applied to **every** script-unit value (font
 * size, outline width, margins, `\pos`) so the conversion stays consistent.
 *
 * For the only published profile `profile.height === PLAY_RES_Y`, so the factor
 * is exactly 1; the ratio is kept explicit rather than hard-wiring identity so a
 * future profile cannot silently scale one value and not another.
 */
function toScriptUnits(px: number, profile: RenderProfile): number {
  return Math.round(px * (PLAY_RES_Y / profile.height));
}

/**
 * Margins and anchors derived from `profile.safeArea.caption`.
 *
 * Margins are rounded **outward** (`ceil`) so the text box can never extend
 * past the safe-area edge; the centre anchor is rounded to the nearest unit.
 * For `vertical-1080x1920` v1 (`x 0.06, y 0.64, w 0.88, h 0.28`) this yields
 * `marginL 65`, `marginR 65`, `marginVBottom 154`, `marginVTop 1229`,
 * `pos 540,1498`.
 */
function captionLayout(profile: RenderProfile): CaptionLayout {
  const a = profile.safeArea.caption;
  return {
    marginL: Math.ceil(a.x * PLAY_RES_X),
    marginR: Math.ceil((1 - a.x - a.width) * PLAY_RES_X),
    marginVBottom: Math.ceil((1 - a.y - a.height) * PLAY_RES_Y),
    marginVTop: Math.ceil(a.y * PLAY_RES_Y),
    posX: Math.round((a.x + a.width / 2) * PLAY_RES_X),
    posY: Math.round((a.y + a.height / 2) * PLAY_RES_Y),
  };
}

// ── §10.3.4 scalars ──────────────────────────────────────────────────────────

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** `#RRGGBB` → `&HBBGGRR&` (ASS stores colours blue-first). */
function assColor(hex: string): string {
  if (!/^#[0-9A-F]{6}$/u.test(hex)) {
    throw new AssSerializationError("Caption colour is malformed.");
  }
  return `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`;
}

/**
 * Cue ms → `H:MM:SS.CC`.
 *
 * `floor` for the start and `ceil` for the end, mirroring §3 frame
 * quantization: a cue that is non-empty in ms can never collapse to zero
 * duration in centiseconds.
 */
function assTime(ms: number, edge: "floor" | "ceil"): string {
  const centis = edge === "floor" ? Math.floor(ms / 10) : Math.ceil(ms / 10);
  const hours = Math.floor(centis / 360000);
  const minutes = Math.floor((centis % 360000) / 6000);
  const seconds = Math.floor((centis % 6000) / 100);
  const centisRemainder = centis % 100;
  return `${hours}:${pad2(minutes)}:${pad2(seconds)}.${pad2(centisRemainder)}`;
}

/** §8.1 duration policy: clamp into `[0, maxDurationMs]`, never truncate a cue. */
function clampMs(ms: number, maxMs: number): number {
  if (!Number.isFinite(ms)) {
    throw new AssSerializationError("Caption timing is not a finite number.");
  }
  const truncated = Math.trunc(ms);
  if (truncated < 0) return 0;
  return truncated > maxMs ? maxMs : truncated;
}

// ── §10.3.1 escaping (I-27, `CP-21`, `M-09`) ─────────────────────────────────

function isStrippableControl(code: number): boolean {
  if (code === 0x0d || code === 0x0a) return false; // handled as a line break
  if (code <= 0x1f) return true; // C0
  if (code >= 0x7f && code <= 0x9f) return true; // DEL + C1
  return false;
}

/**
 * Make arbitrary caption text inert inside an ASS `Text` field.
 *
 * Single pass, so ordering cannot be gotten wrong:
 *
 * 1. CR, LF, CRLF, U+2028, U+2029 → `\N` (a *real* line break in the source).
 * 2. remaining control characters stripped (`\t` included — not caption content).
 * 3. `\` → `\\`, `{` → `\{`, `}` → `\}`.
 *
 * Because step 1 runs before step 3, the backslashes this function *introduces*
 * are never escaped, while every backslash that came from the user is. A literal
 * `\N` becomes `\\N` and renders as `\N`; `{\an1}`, `{\p1}…{\p0}` and
 * `\pos(x,y)` all become visible text rather than overrides (I-27).
 *
 * `Cf` characters (ZWJ/ZWNJ) are deliberately preserved — PROP-08 requires them
 * to survive through NFC.
 */
function escapeAssText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0d) {
      if (text.charCodeAt(i + 1) === 0x0a) i++;
      out += ASS_LINE_BREAK;
      continue;
    }
    if (code === 0x0a || code === 0x2028 || code === 0x2029) {
      out += ASS_LINE_BREAK;
      continue;
    }
    if (isStrippableControl(code)) continue;
    const ch = text[i];
    if (ch === "\\") {
      out += "\\\\";
      continue;
    }
    if (ch === "{") {
      out += "\\{";
      continue;
    }
    if (ch === "}") {
      out += "\\}";
      continue;
    }
    out += ch;
  }
  return out;
}

function hardSplit(line: string, max: number): string[] {
  const points = Array.from(line);
  const out: string[] = [];
  for (let i = 0; i < points.length; i += max) {
    out.push(points.slice(i, i + max).join(""));
  }
  return out;
}

/**
 * Greedy word wrap at `maxLineChars`, counted in **code points** (so astral
 * characters count once) with a hard split as the fallback for a single token
 * longer than the limit.
 *
 * Runs on *raw* text, before escaping, so an escape sequence can never be split
 * across two lines. libass then re-wraps any line that is physically too wide
 * for the safe-area margins — both limits hold, since neither wrapping pass can
 * produce a line longer than the other pass's limit.
 */
function wrapCaptionText(text: string, maxLineChars: number): string[] {
  const limit = maxLineChars < 1 ? 1 : maxLineChars;
  const paragraphs = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/u).filter((w) => w.length > 0);
    if (words.length === 0) {
      lines.push(""); // preserve the explicit break
      continue;
    }
    let current = "";
    for (const word of words) {
      const currentLen = Array.from(current).length;
      const wordLen = Array.from(word).length;
      if (currentLen === 0) {
        current = word;
      } else if (currentLen + 1 + wordLen <= limit) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current !== "") lines.push(current);
  }
  const out: string[] = [];
  for (const line of lines) {
    if (Array.from(line).length > limit) out.push(...hardSplit(line, limit));
    else out.push(line);
  }
  return out;
}

// ── §10.3 serializer ─────────────────────────────────────────────────────────

function requirePositiveInt(value: number, message: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new AssSerializationError(message);
  }
  return value;
}

function requireNonNegativeInt(value: number, message: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new AssSerializationError(message);
  }
  return value;
}

function styleLine(style: CaptionStyle, profile: RenderProfile, layout: CaptionLayout): string {
  const font = resolveFont(style.fontFamilyKey);
  const fontSize = toScriptUnits(requirePositiveInt(style.fontSizePx, "Caption font size is invalid."), profile);
  const outline = toScriptUnits(
    requireNonNegativeInt(style.outlineWidthPx, "Caption outline width is invalid."),
    profile,
  );
  const alignment = ASS_ALIGNMENT[style.alignment];
  // `MarginV` is only meaningful for `\an2`/`\an8`; `\an5` ignores it (see header).
  const marginV = alignment === 2 ? layout.marginVBottom : alignment === 8 ? layout.marginVTop : 0;

  return [
    style.id,
    font.family,
    String(fontSize),
    assColor(style.primaryColor),
    assColor(style.primaryColor), // SecondaryColour — unused with BorderStyle 1
    assColor(style.outlineColor),
    assColor(style.outlineColor), // BackColour — unused: Shadow 0, BorderStyle 1
    style.bold ? "-1" : "0",
    style.italic ? "-1" : "0",
    "0", // Underline
    "0", // StrikeOut
    "100", // ScaleX
    "100", // ScaleY
    "0", // Spacing
    "0", // Angle
    "1", // BorderStyle
    String(outline),
    "0", // Shadow
    String(alignment),
    String(layout.marginL),
    String(layout.marginR),
    String(marginV),
    "1", // Encoding
  ].join(",");
}

function dialogueLine(cue: CaptionCue, style: CaptionStyle, profile: RenderProfile, layout: CaptionLayout): string {
  const maxLineChars = requirePositiveInt(style.maxLineChars, "Caption wrap width is invalid.");
  const start = clampMs(cue.startMs, profile.maxDurationMs);
  const end = clampMs(cue.endMs, profile.maxDurationMs);

  const wrapped = wrapCaptionText(cue.text, maxLineChars)
    .map(escapeAssText)
    .join(ASS_LINE_BREAK);

  // `{\pos}` is server-generated and placed before the escaped text, so it can
  // never collide with (or be escaped by) user content.
  const anchor = style.alignment === "center" ? `{\\pos(${layout.posX},${layout.posY})}` : "";
  const text = `${anchor}${wrapped}`;

  return [
    "0",
    assTime(start, "floor"),
    assTime(end, "ceil"),
    style.id,
    "", // Name
    "0", // MarginL — inherit from the Style
    "0", // MarginR
    "0", // MarginV
    "", // Effect
    text,
  ].join(",");
}

/**
 * §10.3 — `writeAss(cues, styles, profile) → ASS`.
 *
 * Deterministic: fixed field order, `\n` line endings, no timestamps, no
 * randomness. Two calls over equal input produce byte-identical output, which
 * is what the golden tests assert.
 *
 * Throws `AssSerializationError` for input the document schema should already
 * have rejected (unresolvable style reference, malformed colour, non-integer
 * size, a design space other than 1080×1920). The caller treats a throw as a
 * failure and never spawns a renderer with a partially written file.
 */
export function writeAss(
  cues: readonly CaptionCue[],
  styles: readonly CaptionStyle[],
  profile: RenderProfile,
): string {
  if (profile.width !== PLAY_RES_X || profile.height !== PLAY_RES_Y) {
    throw new AssSerializationError("Caption design space is unsupported.");
  }

  const styleById = new Map<string, CaptionStyle>();
  for (const style of styles) {
    if (!Id.safeParse(style.id).success) {
      throw new AssSerializationError("Caption style ID is invalid.");
    }
    if (styleById.has(style.id)) {
      throw new AssSerializationError("Caption style IDs must be unique.");
    }
    // Fail closed on an unknown font key before any output is assembled.
    resolveFont(style.fontFamilyKey);
    styleById.set(style.id, style);
  }

  const layout = captionLayout(profile);
  const lines: string[] = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${PLAY_RES_X}`,
    `PlayResY: ${PLAY_RES_Y}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    ASS_STYLE_FORMAT,
  ];
  for (const style of styles) lines.push(`Style: ${styleLine(style, profile, layout)}`);
  lines.push("", "[Events]", ASS_EVENT_FORMAT);
  for (const cue of cues) {
    const style = styleById.get(cue.styleId);
    if (style === undefined) {
      throw new AssSerializationError("Caption cue style does not resolve.");
    }
    lines.push(`Dialogue: ${dialogueLine(cue, style, profile, layout)}`);
  }
  return `${lines.join("\n")}\n`;
}
