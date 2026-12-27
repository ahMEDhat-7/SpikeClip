import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  MAX_SOURCE_DURATION_SECONDS,
  formatDurationHuman,
  optimizeBoundaries,
  parseStoredTranscript,
  type ProjectSettings,
} from "@spikeclip/shared";
import type { PrismaService } from "../../infrastructure/database/prisma.service";
import type { YtdlpService } from "../../infrastructure/external/ytdlp.service";
import type { FfmpegService } from "../../infrastructure/external/ffmpeg.service";
import type { StorageService } from "../../infrastructure/storage/storage.interface";
import type { TranscriptionProvider } from "../../infrastructure/external/transcription/transcription-provider.interface";
import type { SceneGenerationService } from "./scene-generation.service";
import { processTranscriptionJob } from "../../infrastructure/workers/content-understanding.worker";

/**
 * S-B — stage executors (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * One function per auto-chained stage. Each is idempotent for the same input
 * (an existing artifact short-circuits) so at-least-once queue delivery and
 * crash recovery never duplicate work (PRD §14 AC-15).
 *
 * Failure classes:
 * - `PermanentStageError` — will never succeed on retry (rights not
 *   confirmed, missing source, no video stream); the worker maps it to
 *   BullMQ's `UnrecoverableError` so the retry budget is not burned;
 * - anything else — transient (network, provider, storage) and retried with
 *   exponential backoff + jitter.
 */

const execFileAsync = promisify(execFile);
const TMP_DIR = "/tmp/spikeclips-pipeline";
/** Fallback section end when the source duration is unknown (24 h ceiling). */
const MAX_SECTION_SECONDS = 86_400;
const FULL_SOURCE_KEY = (projectId: string, sourceId: string): string =>
  `sources/${projectId}/${sourceId}/full.mp4`;
const SCOPED_KEY_PREFIX = "sources/scoped/";

export class PermanentStageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentStageError";
  }
}

export interface PipelineStageDeps {
  readonly prisma: PrismaService;
  readonly ytdlp?: YtdlpService;
  readonly storage?: StorageService;
  readonly ffmpeg: FfmpegService;
  readonly transcription: TranscriptionProvider;
  readonly sceneGeneration: SceneGenerationService;
}

export interface StageContext {
  readonly runId: string;
  readonly projectId: string;
  readonly sourceId: string;
  readonly settings: ProjectSettings;
}

/** Stage output summary persisted on `StageExecution.artifactJson`.
 *  Scalars only, so every value is a valid Prisma `Json` input without casts. */
export type StageArtifact = Record<string, string | number | boolean | null>;

function bucketName(): string {
  return process.env.MINIO_BUCKET || "spikeclips-clips";
}

function requireStorage(deps: PipelineStageDeps): StorageService {
  if (deps.storage === undefined) {
    throw new PermanentStageError("Object storage is not configured");
  }
  return deps.storage;
}

async function loadSource(prisma: PrismaService, ctx: StageContext) {
  const source = await prisma.projectSource.findFirst({
    where: { id: ctx.sourceId, projectId: ctx.projectId },
  });
  if (source === null) {
    throw new PermanentStageError("Source not found for this project");
  }
  return source;
}

// ─── Stage 02 — authorized media acquisition ─────────────────────────────────

/**
 * Download the full source into private storage exactly once and record it on
 * the `ProjectSource`. The full object (not a scoped section) is required
 * downstream: Stage 11 render reads `MediaAsset.storageKey` from storage
 * (render-processor.ts), so a section marker would fail every render.
 */
