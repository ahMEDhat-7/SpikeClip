/**
 * S-D D1 — M5 QA media analysis (`EDIT-DOCUMENT.md` §12.2 residual,
 * `PIPELINE-SPECIFICATION.md` §14; the FR-016 delta B-12/P-04 closes here).
 *
 * Every ffmpeg invocation uses a fixed, typed argv (never a shell string,
 * AGENTS.md) and every parser is fail-soft: an unparseable or failed
 * analysis yields `null`/`ok: false` and the caller marks the check `warn`
 * ("cannot measure") — a media-analysis problem can never fail a render
 * that the M1 gate verified (M-15: error strings are fixed literals, no
 * paths/stderr/argv leakage).
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Tolerated black/frozen time at the very start/end (fade in/out). */
export const EDGE_TOLERANCE_SEC = 0.25;
/** Beyond this share of the duration a black/frozen run is blocking. */
export const SEVERE_RATIO = 0.2;
/** Sample peak at/above this counts as (near-)full-scale clipping. */
export const CLIP_PEAK_DB = -0.1;
/** Integrated-loudness acceptance window (LUFS, speech-forward shorts). */
export const LOUDNESS_MIN_LUFS = -24;
export const LOUDNESS_MAX_LUFS = -9;
/** A signal at/below this peak is silence — loudness is not measurable. */
export const SILENCE_PEAK_DB = -60;
/** A/V sync tolerance: two frame periods (AAC priming ≈ 21 ms fits). */
export const AV_SYNC_FRAMES = 2;

export interface BlackSegment {
  readonly startSec: number;
  readonly endSec: number;
}

export interface M5Analysis {
  readonly blackSegments: readonly BlackSegment[];
  readonly freezeSegments: readonly BlackSegment[];
  readonly maxVolumeDb: number | null;
  readonly meanVolumeDb: number | null;
  /** EBU R128 integrated loudness (`loudnorm` `input_i`). */
  readonly integratedLufs: number | null;
}

export interface M5AnalysisResult {
  readonly ok: boolean;
  /** Fixed literal only — never raw stderr/argv (M-15). */
  readonly error: string | null;
  readonly value: M5Analysis | null;
}

const ANALYSIS_TIMEOUT_ERROR = "media analysis timed out";
const ANALYSIS_FAILED_ERROR = "media analysis failed";

/* ── Parsers (pure; exported for unit tests) ──────────────────────────────── */

function parseFinite(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : null;
}

/** `blackdetect` stderr → segments (`black_start:X black_end:Y …`). */
export function parseBlackdetect(stderr: string): BlackSegment[] {
  const segments: BlackSegment[] = [];
  const pattern = /black_start:([0-9.]+)\s+black_end:([0-9.]+)/g;
  for (const match of stderr.matchAll(pattern)) {
    const startSec = parseFinite(match[1]);
    const endSec = parseFinite(match[2]);
    if (startSec !== null && endSec !== null && endSec > startSec) {
      segments.push({ startSec, endSec });
    }
  }
  return segments;
}

/**
 * `freezedetect` stderr → segments. Prints
 * `lavfi.freezedetect.freeze_start/end/duration` triples; a freeze still
 * open at EOF has no end line — the caller's `durationSec` closes it.
 */
export function parseFreezedetect(stderr: string, durationSec: number): BlackSegment[] {
  const segments: BlackSegment[] = [];
  const starts = [...stderr.matchAll(/freeze_start:\s*([0-9.]+)/g)];
  const ends = [...stderr.matchAll(/freeze_end:\s*([0-9.]+)/g)].map((m) =>
    parseFinite(m[1]),
  );
  let endIndex = 0;
  for (const match of starts) {
    const startSec = parseFinite(match[1]);
    if (startSec === null) continue;
    let endSec: number | null = null;
    // Pair each start with the next end that is strictly later.
    while (endIndex < ends.length) {
      const candidate = ends[endIndex];
      endIndex += 1;
      if (candidate !== null && candidate > startSec) {
        endSec = candidate;
        break;
      }
    }
    if (endSec === null && durationSec > startSec) endSec = durationSec;
    if (endSec !== null && endSec > startSec) segments.push({ startSec, endSec });
  }
  return segments;
}

/** `volumedetect` stderr → mean/max dBFS (null when absent). */
export function parseVolumedetect(stderr: string): {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
} {
  const mean = /mean_volume:\s*(-?[0-9.]+)\s*dB/i.exec(stderr);
  const max = /max_volume:\s*(-?[0-9.]+)\s*dB/i.exec(stderr);
  return { meanVolumeDb: parseFinite(mean?.[1]), maxVolumeDb: parseFinite(max?.[1]) };
}

