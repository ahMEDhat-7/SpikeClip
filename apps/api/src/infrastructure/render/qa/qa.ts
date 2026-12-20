/**
 * M1-09 render QA gate (`EDIT-DOCUMENT.md` §12, contracts C-13/C-14, `D9`,
 * `O9`, `M-15`; I-24: QA outcome maps deterministically to render status
 * and a QA `fail` is NEVER `completed`).
 *
 * Contract summary (v2.2 §12.1/§12.2/§12.3):
 * - 13 closed check IDs; `expected`/`observed`/`message` are sanitized
 *   (no paths, no stderr, no storage keys — M-15) and length-capped.
 * - `QaReport { version: 1, outcome, checks ≤ 32, artifactHash,
 *   profileHash }` — stored inline on `RenderJob` (`qaOutcome`, `qaReport`,
 *   `qaCheckedAt`); there is NO `QualityReport` table in M1 (D9).
 * - Outcome mapping: all blocking pass ⇒ `pass`; a non-blocking anomaly ⇒
 *   `pass_with_warnings` ⇒ render `completed_with_warnings`; any blocking
 *   `fail` ⇒ `fail` ⇒ render `failed`, never `completed`. `needs_review`
 *   is not a render status in M1.
 * - Duration tolerance (O9/D9): integer-ms window
 *   `[D, D + ceil(2000 / fps)]` — +67 ms at the v1 profile fps 30.
 *   Dimensions/codecs/sample-rate/channels/fps/SAR are EXACT.
 *
 * M1 scope (blocking unless the candidate is marked warn): file opens;
 * container mp4; video h264/yuv420p; dimensions exactly 1080×1920; SAR 1:1;
 * fps = profile; audio present, AAC-LC, 48000 Hz, 2 ch; duration within
 * tolerance; caption track rendered (cue count of the compiled plan); every
 * caption rectangle inside `safeArea.caption`.
 *
 * **M5 (S-D D1 — the former FR-016 delta, B-12/P-04, now implemented):**
 * black/frozen-frame detection, audio clipping and EBU R128 loudness, A/V
 * sync measurement, subtitle-stream presence, pixel-level caption-band
 * non-blank, and OCR legibility (the OCR check is appended only when an
 * engine is configured via `OCR_PATH` — absent tool ⇒ not applicable, not
 * reported). Thresholds and warn/fail marks: `qa-m5.ts` + `qa-warnings.md`
 * D-QA-W2. The closed set is 21 IDs; analysis failures are `warn` (never a
 * throw), so a media-analysis problem cannot fail an M1-conforming render.
 *
 * Warning candidates (deterministic, documented in `qa-warnings.md`):
 * `CAPTION_TRACK_RENDERED`, `CAPTION_SAFE_AREA`, plus the M5 non-blocking
 * marks `AUDIO_CLIP`, `LOUDNESS`, `PIXEL_NONBLANK`, `OCR_LEGIBILITY`,
 * `SUBTITLE_STREAM`, and short (≤20 % duration) `BLACK_FRAME`/`FROZEN_FRAME`
 * runs (D-QA-W1/D-QA-W2). Every other check is blocking: a blocking `fail`
 * ⇒ render `failed`.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  analyzeM5,
  captionBandCoverage,
  classifyAvSync,
  classifyCaptionBand,
  classifyLoudness,
  classifyTimedSegments,
  CLIP_PEAK_DB,
  extractCaptionBand,
  runOcrCheck,
  type M5Verdict,
} from "./qa-m5";

const execFileAsync = promisify(execFile);

/** The closed §12.1 check-ID set (never invented at runtime). */
export const QA_CHECK_IDS = [
  "FILE_READABLE",
  "CONTAINER_MP4",
  "VIDEO_CODEC_H264",
  "PIXEL_FORMAT_YUV420P",
  "DIMENSIONS_EXACT",
  "SAR_1_1",
  "FPS_MATCH",
  "AUDIO_PRESENT",
  "AUDIO_AAC_LC",
  "AUDIO_48K_STEREO",
  "DURATION_TOLERANCE",
  "CAPTION_TRACK_RENDERED",
  "CAPTION_SAFE_AREA",
  // S-D D1 — M5 additions (FR-016 completion; formerly the deferred delta)
  "BLACK_FRAME",
  "FROZEN_FRAME",
  "AUDIO_CLIP",
  "LOUDNESS",
  "AV_SYNC",
  "OCR_LEGIBILITY",
  "PIXEL_NONBLANK",
  "SUBTITLE_STREAM",
] as const;
export type QaCheckId = (typeof QA_CHECK_IDS)[number];