export async function executeAcquisition(
  deps: PipelineStageDeps,
  ctx: StageContext,
): Promise<StageArtifact> {
  const source = await loadSource(deps.prisma, ctx);

  // FR-004: never acquire without a recorded rights assertion.
  if (!source.rightsConfirmed) {
    throw new PermanentStageError("Rights are not confirmed for this source");
  }
  if (source.duration !== null && source.duration > MAX_SOURCE_DURATION_SECONDS) {
    throw new PermanentStageError(
      `Source is ${formatDurationHuman(source.duration)} long; the maximum supported source duration is ` +
        `${formatDurationHuman(MAX_SOURCE_DURATION_SECONDS)}.`,
    );
  }

  const storageKey = FULL_SOURCE_KEY(ctx.projectId, ctx.sourceId);
  if (source.mediaStatus === "available" && source.storageKey === storageKey) {
    return { reused: true, storageKey, durationSec: source.duration };
  }

  if (deps.ytdlp === undefined) {
    throw new PermanentStageError("yt-dlp is not configured for media acquisition");
  }

  // Unknown duration is not permission to download a 24-hour section. Resolve
  // it from provider metadata first, enforce the same 3-hour cap, and persist
  // the real duration so downstream validation and the UI agree.
  let durationSeconds = source.duration;
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    const metadata = await deps.ytdlp.extractMetadata(source.youtubeUrl);
    durationSeconds = metadata.duration ?? null;
  }
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new PermanentStageError(
      "The source duration could not be determined. Check that the video is available and try another source.",
    );
  }
  if (durationSeconds > MAX_SOURCE_DURATION_SECONDS) {
    throw new PermanentStageError(
      `Source is ${formatDurationHuman(durationSeconds)} long; the maximum supported source duration is ` +
        `${formatDurationHuman(MAX_SOURCE_DURATION_SECONDS)}.`,
    );
  }

  const storage = requireStorage(deps);

  await mkdir(TMP_DIR, { recursive: true });
  const tmpPath = join(TMP_DIR, `acq-${ctx.sourceId}.mp4`);
  try {
    const endSeconds = Math.ceil(durationSeconds);
    await deps.ytdlp.downloadSection(source.youtubeUrl, 0, endSeconds, tmpPath);
    await storage.uploadFromFile(tmpPath, storageKey, "video/mp4");
    await deps.prisma.projectSource.update({
      where: { id: ctx.sourceId },
      data: {
        mediaStatus: "available",
        storageKey,
        errorMessage: null,
        ...(source.duration === null || source.duration <= 0 ? { duration: durationSeconds } : {}),
      },
    });
    return { reused: false, storageKey, durationSec: durationSeconds };
  } finally {
    await unlink(tmpPath).catch(() => undefined);
  }
}

// ─── Stage 03 — media preparation (probe + derivatives, FR-006) ──────────────

/** S-D D3: evenly spaced timeline thumbnails next to the poster frame. */
const THUMBNAIL_COUNT = 10;

interface PrepDerivative {
  readonly kind: "audio" | "proxy" | "poster" | "thumbnail" | "shot-boundaries";
  readonly key: string;
  readonly contentType: string;
  /** Thumbnail slot (0…THUMBNAIL_COUNT−1); only set for `thumbnail`. */
  readonly index?: number;
}

const prepKey = (projectId: string, sourceId: string, name: string): string =>
  `sources/${projectId}/${sourceId}/prep/${name}`;

/** The closed derivative set produced by stage 03 (each its own MediaAsset). */
function prepDerivatives(projectId: string, sourceId: string): PrepDerivative[] {
  return [
    { kind: "audio", key: prepKey(projectId, sourceId, "audio.wav"), contentType: "audio/wav" },
    { kind: "proxy", key: prepKey(projectId, sourceId, "proxy.mp4"), contentType: "video/mp4" },
    { kind: "poster", key: prepKey(projectId, sourceId, "poster.jpg"), contentType: "image/jpeg" },
    ...Array.from({ length: THUMBNAIL_COUNT }, (_, i) => ({
      kind: "thumbnail" as const,
      key: prepKey(projectId, sourceId, `thumb-${String(i).padStart(2, "0")}.jpg`),
      contentType: "image/jpeg",
      index: i,
    })),
    {
      kind: "shot-boundaries",
      key: prepKey(projectId, sourceId, "shots.json"),
      contentType: "application/json",
    },
  ];
}

/** Streaming sha256 of a generated derivative (never buffers whole files). */
async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

function isProbeJson(value: unknown): value is ProbeSummaryJson {
  return typeof value === "object" && value !== null && "durationMs" in value;
}

/** Poster sits at 1 s (or mid-clip for very short sources). */
function posterAtSec(durationSec: number): number {
  return Math.max(0, Math.min(1, durationSec / 2));
}

/** Thumbnail `index` sits at the middle of its duration slice. */
function thumbnailAtSec(index: number, durationSec: number): number {
  return Math.max(0, (durationSec * (index + 0.5)) / THUMBNAIL_COUNT);
}

function derivativeProbeJson(
  derivative: PrepDerivative,
  durationSec: number,
): Record<string, string | number> | undefined {
  if (derivative.kind === "poster") return { timestampSec: posterAtSec(durationSec) };
  if (derivative.kind === "thumbnail") {
    return { timestampSec: thumbnailAtSec(derivative.index ?? 0, durationSec) };
  }
  return undefined;
}

