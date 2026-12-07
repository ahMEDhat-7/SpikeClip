/**
 * Deterministic argv construction and output-key building (v2.2 §8.4,
 * §9.2–§9.3).
 *
 * Every argument is a separate string element: the array is handed to
 * the worker's argv-array invocation, never to a shell (CP-31,
 * §9.1 rule 1). Nothing here reads configuration or the environment —
 * thread policy and muxing bounds are code-defined constants the worker
 * may override only with server-side config (CP-32: never client input).
 *
 * Pure module (PROP-01): imports only local modules.
 */
import { Id, Sha256Hex } from "./schema";
import type { CompileFailureCode } from "./compiler";
import type { RenderProfile } from "./profiles";

export interface ThreadPolicy {
  /** `-threads`; `0` = encoder auto (TECH-05 runtime policy). */
  readonly threads: number;
  /** `-filter_threads`; `0` = auto (TECH-05 runtime policy). */
  readonly filterThreads: number;
}

/** §8.4 config default. Server-side only; never client-supplied (CP-32). */
export const DEFAULT_THREAD_POLICY: ThreadPolicy = { threads: 0, filterThreads: 0 };

/** §8.4 per-output muxing queue bound (config constant, never client). */
export const MAX_MUXING_QUEUE_SIZE = 1024;

// ── Output key (§9.3, CP-35) ─────────────────────────────────────────────────

export interface OutputKeySegments {
  readonly projectId: string;
  readonly clipId: string;
  readonly revisionHash: string;
  readonly profileId: string;
  readonly profileVersion: number;
  readonly rendererVersion: string;
}

export type OutputKeyResult =
  | { readonly ok: true; readonly key: string }
  | { readonly ok: false; readonly code: CompileFailureCode };

function validId(value: string): boolean {
  return Id.safeParse(value).success;
}

function validSha256(value: string): boolean {
  return Sha256Hex.safeParse(value).success;
}

/**
 * §9.3 immutable output key:
 * `renders/{projectId}/{clipId}/{revisionHash}/{profileId}/{profileVersion}/{rendererVersion}.mp4`.
 *
 * Every segment is validated here (D1 identifiers, 64-lowercase-hex
 * hashes, positive safe-integer version), so traversal characters can
 * never reach a path — IDs never enter a path unvalidated (CP-35). An
 * existing key is never overwritten; this function only builds the key.
 */
export function buildOutputKey(segments: OutputKeySegments): OutputKeyResult {
  const { projectId, clipId, revisionHash, profileId, profileVersion, rendererVersion } = segments;
  const segmentsValid =
    validId(projectId) &&
    validId(clipId) &&
    validSha256(revisionHash) &&
    validId(profileId) &&
    Number.isSafeInteger(profileVersion) &&
    profileVersion > 0 &&
    validSha256(rendererVersion);
  if (!segmentsValid) {
    return { ok: false, code: "INTERNAL" };
  }
  return {
    ok: true,
    key: `renders/${projectId}/${clipId}/${revisionHash}/${profileId}/${profileVersion}/${rendererVersion}.mp4`,
  };
}

// ── Frame-time formatting (§3 quantization → input seek bounds) ──────────────

function formatUs(us: number): string {
  const whole = Math.floor(us / 1_000_000);
  const frac = us - whole * 1_000_000;
  return `${whole}.${String(frac).padStart(6, "0")}`;
}

/**
 * Seek start: whole µs at or BELOW the exact frame time, so the input
 * seek never lands after the intended first frame (floor, §3).
 */
export function seekStartSeconds(frame: number, fps: number): string {
  return formatUs(Math.floor((frame * 1_000_000) / fps));
}

/**
 * Seek end: whole µs at or ABOVE the exact end-frame time, so the input
 * seek never truncates the last needed frame (ceil, §3).
 */
export function seekEndSeconds(frame: number, fps: number): string {
  return formatUs(Math.ceil((frame * 1_000_000) / fps));
}

/** Rendered frame span as seconds, rounded up to µs (silent-track length). */
export function frameSpanSeconds(frames: number, fps: number): string {
  return formatUs(Math.ceil((frames * 1_000_000) / fps));
}

// ── argv assembly (§9.2) ─────────────────────────────────────────────────────

export interface ArgvInput {
  /** Server-resolved encoder executable (`ResolvedAssets.ffmpegPath`). */
  readonly executable: string;
  /** Pre-formatted input seek bounds (µs-exact, see seek*Seconds). */
  readonly startSeconds: string;
  readonly endSeconds: string;
  readonly sourcePath: string;
  /** Present only for silent documents (`audio.kind === "none"`). */
  readonly silentInput: { readonly durationSeconds: string; readonly lavfiSource: string } | null;
  /** Internally compiled filtergraph (never a public result field). */
  readonly filterGraph: string;
  readonly profile: RenderProfile;
  readonly threadPolicy: ThreadPolicy;
  readonly outputPath: string;
}

