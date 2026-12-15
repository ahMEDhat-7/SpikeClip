/**
 * B2 — legacy caption serialization for libass.
 *
 * Why this exists: the legacy caption path renders through ffmpeg's
 * `drawtext`, which **cannot render Arabic correctly** on the supported
 * build. Probes (recorded in `docs/VIDEO-ENGINE.md`) show that
 * `text_shaping=1` connects the letters but draws them in logical (LTR)
 * order, while `text_shaping=0` keeps the visual RTL order but isolates every
 * letter — the two requirements are mutually exclusive there. libass performs
 * bidi reordering *and* harfbuzz shaping, so RTL captions are serialized to
 * ASS and rendered with the bundled Noto Sans Arabic through `fontsdir`.
 *
 * Pure module (no filesystem, network or process access): it only builds a
 * string. The caller writes it to a temp file and runs ffmpeg's `ass` filter.
 *
 * Scope note: this is the *legacy* `CaptionOverlay` shape. The v1 render path
 * has its own ASS writer (`shared/edit-document/captions/ass.ts`) driven by
 * `CaptionTrack`; the two are intentionally independent — the legacy path is
 * being strangled, not extended.
 */
import { FONT_REGISTRY, isArabicText, wrapCaptionLines, type FontFamilyKey } from "@spikeclip/shared";
import type { CaptionOverlay } from "../../domain/services/video-processor";

/** PlayRes used for the legacy ASS pass; libass scales it to the video size. */
export const ASS_PLAY_RES_X = 1080;
export const ASS_PLAY_RES_Y = 1920;
/** Default frames-per-second assumption, matching the legacy drawtext path. */
export const ASS_DEFAULT_FPS = 30;
/** Fade in/out duration (ms) applied to captions whose animation is "fade". */
export const ASS_FADE_MS = 200;

const ASS_STYLE_FORMAT =
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";
const ASS_EVENT_FORMAT =
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";

/**
 * Map a legacy caption onto a bundled font family. Arabic text must use the
 * Arabic-capable bundled face; every other caption uses Inter, so a mixed
 * Arabic/Latin document never falls back to a face that cannot shape Arabic.
 */
export function legacyFontFamilyKey(text: string, font?: string): FontFamilyKey {
  if (isArabicText(text)) return "noto-sans-arabic";
  return font === "noto-arabic" || font === "noto-naskh" || font === "noto-kufi"
    ? "noto-sans-arabic"
    : "inter";
}

/** `H:MM:SS.cc` (ASS dialogue time), from seconds. */
export function assTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const centis = Math.round((clamped - Math.floor(clamped)) * 100);
  const paddedCentis = centis === 100 ? 99 : centis;
  return `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}.${paddedCentis
    .toString()
    .padStart(2, "0")}`;
}

/** `#RRGGBB` → ASS `&HBBGGRR&`. */
export function assColor(hex: string): string {
  const match = /^#?([0-9A-Fa-f]{6})$/.exec(hex.trim());
  if (!match) return "&HFFFFFF&";
  const value = match[1];
  const r = value.slice(0, 2);
  const g = value.slice(2, 4);
  const b = value.slice(4, 6);
  return `&H${b}${g}${r}&`.toUpperCase();
}

/** Escape ASS text: backslashes/braces are literal, newlines become `\N`. */
export function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, "\\N");
}

/** Character budget for wrapping at a given font size and canvas width. */
export function assLineBudget(fontSizePx: number, playResX: number = ASS_PLAY_RES_X): number {
  const budget = Math.round(playResX / Math.max(1, fontSizePx) / 0.55);
  return Math.min(64, Math.max(8, budget));
}

interface AssPosition {
  readonly alignment: number;
  readonly marginV: number;
  readonly posOverride: string | null;
}

/** Map the legacy position/x/y onto an ASS alignment + optional `\pos`. */
export function assPosition(cap: CaptionOverlay): AssPosition {
  if (cap.x !== undefined && cap.x !== null && cap.y !== undefined && cap.y !== null) {
    const x = Math.round((cap.x / 100) * ASS_PLAY_RES_X);
    const y = Math.round((cap.y / 100) * ASS_PLAY_RES_Y);
    return { alignment: 5, marginV: 0, posOverride: `\\pos(${x},${y})` };
  }
  switch (cap.position) {
    case "top":
      return { alignment: 8, marginV: Math.round(ASS_PLAY_RES_Y * 0.1), posOverride: null };
    case "bottom":
      return { alignment: 2, marginV: Math.round(ASS_PLAY_RES_Y * 0.15), posOverride: null };
    default:
      return { alignment: 5, marginV: 0, posOverride: null };
  }
}