/** `loudnorm=print_format=json` stderr → integrated loudness (LUFS). */
export function parseLoudnorm(stderr: string): number | null {
  const start = stderr.lastIndexOf("{");
  const end = stderr.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(stderr.slice(start, end + 1));
    if (typeof parsed !== "object" || parsed === null) return null;
    const inputI = (parsed as { input_i?: unknown }).input_i;
    if (typeof inputI !== "string") return null;
    const value = Number.parseFloat(inputI);
    // loudnorm reports "-70.00"/"inf" for digital silence — treat as null
    // (the SILENT branch of LOUDNESS handles it from volumedetect).
    return Number.isFinite(value) && value > -70 ? value : null;
  } catch {
    return null;
  }
}

/* ── Classifiers (pure; warn/fail thresholds per the spec table) ──────────── */

export type M5Verdict = "pass" | "warn" | "fail";

/**
 * Black/frozen share of the duration after dropping time inside the first/
 * last `EDGE_TOLERANCE_SEC` (fades). >20 % ⇒ fail; any remainder ⇒ warn.
 */
export function classifyTimedSegments(
  segments: readonly BlackSegment[],
  durationSec: number,
): M5Verdict {
  if (!(durationSec > 0)) return "warn";
  let effective = 0;
  for (const segment of segments) {
    const start = Math.max(segment.startSec, EDGE_TOLERANCE_SEC);
    const end = Math.min(segment.endSec, durationSec - EDGE_TOLERANCE_SEC);
    if (end > start) effective += end - start;
  }
  if (effective <= 0) return "pass";
  return effective / durationSec > SEVERE_RATIO ? "fail" : "warn";
}

/** Loudness window: silence passes trivially; out-of-window ⇒ warn. */
export function classifyLoudness(
  maxVolumeDb: number | null,
  integratedLufs: number | null,
): M5Verdict {
  if (maxVolumeDb !== null && maxVolumeDb <= SILENCE_PEAK_DB) return "pass";
  if (integratedLufs === null) return "warn";
  if (integratedLufs < LOUDNESS_MIN_LUFS || integratedLufs > LOUDNESS_MAX_LUFS) {
    return "warn";
  }
  return "pass";
}

/**
 * A/V sync from stream start times (seconds, ffprobe) vs a two-frame
 * budget. Missing values cannot be measured ⇒ warn (never a silent pass).
 */
export function classifyAvSync(
  videoStartSec: number | null,
  audioStartSec: number | null,
  fps: number,
): { verdict: M5Verdict; deltaMs: number | null } {
  if (videoStartSec === null || audioStartSec === null || !(fps > 0)) {
    return { verdict: "warn", deltaMs: null };
  }
  const deltaMs = Math.abs(videoStartSec - audioStartSec) * 1000;
  const budgetMs = (AV_SYNC_FRAMES * 1000) / fps;
  return { verdict: deltaMs <= budgetMs ? "pass" : "fail", deltaMs };
}

/** Caption-band white-pixel coverage window (warn-only legibility proxy). */
export function classifyCaptionBand(coverage: number): M5Verdict {
  if (coverage < 0.0002) return "warn"; // < 0.02 % — no glyphs detected
  if (coverage > 0.6) return "warn"; // > 60 % — region saturated/overflowing
  return "pass";
}

/**
 * Dice coefficient over character bigrams — the OCR-vs-expected similarity
 * (≥ 0.5 passes). Normalizes case/whitespace/punctuation; Arabic letters
 * survive normalization so Arabic cues compare correctly.
 */