/**
 * Materialize the acquired object once, ffprobe it, persist the
 * `MediaAsset kind:"source"` row Stage 11 bootstraps from, and generate the
 * FR-006 derivatives (audio wav, 360p proxy, poster, timeline thumbnails,
 * shot boundaries) — each as its own idempotent `MediaAsset` row.
 *
 * Idempotency is PER DERIVATIVE (S-D D3): a partially completed preparation
 * resumes without redoing the source hash or the derivatives already stored;
 * a fully prepared source returns without materializing anything.
 */
export async function executePreparation(
  deps: PipelineStageDeps,
  ctx: StageContext,
): Promise<StageArtifact> {
  const source = await loadSource(deps.prisma, ctx);
  if (
    source.mediaStatus !== "available" ||
    source.storageKey === null ||
    source.storageKey.length === 0 ||
    source.storageKey.startsWith(SCOPED_KEY_PREFIX)
  ) {
    throw new PermanentStageError(
      "Source media has not been acquired — run the acquisition stage first",
    );
  }
  const storageKey = source.storageKey;

  const existing = await deps.prisma.mediaAsset.findFirst({
    where: { kind: "source", storageKey },
    select: { id: true, sha256: true, probeJson: true },
  });

  const derivatives = prepDerivatives(ctx.projectId, ctx.sourceId);
  const presentRows = await deps.prisma.mediaAsset.findMany({
    where: { storageKey: { in: derivatives.map((d) => d.key) } },
    select: { storageKey: true, probeJson: true },
  });
  const presentByKey = new Map(presentRows.map((row) => [row.storageKey, row.probeJson]));
  const existingProbe = isProbeJson(existing?.probeJson) ? existing.probeJson : null;
  // A source without an audio stream has no audio derivative to wait for.
  const required =
    existingProbe !== null && existingProbe.hasAudio === false
      ? derivatives.filter((d) => d.kind !== "audio")
      : derivatives;
  const missing = required.filter((d) => !presentByKey.has(d.key));

  const shotCountFrom = (probeJson: unknown): number => {
    if (probeJson === null || typeof probeJson !== "object") return 0;
    const boundaries = (probeJson as { boundariesSec?: unknown }).boundariesSec;
    return Array.isArray(boundaries) ? boundaries.length : 0;
  };

  if (existing !== null && missing.length === 0) {
    // Fast path: source + every required derivative already persisted.
    return {
      reused: true,
      mediaAssetId: existing.id,
      sha256: existing.sha256,
      audio: presentByKey.has(prepKey(ctx.projectId, ctx.sourceId, "audio.wav")),
      proxy: presentByKey.has(prepKey(ctx.projectId, ctx.sourceId, "proxy.mp4")),
      poster: presentByKey.has(prepKey(ctx.projectId, ctx.sourceId, "poster.jpg")),
      thumbnails: derivatives.filter(
        (d) => d.kind === "thumbnail" && presentByKey.has(d.key),
      ).length,
      shotBoundaries: shotCountFrom(
        presentByKey.get(prepKey(ctx.projectId, ctx.sourceId, "shots.json")),
      ),
    };
  }

  const storage = requireStorage(deps);
  await mkdir(TMP_DIR, { recursive: true });
  const tmpPath = join(TMP_DIR, `prep-${ctx.sourceId}.mp4`);
  try {
    // Single pass: hash while materializing (a 3 h source is never buffered).
    const readStream = await storage.createReadStream(storageKey);
    const hash = createHash("sha256");
    const hasher = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(readStream, hasher, createWriteStream(tmpPath));

    let probe: ProbeSummaryJson;
    let sourceAssetId: string;
    let sha256: string;
    if (existing === null) {
      probe = await probeMediaFile(tmpPath);
      const bytes = (await stat(tmpPath)).size;
      sha256 = hash.digest("hex");
      const asset = await deps.prisma.mediaAsset.create({
        data: {
          projectId: ctx.projectId,
          kind: "source",
          bucket: bucketName(),
          storageKey,
          sha256,
          bytes: BigInt(bytes),
          contentType: "video/mp4",
          probeJson: probe,
          createdBy: null,
        },
        select: { id: true },
      });
      sourceAssetId = asset.id;
    } else {
      // Source row exists — never redo its hash; probe only if the legacy row
      // has no probeJson (derivatives need the duration/audio shape).
      sourceAssetId = existing.id;
      sha256 = existing.sha256;
      probe = existingProbe ?? (await probeMediaFile(tmpPath));
    }

    // ── FR-006 derivatives: generate only the missing ones (idempotent). ──
    const durationSec = probe.durationMs / 1000;
    let generatedShots: { threshold: number; boundariesSec: number[] } | null = null;
    for (const derivative of missing) {
      if (derivative.kind === "audio" && !probe.hasAudio) continue;
      const outPath = join(TMP_DIR, `prep-${ctx.sourceId}-${derivative.key.split("/").pop() ?? "out"}`);
      try {
        switch (derivative.kind) {
          case "audio":
            await deps.ffmpeg.extractAudioForTranscription(tmpPath, outPath);
            break;
          case "proxy":
            await deps.ffmpeg.createProxy(tmpPath, outPath);
            break;
          case "poster":
            await deps.ffmpeg.extractFrame(tmpPath, outPath, posterAtSec(durationSec));
            break;
          case "thumbnail":
            await deps.ffmpeg.extractFrame(
              tmpPath,
              outPath,
              thumbnailAtSec(derivative.index ?? 0, durationSec),
            );
            break;
          case "shot-boundaries": {
            const shots = await deps.ffmpeg.detectShotBoundaries(tmpPath);
            generatedShots = shots;
            await writeFile(outPath, JSON.stringify(shots), "utf8");
            break;
          }
        }
        await storage.uploadFromFile(outPath, derivative.key, derivative.contentType);
        const bytes = (await stat(outPath)).size;
        const derivativeProbe = derivativeProbeJson(derivative, durationSec);
        await deps.prisma.mediaAsset.create({
          data: {
            projectId: ctx.projectId,
            kind: derivative.kind,
            bucket: bucketName(),
            storageKey: derivative.key,
            sha256: await hashFile(outPath),
            bytes: BigInt(bytes),
            contentType: derivative.contentType,
            ...(derivativeProbe !== undefined ? { probeJson: derivativeProbe } : {}),
            createdBy: null,
          },
          select: { id: true },
        });
      } finally {
        await unlink(outPath).catch(() => undefined);
      }
    }

    const shotKey = prepKey(ctx.projectId, ctx.sourceId, "shots.json");
    const audioKey = prepKey(ctx.projectId, ctx.sourceId, "audio.wav");
    const proxyKey = prepKey(ctx.projectId, ctx.sourceId, "proxy.mp4");
    const posterKey = prepKey(ctx.projectId, ctx.sourceId, "poster.jpg");
    const generated = new Set(missing.map((d) => d.key));
    const have = (key: string): boolean => presentByKey.has(key) || generated.has(key);
    const shotProbe: unknown =
      generatedShots ?? (presentByKey.has(shotKey) ? presentByKey.get(shotKey) ?? null : null);

    return {
      reused: existing !== null,
      mediaAssetId: sourceAssetId,
      sha256,
      bytes: (await stat(tmpPath)).size,
      width: probe.width,
      height: probe.height,
      durationMs: probe.durationMs,
      hasAudio: probe.hasAudio,
      audio: probe.hasAudio && have(audioKey),
      proxy: have(proxyKey),
      poster: have(posterKey),
      thumbnails: derivatives.filter((d) => d.kind === "thumbnail" && have(d.key)).length,
      shotBoundaries: shotCountFrom(shotProbe),
    };
  } finally {
    await unlink(tmpPath).catch(() => undefined);
  }
}