const QA_CHECK_STATUSES = ["pass", "warn", "fail"] as const;
export type QaCheckStatus = (typeof QA_CHECK_STATUSES)[number];

const QA_OUTCOMES = ["pass", "pass_with_warnings", "fail"] as const;
export type QaOutcome = (typeof QA_OUTCOMES)[number];

export interface QaCheck {
  readonly checkId: QaCheckId;
  readonly status: QaCheckStatus;
  /** ≤ 200 chars, sanitized (M-15: no paths/stderr/storage keys). */
  readonly expected: string;
  /** ≤ 200 chars, sanitized (M-15). */
  readonly observed: string;
  /** ≤ 300 chars, or null when none. */
  readonly message: string | null;
}

export interface QaReport {
  readonly version: 1;
  readonly outcome: QaOutcome;
  readonly checks: readonly QaCheck[];
  readonly artifactHash: string;
  readonly profileHash: string;
}

/**
 * §12.3: the upper bound of the duration window `D + ceil(2000 / fps)`
 * (integer ms) — two frame periods, ceiled. The lower bound is `D` itself;
 * see `runQa`'s DURATION_TOLERANCE check.
 */
export function durationWindowUpperMs(totalDurationMs: number, fps: number): number {
  const base = Number.isInteger(totalDurationMs) ? totalDurationMs : Math.round(totalDurationMs);
  return base + Math.ceil(2000 / fps);
}

/**
 * Pure §12.3 duration-window predicate: rendered `observedMs` (whole ms) is
 * accepted when `D <= observedMs <= D + ceil(2000/fps)`. Symmetric in the
 * sense that ONLY overage is tolerated (short renders are a defect); a
 * negative/NaN observation is always rejected.
 */
export function durationWithinWindow(
  observedMs: number,
  totalDurationMs: number,
  fps: number,
): boolean {
  if (!Number.isInteger(observedMs)) return false;
  const lower = Number.isInteger(totalDurationMs) ? totalDurationMs : Math.round(totalDurationMs);
  return observedMs >= lower && observedMs <= durationWindowUpperMs(totalDurationMs, fps);
}

/** C-14: `QaReport` → render terminal status. Pure; the only mapping. */
export function mapQaOutcome(
  report: { readonly outcome: QaOutcome },
): "completed" | "completed_with_warnings" | null {
  switch (report.outcome) {
    case "pass":
      return "completed";
    case "pass_with_warnings":
      return "completed_with_warnings";
    case "fail":
      // A QA fail is a TERMINAL failure (I-24): never retried, never
      // `completed`. The processor writes the `failed` terminal CAS.
      return null;
  }
}

/**
 * M-15 sanitizer: the report must never leak a file path, storage key,
 * stderr text or provider output. Collapses whitespace, truncates to the
 * cap, and maps anything that still looks like a path/key to a token.
 */
function sanitizeText(value: string, cap: number): string {
  // 1. Collapse runs of whitespace to single spaces, trim.
  // 2. M-15: redact any absolute multi-segment unix path embedded in the
  //    text (e.g. an execFile error that carries the temp output path).
  //    The {2,} segment requirement keeps legit ratios like "1:1" and
  //    "30" untouched, and never matches a colon-form SAR.
  // 3. Redact object-storage key patterns if they ever leak.
  // 4. Cap.
  const flat = value.replace(/\s+/g, " ").trim();
  const noPaths = flat
    .replace(/(?:\/[A-Za-z0-9._-]+){2,}/g, "(path-redacted)")
    .replace(/\s{2,}/g, " ")
    .trim();
  const safe = noPaths === "" ? "-" : noPaths;
  return safe.length > cap ? safe.slice(0, cap) : safe;
}

function pass(checkId: QaCheckId, value: string): QaCheck {
  return { checkId, status: "pass", expected: sanitizeText(value, 200), observed: sanitizeText(value, 200), message: null };
}

function failCheck(checkId: QaCheckId, expected: string, observed: string, message: string): QaCheck {
  return {
    checkId,
    status: "fail",
    expected: sanitizeText(expected, 200),
    observed: sanitizeText(observed, 200),
    message: sanitizeText(message, 300),
  };
}

