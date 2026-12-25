/**
 * Edit-document → argv compiler (v2.2 §8.3–§8.4, §9).
 *
 * Contract:
 * - PURE: no I/O, clock, random, filesystem or process APIs (PROP-01).
 *   Asset paths are inputs, resolved by the server before this call
 *   (§9.1 rule 2); this module never checks the filesystem.
 * - PLAN + ARGV: `CompileResult` carries the typed `FilterNode[]` plan
 *   and the argv array. There is NO public filtergraph string (B-07,
 *   CP-31) — the filtergraph is built here, internally, and appears
 *   only as one argv element.
 * - FAIL-CLOSED: an unsupported document/profile combination fails
 *   BEFORE any execution with a closed failure code (§9.1 rule 5);
 *   `compile` never spawns anything and never returns a partially
 *   built command.
 * - TIMING (§3): `startFrame = floor(startMs*fps/1000)`,
 *   `endFrame = ceil(endMs*fps/1000)` clamped to the source frame
 *   count; each boundary moves < 1 frame and the rendered duration
 *   grows < 2 frames (TECH-08). Input seek bounds are µs-exact floor /
 *   ceil of the frame times; the `trim` node then cuts the exact
 *   seek-relative frame span (input seeking zero-bases timestamps, so
 *   trim frame indices are relative to the seek point).
 * - CROP (§4): the `5e-4` aspect test runs on the DERIVED PIXEL
 *   rectangle BEFORE even-pixel rounding (TECH-18); the subsequent
 *   `scale` + exact `crop` absorb the < 1 px rounding shift.
 *
 * Failure taxonomy is closed (§9.4): `ASSET_MISSING | PROFILE_MISMATCH |
 * CROP_ASPECT_MISMATCH | UNSUPPORTED_FEATURE | EXEC_FAILED | TIMEOUT |
 * INTERNAL`. `EXEC_FAILED`/`TIMEOUT` are produced by the worker's
 * executor, never by `compile`; the type includes them so the worker
 * maps one closed set (M-13).
 */
import type { EditDocumentV1, VideoSegment } from "./schema";
import { checkCropAspect } from "./invariants";
import type { FilterNode } from "./filter-plan";
import {
  buildArgv,
  DEFAULT_THREAD_POLICY,
  frameSpanSeconds,
  seekEndSeconds,
  seekStartSeconds,
  silentSource,
  type ThreadPolicy,
} from "./argv";
import type { RenderProfile } from "./profiles";

export type CompileFailureCode =
  | "ASSET_MISSING"
  | "PROFILE_MISMATCH"
  | "CROP_ASPECT_MISMATCH"
  | "UNSUPPORTED_FEATURE"
  | "EXEC_FAILED"
  | "TIMEOUT"
  | "INTERNAL";

/** §8.3 server-resolved asset paths. All values are set by the server. */
export interface ResolvedAssets {
  readonly ffmpegPath: string;
  readonly ffprobePath: string;
  readonly sourcePath: string; // server-resolved from MediaAsset.storageKey
  readonly assFilePath: string; // server-generated
  readonly fontsDir: string; // bundled font dir (O10)
  readonly tempDir: string; // server-generated, per-job
}

export type CompileResult =
  | { readonly ok: true; readonly argv: readonly string[]; readonly plan: readonly FilterNode[] }
  | { readonly ok: false; readonly code: CompileFailureCode; readonly message: string };

export interface CompileOptions {
  /**
   * Server-side thread policy (§8.4). Defaults to
   * `DEFAULT_THREAD_POLICY`; never accepts client input (CP-32).
   */
  readonly threadPolicy?: ThreadPolicy;
}

/** §3 frame quantization result. */
export interface QuantizedBoundaries {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly sourceFrameCount: number;
}

const MSG_PROFILE = "Document output profile does not match the requested render profile.";
const MSG_CROP = "Crop aspect does not match the output profile within tolerance.";
const MSG_ASSET = "A required render asset is unavailable.";
const MSG_UNSUPPORTED = "This document and profile combination is not supported.";
const MSG_INTERNAL = "Render planning failed.";