interface AssStyle {
  readonly name: string;
  readonly fontFamilyKey: FontFamilyKey;
  readonly fontSize: number;
  readonly primary: string;
  readonly outlineColour: string;
  readonly backColour: string;
  readonly outlineWidth: number;
  readonly borderStyle: number;
  readonly alignment: number;
  readonly marginV: number;
}

function styleSignature(style: AssStyle): string {
  return [
    style.fontFamilyKey,
    style.fontSize,
    style.primary,
    style.outlineColour,
    style.backColour,
    style.outlineWidth,
    style.borderStyle,
    style.alignment,
    style.marginV,
  ].join("|");
}

function styleLine(style: AssStyle): string {
  const family = FONT_REGISTRY[style.fontFamilyKey].family;
  return [
    `Style: ${style.name}`,
    family,
    style.fontSize,
    style.primary,
    style.primary,
    style.outlineColour,
    style.backColour,
    "-1",
    "0",
    "0",
    "0",
    "100",
    "100",
    "0",
    "0",
    style.borderStyle,
    style.outlineWidth,
    "0",
    style.alignment,
    "10",
    "10",
    style.marginV,
    "1",
  ].join(",");
}

function buildStyle(cap: CaptionOverlay, position: AssPosition): AssStyle {
  const fontSize = Math.max(8, Math.round(cap.size * 0.5));
  const primary = assColor(cap.color ?? "#FFFFFF");
  const opacity = cap.opacity !== undefined && cap.opacity < 1 ? cap.opacity : 1;
  const alphaByte = Math.round((1 - opacity) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  const primaryWithAlpha = opacity < 1 ? `&H${alphaByte}${primary.slice(2, 8)}` : primary;
  const backgroundEnabled = Boolean(cap.backgroundEnabled && cap.backgroundColor);
  return {
    name: "Default",
    fontFamilyKey: legacyFontFamilyKey(cap.text, cap.font),
    fontSize,
    primary: primaryWithAlpha,
    outlineColour: assColor("#000000"),
    backColour: backgroundEnabled ? assColor(cap.backgroundColor ?? "#000000") : "&H00000000",
    outlineWidth: Math.max(0, Math.round(cap.strokeWidth ?? 0)),
    borderStyle: backgroundEnabled ? 3 : 1,
    alignment: position.alignment,
    marginV: position.marginV,
  };
}

export interface AssBuildOptions {
  readonly fps?: number;
  readonly playResX?: number;
  readonly playResY?: number;
}

/**
 * Serialize legacy captions to a complete ASS subtitle document.
 *
 * Every caption becomes one dialogue event whose text is word-wrapped at a
 * size-derived budget, so long lines never run off-frame. `fade` animations
 * map to `{\fad}`; `pop`/`slide` are rendered static (the drawtext path keeps
 * full animation support for LTR-only documents — see `ffmpeg.service.ts`).
 */
export function buildAssSubtitles(
  captions: readonly CaptionOverlay[],
  options: AssBuildOptions = {},
): string {
  const fps = options.fps ?? ASS_DEFAULT_FPS;
  const playResX = options.playResX ?? ASS_PLAY_RES_X;
  const playResY = options.playResY ?? ASS_PLAY_RES_Y;

  const usable = captions.filter((cap) => cap.text.trim().length > 0);
  const styles: AssStyle[] = [];
  const events: string[] = [];

  for (const cap of usable) {
    const position = assPosition(cap);
    const style = buildStyle(cap, position);
    const signature = styleSignature(style);
    let styleName = styles.findIndex((s) => styleSignature(s) === signature);
    if (styleName === -1) {
      styleName = styles.length;
      styles.push(style);
    }

    const startSec = (cap.startFrame ?? 0) / fps;
    const endSec = (cap.endFrame ?? Math.round(30 * fps)) / fps;
    const lines = wrapCaptionLines(cap.text, assLineBudget(style.fontSize, playResX));
    const text = escapeAssText(lines.join("\n"));
    const fade = cap.animation === "fade" ? `{\\fad(${ASS_FADE_MS},${ASS_FADE_MS})}` : "";
    const pos = position.posOverride ? `{${position.posOverride}}` : "";

    events.push(
      [
        "Dialogue: 0",
        assTime(startSec),
        assTime(Math.max(startSec + 0.01, endSec)),
        `Style${styleName}`,
        "",
        "0",
        "0",
        "0",
        "",
        `${fade}${pos}${text}`,
      ].join(","),
    );
  }

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    ASS_STYLE_FORMAT,
    ...styles.map((s, i) => styleLine({ ...s, name: `Style${i}` })),
    "",
    "[Events]",
    ASS_EVENT_FORMAT,
    ...events,
    "",
  ];

  return header.join("\n");
}