export function ocrSimilarity(expected: string, observed: string): number {
  const normalize = (raw: string): string =>
    raw
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  const a = normalize(expected);
  const b = normalize(observed);
  if (a.length < 2 || b.length < 2) return a === b && a.length > 0 ? 1 : 0;
  const bigrams = (text: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (let i = 0; i < text.length - 1; i += 1) {
      const gram = text.slice(i, i + 2);
      map.set(gram, (map.get(gram) ?? 0) + 1);
    }
    return map;
  };
  const gramsA = bigrams(a);
  const gramsB = bigrams(b);
  let overlap = 0;
  for (const [gram, count] of gramsA) {
    const other = gramsB.get(gram);
    if (other !== undefined) overlap += Math.min(count, other);
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

/* ── ffmpeg runners (typed argv; fixed literals only) ─────────────────────── */

/**
 * One pass over the render: `blackdetect,freezedetect` on video,
 * `volumedetect,loudnorm` on audio, decoded to the null sink.
 */
export async function analyzeM5(
  ffmpegPath: string,
  outputPath: string,
  durationSec: number,
  timeoutMs: number,
): Promise<M5AnalysisResult> {
  try {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-nostats",
        "-i", outputPath,
        "-vf", "blackdetect=d=0.1:pix_th=0.10,freezedetect=n=-60dB:d=0.5",
        "-af", "volumedetect,loudnorm=print_format=json",
        "-f", "null", "-",
      ],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
    );
    const text = stderr ?? "";
    const volumes = parseVolumedetect(text);
    return {
      ok: true,
      error: null,
      value: {
        blackSegments: parseBlackdetect(text),
        freezeSegments: parseFreezedetect(text, durationSec),
        maxVolumeDb: volumes.maxVolumeDb,
        meanVolumeDb: volumes.meanVolumeDb,
        integratedLufs: parseLoudnorm(text),
      },
    };
  } catch (error) {
    const timedOut =
      typeof error === "object" && error !== null && "killed" in error
        ? (error as { killed?: boolean }).killed === true
        : false;
    return {
      ok: false,
      error: timedOut ? ANALYSIS_TIMEOUT_ERROR : ANALYSIS_FAILED_ERROR,
      value: null,
    };
  }
}

export interface CaptionBand {
  readonly width: number;
  readonly height: number;
  /** Raw 8-bit gray pixels, `width * height` bytes. */
  readonly pixels: Uint8Array;
}

/**
 * Extract one gray frame at `sampleTimeSec` cropped to the caption band
 * (`crop=W:H:X:Y`, integers computed server-side from the profile safe
 * area — never user text). Returns null when the frame cannot be read.
 */
export async function extractCaptionBand(
  ffmpegPath: string,
  outputPath: string,
  sampleTimeSec: number,
  crop: { width: number; height: number; x: number; y: number },
  timeoutMs: number,
): Promise<CaptionBand | null> {
  if (crop.width < 1 || crop.height < 1) return null;
  try {
    const { stdout } = await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-v", "error",
        "-ss", sampleTimeSec.toFixed(3),
        "-i", outputPath,
        "-frames:v", "1",
        "-vf", `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
        "-pix_fmt", "gray",
        "-f", "rawvideo", "-",
      ],
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, encoding: "buffer" },
    );
    if (stdout.length !== crop.width * crop.height) return null;
    return { width: crop.width, height: crop.height, pixels: new Uint8Array(stdout) };
  } catch {
    return null;
  }
}

/** Fraction of pixels at/above `INK_LUMA` (white-ish glyph pixels). */
export const INK_LUMA = 230;

export function captionBandCoverage(band: CaptionBand): number {
  let ink = 0;
  for (const pixel of band.pixels) {
    if (pixel >= INK_LUMA) ink += 1;
  }
  return ink / band.pixels.length;
}

/* ── OCR legibility (conditional check — engine configured via OCR_PATH) ──── */

export const OCR_SIMILARITY_THRESHOLD = 0.5;

export interface OcrResult {
  readonly verdict: M5Verdict;
  /** Sanitized numbers only (M-15) — never OCR raw output or paths. */
  readonly observed: string;
}

/**
 * Render the caption band as a PNG in a private temp dir, OCR it with the
 * configured engine (`ocrPath image stdout`, typed argv), and compare the
 * normalized text against the expected cue text (Dice ≥ 0.5 passes).
 * Any failure ⇒ `warn` (cannot measure) — OCR never blocks a render.
 */
export async function runOcrCheck(
  ocrPath: string,
  ffmpegPath: string,
  outputPath: string,
  sampleTimeSec: number,
  crop: { width: number; height: number; x: number; y: number },
  expectedText: string,
  ocrLang: string,
  timeoutMs: number,
): Promise<OcrResult> {
  const dir = await mkdtemp("/tmp/spikeclips-qa-ocr-");
  try {
    const pngPath = join(dir, "band.png");
    await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-v", "error",
        "-ss", sampleTimeSec.toFixed(3),
        "-i", outputPath,
        "-frames:v", "1",
        "-vf", `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
        "-y", pngPath,
      ],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
    );
    const { stdout } = await execFileAsync(
      ocrPath,
      [pngPath, "stdout", "-l", ocrLang],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
    );
    const similarity = ocrSimilarity(expectedText, stdout);
    const observed = `similarity ${similarity.toFixed(2)}`;
    return {
      verdict: similarity >= OCR_SIMILARITY_THRESHOLD ? "pass" : "warn",
      observed,
    };
  } catch {
    return { verdict: "warn", observed: "ocr unavailable" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