/** §8.1 codec id → concrete encoder binary argument. */
function encoderFor(codec: RenderProfile["video"]["codec"]): string {
  if (codec === "h264") {
    return "libx264";
  }
  // RenderProfile v1 admits only "h264"; unreachable for published profiles.
  throw new TypeError(`Unsupported video codec: ${codec}`);
}

/** §8.1 AAC profile id → encoder profile argument. */
function aacProfileName(profile: RenderProfile["audio"]["profile"]): string {
  if (profile === "lc") {
    return "aac_low";
  }
  throw new TypeError(`Unsupported audio profile: ${profile}`);
}

/** §8.1 silent-track channel layout for the lavfi source. */
function channelLayout(channels: number): string {
  if (channels === 1) {
    return "mono";
  }
  if (channels === 2) {
    return "stereo";
  }
  throw new TypeError(`Unsupported channel count: ${channels}`);
}

/**
 * §8.4 `anullsrc` lavfi source for `audio.kind === "none"` (the v1
 * profile keeps an audio track even when there is no source audio —
 * `keepSilentWhenMuted: true`).
 */
export function silentSource(profile: RenderProfile): string {
  return `anullsrc=channel_layout=${channelLayout(profile.audio.channels)}:sample_rate=${profile.audio.sampleRateHz}`;
}

/**
 * §9.2 deterministic argv. Ordering is fixed and golden-tested; every
 * element is a plain string. Options derive ONLY from the code-defined
 * profile and server-resolved assets — never from document text or any
 * client-supplied value (CP-32, §9.1 rule 6).
 */
export function buildArgv(input: ArgvInput): readonly string[] {
  const { profile } = input;
  const video = profile.video;
  const audio = profile.audio;

  const argv: string[] = [
    input.executable,
    // §8.4 global limits (config constants, never client).
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-y",
    "-threads",
    String(input.threadPolicy.threads),
    "-filter_threads",
    String(input.threadPolicy.filterThreads),
    // Input seek (§9.2): bounds are µs-exact frame times (§3).
    "-ss",
    input.startSeconds,
    "-to",
    input.endSeconds,
    "-i",
    input.sourcePath,
  ];

  if (input.silentInput !== null) {
    argv.push("-f", "lavfi", "-t", input.silentInput.durationSeconds, "-i", input.silentInput.lavfiSource);
  }

  argv.push(
    // Internally compiled filtergraph: a single argv element (§9.2).
    "-filter_complex",
    input.filterGraph,
    "-map",
    "[v]",
    "-map",
    "[a]",
    // §8.1 video encode settings.
    "-c:v",
    encoderFor(video.codec),
    "-profile:v",
    video.profile,
    "-level",
    video.level,
    "-pix_fmt",
    video.pixelFormat,
    "-b:v",
    `${video.bitrateKbps}k`,
    "-maxrate",
    `${video.maxBitrateKbps}k`,
    "-bufsize",
    `${video.bufsizeKbps}k`,
    "-g",
    String(video.keyframeIntervalFrames),
    "-preset",
    video.preset,
    "-color_primaries",
    video.colourPrimaries,
    "-color_trc",
    video.colourTransfer,
    "-colorspace",
    video.colourMatrix,
    "-color_range",
    video.colourRange,
    // Runtime observation (spikeclip-base:ci, media tool 9.1): the
    // `-color_primaries`/`-color_trc` CLI flags are accepted but do not
    // reach the x264 VUI, while `-x264-params` does (verified by probe).
    // Values still come from the code-defined profile only.
    "-x264-params",
    `colorprim=${video.colourPrimaries}:transfer=${video.colourTransfer}:colormatrix=${video.colourMatrix}`,
    // §8.1 audio encode settings.
    "-c:a",
    audio.codec,
    "-profile:a",
    aacProfileName(audio.profile),
    "-b:a",
    `${audio.bitrateKbps}k`,
    "-ar",
    String(audio.sampleRateHz),
    "-ac",
    String(audio.channels),
  );

  if (profile.container.faststart) {
    argv.push("-movflags", "+faststart");
  }

  argv.push(
    // §8.4 muxing bound + server-generated unique output path.
    "-max_muxing_queue_size",
    String(MAX_MUXING_QUEUE_SIZE),
    input.outputPath,
  );

  return argv;
}