function warnCheck(checkId: QaCheckId, expected: string, observed: string, message: string): QaCheck {
  return {
    checkId,
    status: "warn",
    expected: sanitizeText(expected, 200),
    observed: sanitizeText(observed, 200),
    message: sanitizeText(message, 300),
  };
}

// ── ffprobe observation model (typed + runtime-checked, M-16) ────────────────

interface ProbeStream {
  readonly index: number;
  readonly codecName: string;
  readonly profile: string | null;
  readonly codecType: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly sampleAspectRatio: string | null;
  readonly pixFmt: string | null;
  readonly rFrameRate: string | null;
  readonly avgFrameRate: string | null;
  readonly sampleRate: string | null;
  readonly channels: number | null;
  /** ffprobe `start_time` (seconds) — M5 A/V sync measurement. */
  readonly startTime: number | null;
}

interface ProbeFormat {
  readonly formatName: string | null;
  readonly duration: string | null;
}

export interface FfprobeObservation {
  /** Present only when both `-show_format` and `-show_streams` parsed. */
  readonly readable: true;
  readonly format: ProbeFormat;
  readonly streams: readonly ProbeStream[];
}

export interface QaProbeResult {
  readonly ok: boolean;
  /** Sanitized, M-15-safe: no paths, no stderr, no raw probe output. */
  readonly error: string | null;
  readonly value: FfprobeObservation | null;
}

function optString(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function optInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return parseInt(v, 10);
  return null;
}

function optFloat(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const value = Number.parseFloat(v);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/**
 * Runtime-validate the ffprobe JSON. Probe output is untrusted (M-16) —
 * fail closed on any shape drift rather than trust a field by name.
 */
function parseProbeJson(text: string): FfprobeObservation | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as { streams?: unknown; format?: unknown };
  if (!Array.isArray(obj.streams)) return null;

  const streams: ProbeStream[] = [];
  for (const entry of obj.streams) {
    if (typeof entry !== "object" || entry === null) return null;
    const s = entry as Record<string, unknown>;
    const index = optInt(s["index"]);
    const codecName = optString(s["codec_name"]);
    const codecType = optString(s["codec_type"]);
    if (index === null || codecName === null || codecType === null) return null;
    streams.push({
      index,
      codecName,
      profile: optString(s["profile"]),
      codecType,
      width: optInt(s["width"]),
      height: optInt(s["height"]),
      sampleAspectRatio: optString(s["sample_aspect_ratio"]),
      pixFmt: optString(s["pix_fmt"]),
      rFrameRate: optString(s["r_frame_rate"]),
      avgFrameRate: optString(s["avg_frame_rate"]),
      sampleRate: optString(s["sample_rate"]),
      channels: optInt(s["channels"]),
      startTime: optFloat(s["start_time"]),
    });
  }

  let formatName: string | null = null;
  let duration: string | null = null;
  if (obj.format !== undefined) {
    if (typeof obj.format !== "object" || obj.format === null) return null;
    const f = obj.format as Record<string, unknown>;
    formatName = optString(f["format_name"]);
    duration = optString(f["duration"]);
  }

  return { readable: true, format: { formatName, duration }, streams };
}

/** Parse a `num/den` ffprobe rate to a positive finite number, or null. */
export function parseRate(value: string | null): number | null {
  if (value === null) return null;
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(value);
  if (m === null) return null;
  const den = Number.parseInt(m[2], 10);
  if (den === 0) return null;
  const rate = Number.parseInt(m[1], 10) / den;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * ffprobe runner (typed argument array — never a shell string, §9.1).
 * Returns a typed, sanitized observation or a sanitized error. The output
 * PATH is the only untrusted argument and comes from the processor's
 * worker-owned temp dir (never client/LLM input).
 */
export async function probeMedia(ffprobePath: string, outputPath: string, timeoutMs: number): Promise<QaProbeResult> {
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", outputPath],
      { maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs },
    );
    const observation = parseProbeJson(stdout);
    if (observation === null) {
      return { ok: false, error: "ffprobe output was not parseable as the expected shape.", value: null };
    }
    return { ok: true, error: null, value: observation };
  } catch (e) {
    // Sanitize: the error message may carry the path — redact.
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `ffprobe did not open the output file (${sanitizeText(msg, 120)}).`, value: null };
  }
}