function fail(code: CompileFailureCode, message: string): CompileResult {
  return { ok: false, code, message };
}

// ── §3 frame quantization ────────────────────────────────────────────────────

/**
 * `startFrame = floor`, `endFrame = ceil`, clamped to the source frame
 * count (§3). Integer math only: `ms*fps` stays inside the safe-integer
 * range for every accepted document (ms ≤ 2^31-1, fps = 30).
 */
export function quantizeBoundaries(
  segment: Pick<VideoSegment, "sourceStartMs" | "sourceEndMs">,
  sourceDurationMs: number,
  fps: number,
): QuantizedBoundaries {
  const startFrame = Math.floor((segment.sourceStartMs * fps) / 1000);
  const endFrame = Math.ceil((segment.sourceEndMs * fps) / 1000);
  const sourceFrameCount = Math.ceil((sourceDurationMs * fps) / 1000);
  return { startFrame, endFrame: Math.min(endFrame, sourceFrameCount), sourceFrameCount };
}

// ── §9.3 filter-option escaping ──────────────────────────────────────────────

const FILTER_SPECIAL = new Set(["\\", ":", ",", "'", "[", "]"]);

/**
 * Escapes filter-option values per the encoder's filter syntax (§9.3): the
 * characters `: , ' \ [ ]` are backslash-escaped so a path can never
 * terminate an option, a filter or a graph label. Applied to the ASS
 * path and the font directory; the result stays inside a single argv
 * element (never a shell string).
 */
export function escapeFilterValue(value: string): string {
  let out = "";
  for (const ch of value) {
    out += FILTER_SPECIAL.has(ch) ? `\\${ch}` : ch;
  }
  return out;
}

// ── §4 crop geometry ─────────────────────────────────────────────────────────

/**
 * §4 `roundToEven`: round to nearest integer, then to the nearest even
 * value (ties resolved downward for determinism). The scale+crop pair
 * absorbs the ≤ 1 px shift.
 */
function roundToEven(value: number): number {
  const rounded = Math.round(value);
  if (rounded % 2 === 0) {
    return rounded;
  }
  const down = rounded - 1;
  const up = rounded + 1;
  return Math.abs(value - down) <= Math.abs(value - up) ? down : up;
}

/** §4 sample-aspect declaration after scaling (`1:1` → `setsar=1`). */
function setsarValue(sampleAspectRatio: string): string {
  const parts = sampleAspectRatio.split(":");
  const num = Number(parts[0]);
  const den = Number(parts[1]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) {
    throw new TypeError(`Invalid sample aspect ratio: ${sampleAspectRatio}`);
  }
  return String(num / den);
}

// ── Internal filtergraph compilation (never public, §8.3/CP-31) ──────────────

type GraphResult = { readonly ok: true; readonly graph: string } | { readonly ok: false; readonly code: CompileFailureCode };