/** ffprobe result in the exact shape v1 `probeFromAsset` consumes.
 *  A `type` alias (not an interface) so it carries the implicit index
 *  signature Prisma's `InputJsonObject` requires for `probeJson`. */
export type ProbeSummaryJson = {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  rotation: 0 | 90 | 180 | 270;
  sampleAspectRatio: string;
  pixelFormat: string;
  audioSampleRate?: number;
  audioChannels?: number;
};

function parseRateFraction(raw: unknown, fallback: number): number {
  if (typeof raw !== "string") return fallback;
  const [num, den] = raw.split("/");
  const n = Number(num);
  const d = den === undefined ? 1 : Number(den);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return fallback;
  const rate = n / d;
  return Number.isFinite(rate) && rate > 0 ? rate : fallback;
}

function parseRotation(stream: Record<string, unknown>): 0 | 90 | 180 | 270 {
  const candidates: unknown[] = [];
  const sideData = stream.side_data_list;
  if (Array.isArray(sideData)) {
    for (const entry of sideData) {
      if (entry !== null && typeof entry === "object" && "rotation" in entry) {
        candidates.push((entry as { rotation?: unknown }).rotation);
      }
    }
  }
  const tags = stream.tags;
  if (tags !== null && typeof tags === "object" && "rotate" in tags) {
    candidates.push((tags as { rotate?: unknown }).rotate);
  }
  for (const candidate of candidates) {
    const value = Number(candidate);
    if (Number.isFinite(value)) {
      const normalized = ((Math.round(value) % 360) + 360) % 360;
      if (normalized === 90 || normalized === 180 || normalized === 270) return normalized;
      if (normalized === 0) return 0;
    }
  }
  return 0;
}