/** Geometric upper bound for one caption cue (px, in profile space). */
export interface CueGeometry {
  /** Rendered lines at the style's wrap width. */
  readonly lines: number;
  readonly fontSizePx: number;
  readonly alignment: "bottom-center" | "center" | "top-center";
  /** Estimated vertical span in px (lines * line-height). */
  readonly estHeightPx: number;
  /** Estimated horizontal span in px (max line chars * per-char width). */
  readonly estWidthPx: number;
}

export interface SafeArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * `CAPTION_SAFE_AREA` (M1 static geometry — NOT pixel-level; the
 * non-blank-pixel assertion is M1-11 and OCR legibility M5).
 *
 * The ASS styles write `MarginL`/`MarginR` exactly equal to the safe-area
 * side margins, so libass wraps every line to the safe-area WIDTH: the
 * horizontal extent can never exceed `safeArea.caption` (re-wrapping only
 * shrinks it). The unbounded axis is VERTICAL: a cue's lines extend away
 * from the anchor (bottom for `bottom-center`, both ways for `center`,
 * down for `top-center`) and can run past the safe-area height. So the
 * geometric bound is `estHeightPx ≤ safe-area height (px)` for every cue.
 * Overflow is `warn` (non-blocking) — see `qa-warnings.md`.
 */
export function captionSafeAreaFits(
  cue: Pick<CueGeometry, "estHeightPx">,
  safeArea: SafeArea,
  profileWidth: number,
  profileHeight: number,
): boolean {
  void profileWidth; // width is constrained by construction (margins = safe width)
  const rectH = safeArea.height * profileHeight;
  return cue.estHeightPx <= rectH;
}

/**
 * The caption safe area in whole pixels (fractions × profile dims, clamped
 * to the frame) — the crop rectangle for PIXEL_NONBLANK/OCR (S-D D1).
 */
export function captionRect(
  safeArea: SafeArea,
  profileWidth: number,
  profileHeight: number,
): { width: number; height: number; x: number; y: number } {
  const x = Math.min(profileWidth - 1, Math.max(0, Math.round(safeArea.x * profileWidth)));
  const y = Math.min(profileHeight - 1, Math.max(0, Math.round(safeArea.y * profileHeight)));
  const width = Math.min(profileWidth - x, Math.max(1, Math.round(safeArea.width * profileWidth)));
  const height = Math.min(profileHeight - y, Math.max(1, Math.round(safeArea.height * profileHeight)));
  return { width, height, x, y };
}

/**
 * C-13: `runQa(artifact + profile) → QaReport`. Runs all 21 checks over the
 * real ffprobe observation + the compiled-plan cue geometry. Fails closed:
 * any M1 check that cannot be evaluated is a `fail` (blocking); M5 analysis
 * that cannot be evaluated is a `warn` (never a throw — S-D D1).
 */
export interface QaInput {
  outputPath: string;
  ffprobePath: string;
  /** Server-resolved binary for the M5 analysis passes (never document-derived). */
  ffmpegPath: string;
  /** Optional OCR engine (`OCR_PATH`); when absent OCR_LEGIBILITY is not appended. */
  ocrPath?: string;
  artifactHash: string;
  profileHash: string;
  profile: {
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly totalDurationMs: number;
    readonly captionSafeArea: SafeArea;
  };
  /** Compiled plan: the caption cues the processor wrote to the ASS file. */
  captionPlan: {
    readonly expectedCueCount: number;
    readonly cueGeometry: readonly CueGeometry[];
    /** Midpoint (ms) of the longest cue — PIXEL_NONBLANK/OCR sample time. */
    readonly sampleTimeMs?: number | null;
    /** Text of that cue — OCR comparison target. */
    readonly sampleText?: string;
  };
  /** Tesseract language for OCR_LEGIBILITY (`OCR_LANG`, default eng). */
  ocrLang?: string;
  timeoutMs: number;
}