function buildFilterGraph(
  plan: readonly FilterNode[],
  profile: RenderProfile,
  fontsDir: string,
  relativeEndFrame: number,
): GraphResult {
  const video: string[] = [];
  const audio: string[] = [];
  let silentTrack = false;
  let volumeNodes = 0;
  let volume: { readonly gainDb: number; readonly muted: boolean } | null = null;

  for (const node of plan) {
    switch (node.kind) {
      case "trim":
        // Input seek zero-bases timestamps; trim the exact seek-relative
        // span so the frame count matches §3 quantization exactly.
        video.push(`trim=start_frame=0:end_frame=${relativeEndFrame}`);
        break;
      case "setpts":
        video.push("setpts=PTS-STARTPTS");
        break;
      case "crop":
        video.push(`crop=${node.w}:${node.h}:${node.x}:${node.y}`);
        break;
      case "scale":
        video.push(`scale=${node.w}:${node.h}:${node.mode}`);
        // Profile SAR applies to the scaled picture (§8.1).
        video.push(`setsar=${setsarValue(profile.video.sampleAspectRatio)}`);
        break;
      case "pad":
        video.push(`pad=${node.w}:${node.h}`);
        break;
      case "ass":
        video.push(`ass=${escapeFilterValue(node.path)}:fontsdir=${escapeFilterValue(fontsDir)}`);
        break;
      case "volume":
        volumeNodes += 1;
        volume = node;
        break;
      case "anullsrc":
        silentTrack = true;
        break;
      case "concat":
        // Reserved; M1 never builds a multi-segment plan (D6).
        return { ok: false, code: "UNSUPPORTED_FEATURE" };
      default: {
        const exhaustive: never = node;
        void exhaustive;
        return { ok: false, code: "INTERNAL" };
      }
    }
  }

  if (video.length === 0) {
    return { ok: false, code: "INTERNAL" };
  }
  if (silentTrack && volumeNodes > 0) {
    return { ok: false, code: "INTERNAL" };
  }
  if (volumeNodes > 1) {
    return { ok: false, code: "INTERNAL" };
  }

  if (silentTrack) {
    // The lavfi silent input is input 1; `anull` labels it so the graph
    // exposes `[a]` (v1 keeps an audio track even without source audio).
    audio.push("anull");
  } else if (volume !== null) {
    // Muted keeps the track (profile `keepSilentWhenMuted: true`) as
    // digital silence; otherwise apply the document gain (§5.1).
    audio.push(volume.muted ? "volume=0" : `volume=${volume.gainDb}dB`);
  } else {
    return { ok: false, code: "INTERNAL" };
  }

  const audioInput = silentTrack ? "[1:a]" : "[0:a]";
  return { ok: true, graph: `[0:v]${video.join(",")}[v];${audioInput}${audio.join(",")}[a]` };
}

// ── compile() ────────────────────────────────────────────────────────────────

/**
 * §8.3 compiler entry point. Validates the document/profile/asset
 * combination, builds the typed plan and the deterministic argv.
 * `EXEC_FAILED`/`TIMEOUT` never originate here (no execution happens
 * in this module).
 */
export function compile(
  doc: EditDocumentV1,
  profile: RenderProfile,
  assets: ResolvedAssets,
  options?: CompileOptions,
): CompileResult {
  try {
    return compileInner(doc, profile, assets, options ?? {});
  } catch {
    // Fail closed with the closed taxonomy; message carries no paths,
    // stderr or internal detail (H-10).
    return fail("INTERNAL", MSG_INTERNAL);
  }
}