function positiveInt(raw: unknown, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}

/**
 * Run ffprobe and validate its JSON output into `ProbeSummaryJson`. The argv
 * is a fixed literal array (never built from untrusted strings, AGENTS.md);
 * a malformed/unusable file is a permanent failure — retrying ffprobe on the
 * same bytes cannot succeed.
 */
export async function probeMediaFile(filePath: string): Promise<ProbeSummaryJson> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { maxBuffer: 8 * 1024 * 1024 },
    ));
  } catch (error) {
    throw new PermanentStageError(
      `ffprobe could not read the acquired media: ${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new PermanentStageError("ffprobe returned unparseable JSON for the acquired media");
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new PermanentStageError("ffprobe returned no stream information for the acquired media");
  }

  const { format, streams } = parsed as { format?: Record<string, unknown>; streams?: unknown };
  const streamList = Array.isArray(streams)
    ? (streams as Array<Record<string, unknown>>)
    : [];
  const video = streamList.find((s) => s.codec_type === "video");
  if (video === undefined) {
    throw new PermanentStageError("Acquired media has no video stream");
  }
  const audio = streamList.find((s) => s.codec_type === "audio");

  const durationSec =
    format !== undefined && typeof format.duration === "string" ? Number(format.duration) : NaN;
  const durationMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.floor(durationSec * 1000) : 1;

  const hasAudio = audio !== undefined;
  const result: ProbeSummaryJson = {
    durationMs: Math.max(1, durationMs),
    width: positiveInt(video.width, 1920),
    height: positiveInt(video.height, 1080),
    fps: parseRateFraction(video.r_frame_rate ?? video.avg_frame_rate, 30),
    hasAudio,
    rotation: parseRotation(video),
    sampleAspectRatio:
      typeof video.sample_aspect_ratio === "string" && video.sample_aspect_ratio.length > 0
        ? video.sample_aspect_ratio
        : "1:1",
    pixelFormat:
      typeof video.pix_fmt === "string" && video.pix_fmt.length > 0 ? video.pix_fmt : "yuv420p",
  };
  if (hasAudio && audio !== undefined) {
    const rate = Number(audio.sample_rate);
    const channels = Number(audio.channels);
    result.audioSampleRate = Number.isFinite(rate) && rate >= 1 ? Math.floor(rate) : 48_000;
    result.audioChannels = Number.isFinite(channels) && channels >= 1 ? Math.floor(channels) : 2;
  }
  return result;
}

// ─── Stage 04 — content understanding (ASR → ContentMap) ─────────────────────

export async function executeContentUnderstanding(
  deps: PipelineStageDeps,
  ctx: StageContext,
): Promise<StageArtifact> {
  // Reuses the Stage 04 worker entry point verbatim: it is already idempotent
  // (existing ContentMap short-circuits) and runtime-validates provider output.
  await processTranscriptionJob(
    {
      prisma: deps.prisma,
      provider: deps.transcription,
      ffmpeg: deps.ffmpeg,
      ytdlp: deps.ytdlp,
      storage: deps.storage,
    },
    { projectId: ctx.projectId, sourceId: ctx.sourceId },
  );
  const contentMap = await deps.prisma.contentMap.findFirst({
    where: { projectSourceId: ctx.sourceId },
    orderBy: { version: "desc" },
    select: { version: true, provider: true, model: true, language: true },
  });
  return {
    contentMapVersion: contentMap?.version ?? null,
    provider: contentMap?.provider ?? null,
    model: contentMap?.model ?? null,
    language: contentMap?.language ?? null,
  };
}

// ─── Stage 05+06 — moment discovery + ranking ────────────────────────────────

export async function executeSceneGeneration(
  deps: PipelineStageDeps,
  ctx: StageContext,
): Promise<StageArtifact> {
  const source = await loadSource(deps.prisma, ctx);
  if (source.sourceStatus === "error") {
    // A previous attempt recorded an actionable failure (e.g. unavailable
    // source, or no discovery strategy produced candidates); re-running
    // discovery without a change cannot fix it — permanent, no retry burn.
    throw new PermanentStageError(source.errorMessage ?? "Source analysis previously failed");
  }
  const result = await deps.sceneGeneration.generateScenes(ctx.projectId, ctx.sourceId);
  if (result.sourceStatus === "error") {
    // Zero candidates is a terminal, user-actionable outcome for this run
    // (heatmap absent AND no transcript-driven moment cleared the bar) —
    // fail the run with the recorded reason instead of "completing" empty.
    const detail = await deps.prisma.projectSource.findUnique({
      where: { id: ctx.sourceId },
      select: { errorMessage: true },
    });
    throw new PermanentStageError(
      detail?.errorMessage ?? "No discovery strategy produced candidate scenes",
    );
  }
  return { sceneCount: result.sceneCount, sourceStatus: result.sourceStatus };
}

// ─── Stage 07 — boundary optimization ────────────────────────────────────────

const REASON_CAP = 300;

/**
 * Snap every candidate of this source to sentence boundaries and clamp it to
 * the run's duration profile (FR-011). Rejected candidates keep their raw
 * boundaries and are marked `rejected` with the reason, so nothing is lost and
 * nothing contextless ships. Idempotent: an already-optimized scene is skipped.
 */
export async function executeBoundaryOptimization(
  deps: PipelineStageDeps,
  ctx: StageContext,
): Promise<StageArtifact> {
  const scenes = await deps.prisma.projectScene.findMany({
    where: { sourceId: ctx.sourceId },
    orderBy: [{ rank: "asc" }, { startTime: "asc" }],
  });
  if (scenes.length === 0) {
    return { skipped: "no_scenes", optimized: 0, rejected: 0 };
  }

  const contentMap = await deps.prisma.contentMap.findFirst({
    where: { projectSourceId: ctx.sourceId },
    orderBy: { version: "desc" },
    select: { version: true, segments: true },
  });
  if (contentMap === null) {
    // No transcript → nothing to snap against. Discovery still worked
    // (heatmap/fallback candidates), so the stage completes with a marker
    // instead of failing the run.
    return { skipped: "no_transcript", optimized: 0, rejected: 0, sceneCount: scenes.length };
  }
  const parsed = parseStoredTranscript(contentMap.segments);
  if (!parsed.ok) {
    return {
      skipped: "invalid_transcript",
      error: parsed.error.slice(0, REASON_CAP),
      optimized: 0,
      rejected: 0,
      sceneCount: scenes.length,
    };
  }

  let optimized = 0;
  let rejected = 0;
  let already = 0;

  for (const scene of scenes) {
    const analysis =
      scene.analysisJson !== null && typeof scene.analysisJson === "object"
        ? (scene.analysisJson as Record<string, unknown>)
        : {};
    if (analysis.optimized !== undefined) {
      already++;
      continue;
    }

    const result = optimizeBoundaries({
      startTime: scene.startTime,
      endTime: scene.endTime,
      segments: parsed.segments,
      durationProfile: ctx.settings.durationProfile,
    });

    if (result.ok) {
      await deps.prisma.projectScene.update({
        where: { id: scene.id },
        data: {
          startTime: result.startTime,
          endTime: result.endTime,
          duration: result.duration,
          analysisJson: {
            ...analysis,
            optimized: {
              original: { startTime: scene.startTime, endTime: scene.endTime },
              startTime: result.startTime,
              endTime: result.endTime,
              duration: result.duration,
              changed: result.changed,
              reason: result.reason,
            },
          },
        },
      });
      optimized++;
    } else {
      const reason = result.reason.slice(0, REASON_CAP);
      await deps.prisma.projectScene.update({
        where: { id: scene.id },
        data: {
          status: "rejected",
          errorMessage: reason,
          analysisJson: {
            ...analysis,
            optimized: {
              rejected: true,
              reason,
              original: { startTime: scene.startTime, endTime: scene.endTime },
            },
          },
        },
      });
      rejected++;
    }
  }

  return {
    optimized,
    rejected,
    already,
    sceneCount: scenes.length,
    transcriptVersion: contentMap.version,
    durationProfile: ctx.settings.durationProfile,
  };
}