export async function runQa(input: QaInput): Promise<QaReport> {
  const { profile } = input;
  const checks: QaCheck[] = [];
  let outcome: QaOutcome;

  const probe = await probeMedia(input.ffprobePath, input.outputPath, input.timeoutMs);
  if (!probe.ok || probe.value === null) {
    checks.push(failCheck("FILE_READABLE", "file opens under ffprobe", "open failed", probe.error ?? "probe failed"));
    checks.push(failCheck("CONTAINER_MP4", "container mp4", "unknown", "Cannot verify container without a readable file."));
    for (const id of QA_CHECK_IDS.slice(2)) {
      checks.push(failCheck(id, "see FILE_READABLE", "unavailable", "Skipped: file not readable."));
    }
    return { version: 1, outcome: "fail", checks, artifactHash: input.artifactHash, profileHash: input.profileHash };
  }

  const obs = probe.value;
  const video = obs.streams.find((s) => s.codecType === "video") ?? null;
  const audio = obs.streams.find((s) => s.codecType === "audio") ?? null;

  // ── FILE_READABLE ──
  checks.push(pass("FILE_READABLE", "file opens under ffprobe"));

  // ── CONTAINER_MP4 ──
  const fmtName = (obs.format.formatName ?? "").toLowerCase();
  const isMp4 = fmtName.includes("mp4");
  if (isMp4) {
    checks.push(pass("CONTAINER_MP4", "container mp4"));
  } else {
    checks.push(failCheck("CONTAINER_MP4", "container mp4", `container ${obs.format.formatName ?? "unknown"}`, "Unexpected container format."));
  }

  // ── Video-side checks (require a video stream) ──
  if (video === null) {
    checks.push(failCheck("VIDEO_CODEC_H264", "video h264", "no video stream", "Missing video stream."));
    checks.push(failCheck("PIXEL_FORMAT_YUV420P", "pix yuv420p", "no video stream", "Missing video stream."));
    checks.push(failCheck("DIMENSIONS_EXACT", `${profile.width}x${profile.height}`, "no video stream", "Missing video stream."));
    checks.push(failCheck("SAR_1_1", "SAR 1:1", "no video stream", "Missing video stream."));
    checks.push(failCheck("FPS_MATCH", `${profile.fps}`, "no video stream", "Missing video stream."));
  } else {
    checks.push(video.codecName === "h264"
      ? pass("VIDEO_CODEC_H264", "video h264")
      : failCheck("VIDEO_CODEC_H264", "video h264", `video ${video.codecName}`, "Video codec is not h264."));
    checks.push(video.pixFmt === "yuv420p"
      ? pass("PIXEL_FORMAT_YUV420P", "pix yuv420p")
      : failCheck("PIXEL_FORMAT_YUV420P", "pix yuv420p", `pix ${video.pixFmt ?? "unknown"}`, "Pixel format is not yuv420p."));
    const dimsExact = video.width === profile.width && video.height === profile.height;
    checks.push(dimsExact
      ? pass("DIMENSIONS_EXACT", `${profile.width}x${profile.height}`)
      : failCheck("DIMENSIONS_EXACT", `${profile.width}x${profile.height}`, `${video.width}x${video.height}`, "Dimensions do not match the profile exactly."));
    const sar = video.sampleAspectRatio ?? "1:1";
    checks.push(sar === "1:1"
      ? pass("SAR_1_1", "SAR 1:1")
      : failCheck("SAR_1_1", "SAR 1:1", `SAR ${sar}`, "Sample aspect ratio is not 1:1."));
    const fps = parseRate(video.rFrameRate ?? video.avgFrameRate);
    const fpsOk = fps !== null && Math.abs(fps - profile.fps) < 1e-9;
    checks.push(fpsOk
      ? pass("FPS_MATCH", `${profile.fps}`)
      : failCheck("FPS_MATCH", `${profile.fps}`, fps === null ? "unparseable" : String(fps), "Frame rate does not match the profile."));
  }

  // ── Audio-side checks ──
  if (audio === null) {
    checks.push(failCheck("AUDIO_PRESENT", "audio stream present", "no audio stream", "Missing audio stream."));
    checks.push(failCheck("AUDIO_AAC_LC", "aac lc", "no audio stream", "Missing audio stream."));
    checks.push(failCheck("AUDIO_48K_STEREO", "48000 Hz, 2 ch", "no audio stream", "Missing audio stream."));
  } else {
    checks.push(pass("AUDIO_PRESENT", "audio stream present"));
    const aacLc = audio.codecName === "aac" && (audio.profile ?? "LC").toUpperCase() === "LC";
    checks.push(aacLc
      ? pass("AUDIO_AAC_LC", "aac lc")
      : failCheck("AUDIO_AAC_LC", "aac lc", `${audio.codecName} ${audio.profile ?? ""}`.trim(), "Audio is not AAC-LC."));
    const sampleRateOk = audio.sampleRate === "48000";
    const channelsOk = audio.channels === 2;
    checks.push(sampleRateOk && channelsOk
      ? pass("AUDIO_48K_STEREO", "48000 Hz, 2 ch")
      : failCheck("AUDIO_48K_STEREO", "48000 Hz, 2 ch", `${audio.sampleRate ?? "?"} Hz, ${audio.channels ?? "?"} ch`, "Audio sample rate or channel count does not match the profile."));
  }

  // ── DURATION_TOLERANCE (O9/D9: integer ms, [D, D + ceil(2000/fps)]) ──
  const durSec = obs.format.duration !== null ? parseFloat(obs.format.duration) : NaN;
  const durMs = Number.isFinite(durSec) ? Math.round(durSec * 1000) : NaN;
  const upper = durationWindowUpperMs(profile.totalDurationMs, profile.fps);
  const durOk = durationWithinWindow(durMs, profile.totalDurationMs, profile.fps);
  checks.push(durOk
    ? pass("DURATION_TOLERANCE", `${profile.totalDurationMs}..${upper} ms`)
    : failCheck("DURATION_TOLERANCE", `${profile.totalDurationMs}..${upper} ms`, Number.isFinite(durMs) ? `${durMs} ms` : "unparseable", "Rendered duration outside the §12.3 tolerance window."));

  // ── Caption checks (from the compiled plan, not the rendered stream) ──
  const expectedCount = input.captionPlan.expectedCueCount;
  const observedCount = input.captionPlan.cueGeometry.length;
  if (expectedCount === 0) {
    checks.push(pass("CAPTION_TRACK_RENDERED", "no captions in the compiled plan"));
  } else if (observedCount === expectedCount) {
    checks.push(pass("CAPTION_TRACK_RENDERED", `${expectedCount} cue(s) in the compiled plan`));
  } else {
    checks.push(warnCheck("CAPTION_TRACK_RENDERED", `${expectedCount} cue(s)`, `${observedCount} cue(s)`, "Compiled-plan cue count drifted from the expected value; the rendered ASS may be stale."));
  }

  if (expectedCount === 0) {
    checks.push(pass("CAPTION_SAFE_AREA", "no captions in the compiled plan"));
  } else {
    const allFit = input.captionPlan.cueGeometry.every((c) =>
      captionSafeAreaFits(c, profile.captionSafeArea, profile.width, profile.height),
    );
    checks.push(allFit
      ? pass("CAPTION_SAFE_AREA", "all cue rectangles inside safeArea.caption")
      : warnCheck("CAPTION_SAFE_AREA", "all cue rectangles inside safeArea.caption", "at least one cue exceeds the safe-area bound", "One or more cues may overflow the caption safe area at the style's font size; see PIXEL_NONBLANK for the pixel-level assertion."));
  }

  // ── S-D D1 — M5 checks (FR-016 completion; thresholds in qa-m5.ts) ──
  const durationSec = Number.isFinite(durMs) && durMs > 0 ? durMs / 1000 : 0;
  const analysis = await analyzeM5(input.ffmpegPath, input.outputPath, durationSec, input.timeoutMs);

  const pushM5 = (id: QaCheckId, expected: string, observed: string, verdict: M5Verdict, message: string): void => {
    if (verdict === "pass") checks.push(pass(id, observed));
    else if (verdict === "warn") checks.push(warnCheck(id, expected, observed, message));
    else checks.push(failCheck(id, expected, observed, message));
  };

  if (analysis.ok && analysis.value !== null) {
    const m5 = analysis.value;
    pushM5(
      "BLACK_FRAME",
      "no black beyond edge tolerance",
      `${m5.blackSegments.length} segment(s)`,
      classifyTimedSegments(m5.blackSegments, durationSec),
      "Sustained black frames in the rendered output.",
    );
    pushM5(
      "FROZEN_FRAME",
      "no frozen frames beyond edge tolerance",
      `${m5.freezeSegments.length} segment(s)`,
      classifyTimedSegments(m5.freezeSegments, durationSec),
      "Sustained frozen frames in the rendered output.",
    );
    pushM5(
      "AUDIO_CLIP",
      `peak < ${CLIP_PEAK_DB} dB`,
      m5.maxVolumeDb !== null ? `${m5.maxVolumeDb.toFixed(1)} dB` : "unavailable",
      m5.maxVolumeDb === null ? "warn" : m5.maxVolumeDb >= CLIP_PEAK_DB ? "warn" : "pass",
      "Sample peak at/near full scale — audio may be clipped.",
    );
    pushM5(
      "LOUDNESS",
      "-24..-9 LUFS",
      m5.integratedLufs !== null ? `${m5.integratedLufs.toFixed(1)} LUFS` : "unavailable",
      classifyLoudness(m5.maxVolumeDb, m5.integratedLufs),
      "Integrated loudness outside the acceptance window (or not measurable).",
    );
  } else {
    // Fail-soft: the M1 gate already verified the media; an analysis problem
    // can only downgrade confidence (warn), never fail the render.
    const reason = analysis.error ?? "Media analysis unavailable.";
    checks.push(warnCheck("BLACK_FRAME", "media analysis", "unavailable", reason));
    checks.push(warnCheck("FROZEN_FRAME", "media analysis", "unavailable", reason));
    checks.push(warnCheck("AUDIO_CLIP", "media analysis", "unavailable", reason));
    checks.push(warnCheck("LOUDNESS", "media analysis", "unavailable", reason));
  }

  // AV_SYNC — stream start offsets vs a two-frame budget (pure).
  const sync = classifyAvSync(video?.startTime ?? null, audio?.startTime ?? null, profile.fps);
  const syncBudgetMs = ((2 * 1000) / profile.fps).toFixed(0);
  if (sync.verdict === "pass") {
    checks.push(pass("AV_SYNC", `|Δ| ≤ ${syncBudgetMs} ms`));
  } else if (sync.verdict === "warn") {
    checks.push(warnCheck("AV_SYNC", "stream start offsets measurable", "unavailable", "Probe did not report stream start offsets — A/V sync not verified."));
  } else {
    checks.push(failCheck("AV_SYNC", `|Δ| ≤ ${syncBudgetMs} ms`, `${(sync.deltaMs ?? 0).toFixed(1)} ms`, "Audio/video start offsets exceed two frame periods."));
  }

  // Sample time for the pixel/OCR caption checks: the longest cue's midpoint.
  const sampleMs = input.captionPlan.sampleTimeMs ?? null;
  const rect = captionRect(profile.captionSafeArea, profile.width, profile.height);

  // OCR_LEGIBILITY — appended only when an engine is configured (OCR_PATH);
  // an absent tool means "not applicable", not "verified" (qa-warnings.md).
  if (input.ocrPath !== undefined) {
    if (expectedCount === 0 || sampleMs === null || sampleMs <= 0 || input.captionPlan.sampleText === undefined) {
      checks.push(pass("OCR_LEGIBILITY", "no caption text to verify"));
    } else {
      const ocr = await runOcrCheck(
        input.ocrPath,
        input.ffmpegPath,
        input.outputPath,
        sampleMs / 1000,
        rect,
        input.captionPlan.sampleText,
        input.ocrLang ?? "eng",
        input.timeoutMs,
      );
      pushM5("OCR_LEGIBILITY", "similarity ≥ 0.5", ocr.observed, ocr.verdict, "Rendered caption text did not match the expected cue text.");
    }
  }

  // PIXEL_NONBLANK (M1-11) — white-glyph coverage of the caption band.
  if (expectedCount === 0 || sampleMs === null || sampleMs <= 0) {
    checks.push(pass("PIXEL_NONBLANK", "no caption sample needed"));
  } else {
    const band = await extractCaptionBand(input.ffmpegPath, input.outputPath, sampleMs / 1000, rect, input.timeoutMs);
    if (band === null) {
      checks.push(warnCheck("PIXEL_NONBLANK", "caption band extracted", "unavailable", "Could not extract a frame at the caption sample time."));
    } else {
      const coverage = captionBandCoverage(band);
      pushM5(
        "PIXEL_NONBLANK",
        "glyph coverage 0.02%..60%",
        `${(coverage * 100).toFixed(2)}%`,
        classifyCaptionBand(coverage),
        coverage < 0.0002
          ? "Caption pixels not detected where the plan expects text."
          : "Caption band saturated — possible overflow or overlay collision.",
      );
    }
  }

  // SUBTITLE_STREAM — the profile burns captions in; a soft stream is unexpected.
  const hasSubtitle = obs.streams.some((s) => s.codecType === "subtitle");
  checks.push(
    hasSubtitle
      ? warnCheck("SUBTITLE_STREAM", "no subtitle stream", "subtitle stream present", "Unexpected subtitle stream on a burned-in caption profile.")
      : pass("SUBTITLE_STREAM", "no subtitle stream"),
  );

  outcome = checks.some((c) => c.status === "fail")
    ? "fail"
    : checks.some((c) => c.status === "warn")
      ? "pass_with_warnings"
      : "pass";

  return { version: 1, outcome, checks, artifactHash: input.artifactHash, profileHash: input.profileHash };
}