function compileInner(
  doc: EditDocumentV1,
  profile: RenderProfile,
  assets: ResolvedAssets,
  options: CompileOptions,
): CompileResult {
  // 1. Profile identity (§8.2): the document's output target must be
  //    exactly the profile being compiled.
  if (doc.output.profileId !== profile.id || doc.output.profileVersion !== profile.version) {
    return fail("PROFILE_MISMATCH", MSG_PROFILE);
  }

  // 2. Unsupported combinations fail before any command is built (§9.1
  //    rule 5). Rotation has no M1 composition path.
  if (doc.source.rotation !== 0) {
    return fail("UNSUPPORTED_FEATURE", MSG_UNSUPPORTED);
  }
  if (doc.video.segments.length !== 1) {
    return fail("UNSUPPORTED_FEATURE", MSG_UNSUPPORTED);
  }

  // 3. Server-resolved assets must be present (§9.1 rule 2).
  if (assets.ffmpegPath === "" || assets.sourcePath === "") {
    return fail("ASSET_MISSING", MSG_ASSET);
  }
  const hasCaptions = doc.captions.cues.length > 0;
  if (hasCaptions && (assets.assFilePath === "" || assets.fontsDir === "")) {
    return fail("ASSET_MISSING", MSG_ASSET);
  }
  if (assets.tempDir === "") {
    return fail("INTERNAL", MSG_INTERNAL);
  }

  // 4. Crop aspect on the DERIVED PIXEL rectangle, BEFORE even rounding
  //    (§4, TECH-18). Never expands/pads/centre-crops a mismatch.
  const aspectError = checkCropAspect(doc, profile.width, profile.height);
  if (aspectError !== null) {
    return fail("CROP_ASPECT_MISMATCH", MSG_CROP);
  }

  // 5. §3 frame quantization (profile fps only; source fps is
  //    provenance and never quantizes).
  const segment = doc.video.segments[0];
  if (segment === undefined) {
    return fail("INTERNAL", MSG_INTERNAL);
  }
  const quantized = quantizeBoundaries(segment, doc.source.durationMs, profile.fps);

  // 6. §4 derived pixel crop with even rounding and in-frame clamping.
  const sourceWidth = doc.source.width;
  const sourceHeight = doc.source.height;
  const cropW0 = doc.video.crop.width * sourceWidth;
  const cropH0 = doc.video.crop.height * sourceHeight;
  const cropW = Math.max(2, roundToEven(cropW0));
  const cropH = Math.max(2, roundToEven(cropH0));
  const cropX = Math.min(Math.max(0, Math.round(doc.video.crop.x * sourceWidth)), sourceWidth - cropW);
  const cropY = Math.min(Math.max(0, Math.round(doc.video.crop.y * sourceHeight)), sourceHeight - cropH);

  // 7. Typed plan (§8.3): document-domain trim, then geometry, then
  //    caption burn-in, then exactly one audio-side node.
  const plan: FilterNode[] = [
    { kind: "trim", startMs: segment.sourceStartMs, endMs: segment.sourceEndMs },
    { kind: "setpts" },
    { kind: "crop", w: cropW, h: cropH, x: cropX, y: cropY },
    { kind: "scale", w: profile.width, h: profile.height, mode: "force_original_aspect_ratio=increase" },
    { kind: "crop", w: profile.width, h: profile.height, x: 0, y: 0 },
  ];
  if (hasCaptions) {
    plan.push({ kind: "ass", path: assets.assFilePath });
  }
  if (doc.audio.kind === "none") {
    plan.push({ kind: "anullsrc" });
  } else {
    plan.push({ kind: "volume", gainDb: doc.audio.gainDb, muted: doc.audio.muted });
  }

  // 8. Internal filtergraph (never exposed on the result).
  const relativeEndFrame = quantized.endFrame - quantized.startFrame;
  const graphResult = buildFilterGraph(plan, profile, assets.fontsDir, relativeEndFrame);
  if (!graphResult.ok) {
    return fail(graphResult.code, graphResult.code === "UNSUPPORTED_FEATURE" ? MSG_UNSUPPORTED : MSG_INTERNAL);
  }

  // 9. Deterministic argv (§9.2). The output path lives inside the
  //    server-generated per-job temp dir (§9.1 rule 2); the immutable
  //    storage key is built separately via `buildOutputKey` (§9.3).
  // Trim a trailing run of '/' without a regex — CodeQL heuristically flags
  // the quantified pattern on library input (ReDoS advisory).
  const tempDir = assets.tempDir;
  let tempBase = tempDir;
  while (tempBase.endsWith("/")) tempBase = tempBase.slice(0, -1);
  if (tempBase === "") {
    return fail("INTERNAL", MSG_INTERNAL);
  }
  const argv = buildArgv({
    executable: assets.ffmpegPath,
    startSeconds: seekStartSeconds(quantized.startFrame, profile.fps),
    endSeconds: seekEndSeconds(quantized.endFrame, profile.fps),
    sourcePath: assets.sourcePath,
    silentInput:
      doc.audio.kind === "none"
        ? {
            durationSeconds: frameSpanSeconds(relativeEndFrame, profile.fps),
            lavfiSource: silentSource(profile),
          }
        : null,
    filterGraph: graphResult.graph,
    profile,
    threadPolicy: options.threadPolicy ?? DEFAULT_THREAD_POLICY,
    outputPath: `${tempBase}/render.mp4`,
  });

  return { ok: true, argv, plan };
}