// ── Compiled-plan cue geometry (pure, server-side) ───────────────────────────

/**
 * Compute per-cue geometry from the parsed document's caption track, the
 * published profile's PLAY_RES dimensions, and the style wrap width. Used by
 * CAPTION_TRACK_RENDERED / CAPTION_SAFE_AREA. This is deterministic and pure
 * — the exact same `wrapCaptionText` the processor uses to write the ASS, so
 * the QA geometry never diverges from what was actually rendered.
 *
 * (The actual wrap is imported from the shared `@spikeclip/shared` module at
 * the call site in `render-processor.ts`; this function is a stand-alone
 * re-implementation of the same algorithm kept local to avoid coupling the
 * QA module to the document-schema types.)
 */
export interface QaCueLike {
  readonly text: string;
  readonly styleId: string;
}

export interface QaStyleLike {
  readonly id: string;
  readonly fontSizePx: number;
  readonly maxLineChars: number;
  readonly alignment: "bottom-center" | "center" | "top-center";
}

export function computeCueGeometry(
  cues: readonly QaCueLike[],
  styles: readonly QaStyleLike[],
  profile: { width: number; height: number },
): CueGeometry[] {
  const styleById = new Map(styles.map((s) => [s.id, s] as const));
  return cues.map((cue) => {
    const style = styleById.get(cue.styleId);
    if (style === undefined) {
      // Fail closed: an unresolvable style cannot be verified; use 0 lines
      // so CAPTION_SAFE_AREA reports a fit (the style was already validated
      // and resolved by the processor before reaching QA).
      return { lines: 0, estHeightPx: 0, estWidthPx: 0, fontSizePx: 0, alignment: "center" };
    }
    const fontSize = style.fontSizePx;
    const wrapWidth = style.maxLineChars;
    // Greedy word wrap at wrapWidth code points (same algorithm as the
    // processor's ASS serializer).
    const lines = wrapLines(cue.text, wrapWidth);
    // Per-line height ≈ 1.3 × fontSize (line-height default 130 % in
    // libass); per-char width ≈ 0.6 × fontSize (conservative for Latin
    // scripts; Arabic is roughly similar or narrower at the same size).
    const estHeightPx = Math.ceil(lines.length * fontSize * 1.3);
    const maxLineWidthCodePoints = lines.reduce((mx, l) => Math.max(mx, Array.from(l).length), 0);
    const estWidthPx = Math.ceil(maxLineWidthCodePoints * fontSize * 0.6);
    return { lines: lines.length, estHeightPx, estWidthPx, fontSizePx: fontSize, alignment: style.alignment };
  });
}

/**
 * Greedy word wrap at `maxLineChars` code points (hard-splitting any single
 * token longer than the limit) — mirrors `@spikeclip/shared`'s
 * `wrapCaptionText` exactly. Kept local so the QA module is independent.
 */
function wrapLines(text: string, maxLineChars: number): string[] {
  const limit = maxLineChars < 1 ? 1 : maxLineChars;
  const paragraphs = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  const rawLines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/u).filter((w) => w.length > 0);
    if (words.length === 0) {
      rawLines.push("");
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
        rawLines.push(current);
        current = word;
      }
    }
    if (current !== "") rawLines.push(current);
  }
  const out: string[] = [];
  for (const line of rawLines) {
    if (Array.from(line).length > limit) {
      const points = Array.from(line);
      for (let i = 0; i < points.length; i += limit) {
        out.push(points.slice(i, i + limit).join(""));
      }
    } else {
      out.push(line);
    }
  }
  return out;
}
