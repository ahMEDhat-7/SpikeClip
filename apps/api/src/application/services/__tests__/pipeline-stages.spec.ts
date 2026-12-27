import {
  MAX_SOURCE_DURATION_SECONDS,
  optimizeBoundaries,
} from "@spikeclip/shared";
import {
  PermanentStageError,
  executeAcquisition,
  executeBoundaryOptimization,
  executeContentUnderstanding,
  executePreparation,
  executeSceneGeneration,
  probeMediaFile,
  type PipelineStageDeps,
  type StageContext,
} from "../pipeline-stages";
import type { PrismaService } from "../../../infrastructure/database/prisma.service";
import type { FfmpegService } from "../../../infrastructure/external/ffmpeg.service";
import type { YtdlpService } from "../../../infrastructure/external/ytdlp.service";
import type { StorageService } from "../../../infrastructure/storage/storage.interface";
import type { TranscriptionProvider } from "../../../infrastructure/external/transcription/transcription-provider.interface";
import type { SceneGenerationService } from "../scene-generation.service";
import { createReadStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

jest.mock("../../../infrastructure/workers/content-understanding.worker", () => ({
  processTranscriptionJob: jest.fn().mockResolvedValue(undefined),
}));
import { processTranscriptionJob } from "../../../infrastructure/workers/content-understanding.worker";

/**
 * S-B — stage executors (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * Pins the failure classification that drives retry policy: rights, missing
 * media and unusable files are PERMANENT (no retry burn), while stage
 * idempotency (existing artifact short-circuit) is asserted for acquisition,
 * preparation and boundary optimization.
 */

const PROJECT_ID = "project-1";
const SOURCE_ID = "source-1";
const RUN_ID = "run-1";
const FULL_KEY = `sources/${PROJECT_ID}/${SOURCE_ID}/full.mp4`;

const ctx: StageContext = {
  runId: RUN_ID,
  projectId: PROJECT_ID,
  sourceId: SOURCE_ID,
  settings: {
    mode: "assisted",
    language: "auto",
    clipCount: 5,
    durationProfile: "30-60",
    objective: "general",
    outputProfile: "vertical-916",
    minQuality: 0.4,
    includeHeatmap: true,
  },
};

const SOURCE_ROW = {
  id: SOURCE_ID,
  projectId: PROJECT_ID,
  youtubeUrl: "https://www.youtube.com/watch?v=abc12345678",
  duration: 600,
  rightsConfirmed: true,
  mediaStatus: "pending",
  storageKey: null as string | null,
  sourceStatus: "ready",
  errorMessage: null as string | null,
};

interface PrismaMockShape {
  projectSource: { findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
  mediaAsset: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock };
  contentMap: { findFirst: jest.Mock };
  projectScene: { findMany: jest.Mock; update: jest.Mock };
}

function createPrismaMock(): PrismaMockShape {
  return {
    projectSource: {
      findFirst: jest.fn().mockResolvedValue(SOURCE_ROW),
      findUnique: jest.fn().mockResolvedValue(SOURCE_ROW),
      update: jest.fn().mockResolvedValue(undefined),
    },
    mediaAsset: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: "asset-1" }),
    },
    contentMap: { findFirst: jest.fn().mockResolvedValue(null) },
    projectScene: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue(undefined),
    },
  };
}

function depsWith(
  prisma: PrismaMockShape,
  over: Partial<PipelineStageDeps> = {},
): PipelineStageDeps {
  return {
    prisma: prisma as unknown as PrismaService,
    ffmpeg: {} as FfmpegService,
    transcription: {} as TranscriptionProvider,
    sceneGeneration: {} as SceneGenerationService,
    ...over,
  };
}

function ytdlpMock(): YtdlpService {
  return { downloadSection: jest.fn().mockResolvedValue(undefined) } as unknown as YtdlpService;
}

function storageMock(): StorageService {
  return {
    uploadFromFile: jest.fn().mockResolvedValue(FULL_KEY),
    createReadStream: jest.fn(),
  } as unknown as StorageService;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("executeAcquisition (stage 02)", () => {
  it("refuses to acquire without a recorded rights assertion (FR-004)", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({ ...SOURCE_ROW, rightsConfirmed: false });

    await expect(executeAcquisition(depsWith(prisma), ctx)).rejects.toBeInstanceOf(
      PermanentStageError,
    );
    await expect(
      executeAcquisition(depsWith(prisma), ctx),
    ).rejects.toThrow(/Rights are not confirmed/);
  });

  it("rejects sources above the 3-hour platform cap with an actionable message", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      duration: MAX_SOURCE_DURATION_SECONDS + 1,
    });

    await expect(executeAcquisition(depsWith(prisma), ctx)).rejects.toThrow(
      /maximum supported source duration/,
    );
  });

  it("short-circuits when the full source is already in storage", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: FULL_KEY,
    });
    const ytdlp = ytdlpMock();
    const storage = storageMock();

    const result = await executeAcquisition(depsWith(prisma, { ytdlp, storage }), ctx);

    expect(result).toEqual({ reused: true, storageKey: FULL_KEY, durationSec: 600 });
    expect(ytdlp.downloadSection).not.toHaveBeenCalled();
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });

  it("re-acquires when a legacy scoped key is present (render needs the full object)", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: "sources/scoped/legacy-section.mp4",
    });
    const ytdlp = ytdlpMock();
    const storage = storageMock();

    const result = await executeAcquisition(depsWith(prisma, { ytdlp, storage }), ctx);

    expect(result).toMatchObject({ reused: false, storageKey: FULL_KEY });
    expect(ytdlp.downloadSection).toHaveBeenCalledTimes(1);
  });

  it("fails permanently when yt-dlp is not configured", async () => {
    const prisma = createPrismaMock();
    await expect(executeAcquisition(depsWith(prisma), ctx)).rejects.toThrow(
      /yt-dlp is not configured/,
    );
  });

  it("resolves a missing duration before acquisition and persists the real duration", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({ ...SOURCE_ROW, duration: 0 });
    const ytdlp = {
      downloadSection: jest.fn().mockResolvedValue(undefined),
      extractMetadata: jest.fn().mockResolvedValue({ duration: 900 }),
    } as unknown as YtdlpService;
    const storage = storageMock();

    const result = await executeAcquisition(depsWith(prisma, { ytdlp, storage }), ctx);

    expect(result).toMatchObject({ durationSec: 900 });
    expect(ytdlp.downloadSection).toHaveBeenCalledWith(
      SOURCE_ROW.youtubeUrl,
      0,
      900,
      expect.any(String),
    );
    expect(prisma.projectSource.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ duration: 900, mediaStatus: "available" }),
    }));
  });

  it("refuses to acquire when the provider cannot determine a safe duration", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({ ...SOURCE_ROW, duration: null });
    const ytdlp = {
      downloadSection: jest.fn(),
      extractMetadata: jest.fn().mockResolvedValue({ duration: undefined }),
    } as unknown as YtdlpService;

    await expect(executeAcquisition(depsWith(prisma, { ytdlp, storage: storageMock() }), ctx))
      .rejects.toBeInstanceOf(PermanentStageError);
    expect(ytdlp.downloadSection).not.toHaveBeenCalled();
  });

  it("downloads the whole source and records availability", async () => {
    const prisma = createPrismaMock();
    const ytdlp = ytdlpMock();
    const storage = storageMock();

    const result = await executeAcquisition(depsWith(prisma, { ytdlp, storage }), ctx);

    expect(result).toMatchObject({ reused: false, storageKey: FULL_KEY });
    expect(ytdlp.downloadSection).toHaveBeenCalledWith(
      SOURCE_ROW.youtubeUrl,
      0,
      600,
      expect.stringContaining(`acq-${SOURCE_ID}`),
    );
    expect(storage.uploadFromFile).toHaveBeenCalledWith(
      expect.stringContaining(`acq-${SOURCE_ID}`),
      FULL_KEY,
      "video/mp4",
    );
    expect(prisma.projectSource.update).toHaveBeenCalledWith({
      where: { id: SOURCE_ID },
      data: { mediaStatus: "available", storageKey: FULL_KEY, errorMessage: null },
    });
  });
});

describe("executePreparation (stage 03)", () => {
  it("fails permanently until media has been acquired", async () => {
    const prisma = createPrismaMock();
    await expect(executePreparation(depsWith(prisma), ctx)).rejects.toThrow(
      /has not been acquired/,
    );
  });

  it("rejects a legacy scoped key (never probe a section marker)", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: "sources/scoped/legacy-section.mp4",
    });
    await expect(executePreparation(depsWith(prisma), ctx)).rejects.toThrow(
      /has not been acquired/,
    );
  });

  it("short-circuits when the source MediaAsset and every derivative exist (idempotent)", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: FULL_KEY,
    });
    prisma.mediaAsset.findFirst.mockResolvedValue({
      id: "asset-1",
      sha256: "abc",
      probeJson: {},
    });
    // S-D D3: all 14 derivative objects (audio, proxy, poster, 10 thumbs,
    // shot boundaries) are already persisted → fast path, nothing runs.
    prisma.mediaAsset.findMany.mockResolvedValue([
      { storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/prep/audio.wav`, probeJson: null },
      { storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/prep/proxy.mp4`, probeJson: null },
      { storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/prep/poster.jpg`, probeJson: { timestampSec: 1 } },
      ...Array.from({ length: 10 }, (_, i) => ({
        storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/prep/thumb-${String(i).padStart(2, "0")}.jpg`,
        probeJson: { timestampSec: i },
      })),
      {
        storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/prep/shots.json`,
        probeJson: { threshold: 0.3, boundariesSec: [1.5, 3.25] },
      },
    ]);
    const storage = storageMock();

    const result = await executePreparation(depsWith(prisma, { storage }), ctx);

    expect(result).toEqual({
      reused: true,
      mediaAssetId: "asset-1",
      sha256: "abc",
      audio: true,
      proxy: true,
      poster: true,
      thumbnails: 10,
      shotBoundaries: 2,
    });
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
  });

  // ── S-D D3 — FR-006 derivatives ────────────────────────────────────────────

  /** Real 2 s fixture (moving video + tone) so ffprobe accepts the materialized copy. */
  async function makeTinyFixture(): Promise<string> {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const execFileAsync = promisify(execFile);
    const dir = "/tmp/opencode/m109/pipeline-stages";
    await mkdir(dir, { recursive: true });
    const path = join(dir, `prep-fixture-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);
    await execFileAsync(
      "ffmpeg",
      [
        "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", path,
      ],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return path;
  }

  function derivativeFfmpegMock() {
    return {
      extractAudioForTranscription: jest.fn((_i: string, out: string) => writeFile(out, "RIFF")),
      createProxy: jest.fn((_i: string, out: string) => writeFile(out, "mp4")),
      extractFrame: jest.fn((_i: string, out: string) => writeFile(out, "jpg")),
      detectShotBoundaries: jest.fn(async () => ({ threshold: 0.3, boundariesSec: [0.5, 1.25] })),
    };
  }

  function fixtureStorage(fixture: string) {
    return {
      createReadStream: jest.fn(() => createReadStream(fixture)),
      uploadFromFile: jest.fn().mockResolvedValue("ok"),
    };
  }

  const PREP = `sources/${PROJECT_ID}/${SOURCE_ID}/prep`;

  it("generates every missing FR-006 derivative as its own MediaAsset row", async () => {
    const fixture = await makeTinyFixture();
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: FULL_KEY,
    });
    const storage = fixtureStorage(fixture);
    const ffmpeg = derivativeFfmpegMock();
    try {
      const result = await executePreparation(
        depsWith(prisma, {
          storage: storage as unknown as StorageService,
          ffmpeg: ffmpeg as unknown as FfmpegService,
        }),
        ctx,
      );

      expect(result.reused).toBe(false);
      expect(result.hasAudio).toBe(true);
      expect(result.audio).toBe(true);
      expect(result.proxy).toBe(true);
      expect(result.poster).toBe(true);
      expect(result.thumbnails).toBe(10);
      expect(result.shotBoundaries).toBe(2);

      // 1 source row + audio + proxy + poster + 10 thumbnails + shots = 15.
      expect(prisma.mediaAsset.create).toHaveBeenCalledTimes(15);
      const kinds = prisma.mediaAsset.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { data: { kind: string } }).data.kind,
      );
      expect(kinds.filter((k: string) => k === "source")).toHaveLength(1);
      expect(kinds.filter((k: string) => k === "thumbnail")).toHaveLength(10);
      for (const kind of ["audio", "proxy", "poster", "shot-boundaries"]) {
        expect(kinds.filter((k: string) => k === kind)).toHaveLength(1);
      }
      // Every derivative object was uploaded under its deterministic prep key.
      const uploaded = storage.uploadFromFile.mock.calls.map((c: unknown[]) => c[1] as string);
      expect(uploaded).toHaveLength(14);
      expect(uploaded.every((k: string) => k.startsWith(`${PREP}/`))).toBe(true);
      expect(ffmpeg.detectShotBoundaries).toHaveBeenCalledTimes(1);
    } finally {
      await rm(fixture, { force: true }).catch(() => undefined);
    }
  }, 120_000);

  it("resumes per-derivative: an existing source redoes only the missing objects", async () => {
    const fixture = await makeTinyFixture();
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: FULL_KEY,
    });
    prisma.mediaAsset.findFirst.mockResolvedValue({
      id: "asset-1",
      sha256: "abc",
      probeJson: {
        durationMs: 2000, width: 320, height: 240, fps: 30, hasAudio: true,
        rotation: 0, sampleAspectRatio: "1:1", pixelFormat: "yuv420p",
      },
    });
    // Partially prepared: audio + proxy exist, everything else is missing.
    prisma.mediaAsset.findMany.mockResolvedValue([
      { storageKey: `${PREP}/audio.wav`, probeJson: null },
      { storageKey: `${PREP}/proxy.mp4`, probeJson: null },
    ]);
    const storage = fixtureStorage(fixture);
    const ffmpeg = derivativeFfmpegMock();
    try {
      const result = await executePreparation(
        depsWith(prisma, {
          storage: storage as unknown as StorageService,
          ffmpeg: ffmpeg as unknown as FfmpegService,
        }),
        ctx,
      );

      expect(result.reused).toBe(true);
      expect(result.mediaAssetId).toBe("asset-1");
      expect(result.sha256).toBe("abc");
      // Missing set = poster + 10 thumbnails + shots (12 rows); source and
      // the existing derivatives are never redone.
      expect(prisma.mediaAsset.create).toHaveBeenCalledTimes(12);
      expect(ffmpeg.extractAudioForTranscription).not.toHaveBeenCalled();
      expect(ffmpeg.createProxy).not.toHaveBeenCalled();
      expect(ffmpeg.extractFrame).toHaveBeenCalledTimes(11); // poster + 10 thumbs
      expect(ffmpeg.detectShotBoundaries).toHaveBeenCalledTimes(1);
      expect(result.thumbnails).toBe(10);
    } finally {
      await rm(fixture, { force: true }).catch(() => undefined);
    }
  }, 120_000);

  it("a silent source needs no audio derivative (fast path, no materialization)", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      mediaStatus: "available",
      storageKey: FULL_KEY,
    });
    prisma.mediaAsset.findFirst.mockResolvedValue({
      id: "asset-1",
      sha256: "abc",
      probeJson: {
        durationMs: 2000, width: 320, height: 240, fps: 30, hasAudio: false,
        rotation: 0, sampleAspectRatio: "1:1", pixelFormat: "yuv420p",
      },
    });
    prisma.mediaAsset.findMany.mockResolvedValue([
      { storageKey: `${PREP}/proxy.mp4`, probeJson: null },
      { storageKey: `${PREP}/poster.jpg`, probeJson: { timestampSec: 1 } },
      ...Array.from({ length: 10 }, (_, i) => ({
        storageKey: `${PREP}/thumb-${String(i).padStart(2, "0")}.jpg`,
        probeJson: { timestampSec: i },
      })),
      { storageKey: `${PREP}/shots.json`, probeJson: { threshold: 0.3, boundariesSec: [1] } },
    ]);
    const storage = storageMock();

    const result = await executePreparation(depsWith(prisma, { storage }), ctx);

    expect(result).toEqual({
      reused: true,
      mediaAssetId: "asset-1",
      sha256: "abc",
      audio: false,
      proxy: true,
      poster: true,
      thumbnails: 10,
      shotBoundaries: 1,
    });
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
  });
});

describe("probeMediaFile", () => {
  it("maps an unreadable file to a PERMANENT failure (retrying the same bytes cannot help)", async () => {
    await expect(probeMediaFile("/nonexistent/definitely-missing.mp4")).rejects.toBeInstanceOf(
      PermanentStageError,
    );
  });
});

describe("executeContentUnderstanding (stage 04)", () => {
  it("delegates to the transcription job and reports ContentMap provenance", async () => {
    const prisma = createPrismaMock();
    prisma.contentMap.findFirst.mockResolvedValue({
      version: 3,
      provider: "openai-compatible",
      model: "whisper-1",
      language: "ar",
    });

    const artifact = await executeContentUnderstanding(depsWith(prisma), ctx);

    expect(processTranscriptionJob).toHaveBeenCalledWith(
      expect.objectContaining({ prisma: prisma }),
      { projectId: PROJECT_ID, sourceId: SOURCE_ID },
    );
    expect(artifact).toEqual({
      contentMapVersion: 3,
      provider: "openai-compatible",
      model: "whisper-1",
      language: "ar",
    });
  });
});

describe("executeSceneGeneration (stage 05+06)", () => {
  it("fails permanently with the recorded reason when a previous attempt errored", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      sourceStatus: "error",
      errorMessage: "Source is unavailable in your region",
    });
    const sceneGeneration = {
      generateScenes: jest.fn().mockResolvedValue({ sceneCount: 0, sourceStatus: "error" }),
    } as unknown as SceneGenerationService;

    await expect(
      executeSceneGeneration(depsWith(prisma, { sceneGeneration }), ctx),
    ).rejects.toThrow(/unavailable in your region/);
    expect(sceneGeneration.generateScenes).not.toHaveBeenCalled();
  });

  it("fails the run when discovery produces zero candidates", async () => {
    const prisma = createPrismaMock();
    prisma.projectSource.findUnique.mockResolvedValue({
      errorMessage: "No discovery strategy produced candidate scenes",
    });
    const sceneGeneration = {
      generateScenes: jest.fn().mockResolvedValue({ sceneCount: 0, sourceStatus: "error" }),
    } as unknown as SceneGenerationService;

    await expect(
      executeSceneGeneration(depsWith(prisma, { sceneGeneration }), ctx),
    ).rejects.toThrow(/No discovery strategy produced candidate scenes/);
  });

  it("returns the discovery artifact on success", async () => {
    const prisma = createPrismaMock();
    const sceneGeneration = {
      generateScenes: jest.fn().mockResolvedValue({ sceneCount: 7, sourceStatus: "completed" }),
    } as unknown as SceneGenerationService;

    const artifact = await executeSceneGeneration(depsWith(prisma, { sceneGeneration }), ctx);

    expect(sceneGeneration.generateScenes).toHaveBeenCalledWith(PROJECT_ID, SOURCE_ID);
    expect(artifact).toEqual({ sceneCount: 7, sourceStatus: "completed" });
  });

  it("propagates unexpected discovery errors (transient → retried by the worker)", async () => {
    const prisma = createPrismaMock();
    const sceneGeneration = {
      generateScenes: jest.fn().mockRejectedValue(new Error("yt-dlp timed out")),
    } as unknown as SceneGenerationService;

    await expect(
      executeSceneGeneration(depsWith(prisma, { sceneGeneration }), ctx),
    ).rejects.toThrow("yt-dlp timed out");
  });
});

describe("executeBoundaryOptimization (stage 07)", () => {
  const SEGMENTS = [
    { start: 0, end: 10, text: "first sentence" },
    { start: 10, end: 20, text: "second sentence" },
    { start: 20, end: 40, text: "third sentence" },
  ];

  function sceneRow(over: Record<string, unknown> = {}) {
    return {
      id: "scene-1",
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      startTime: 10,
      endTime: 40,
      duration: 30,
      rank: 1,
      status: "discovered",
      errorMessage: null,
      analysisJson: null,
      ...over,
    };
  }

  it("completes as a no-op when discovery produced no candidates", async () => {
    const prisma = createPrismaMock();
    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);
    expect(result).toEqual({ skipped: "no_scenes", optimized: 0, rejected: 0 });
  });

  it("marks the stage skipped when there is no transcript to snap against", async () => {
    const prisma = createPrismaMock();
    prisma.projectScene.findMany.mockResolvedValue([sceneRow()]);

    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);

    expect(result).toMatchObject({ skipped: "no_transcript", sceneCount: 1 });
    expect(prisma.projectScene.update).not.toHaveBeenCalled();
  });

  it("marks the stage skipped when the stored transcript is invalid (never trusts data)", async () => {
    const prisma = createPrismaMock();
    prisma.projectScene.findMany.mockResolvedValue([sceneRow()]);
    prisma.contentMap.findFirst.mockResolvedValue({ version: 1, segments: [{ bogus: true }] });

    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);

    expect(result).toMatchObject({ skipped: "invalid_transcript", sceneCount: 1 });
    expect(prisma.projectScene.update).not.toHaveBeenCalled();
  });

  it("writes optimized boundaries plus the non-destructive original into analysisJson", async () => {
    const prisma = createPrismaMock();
    // Exact sentence boundaries + already inside the 30-60 profile: the
    // optimizer must NOT move the cut (±EPSILON guard).
    prisma.projectScene.findMany.mockResolvedValue([sceneRow({ startTime: 10, endTime: 40 })]);
    prisma.contentMap.findFirst.mockResolvedValue({ version: 2, segments: SEGMENTS });

    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);

    expect(result).toMatchObject({ optimized: 1, rejected: 0 });
    const update = prisma.projectScene.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: "scene-1" });
    expect(update.data.startTime).toBe(10);
    expect(update.data.endTime).toBe(40);
    expect(update.data.analysisJson.optimized).toMatchObject({
      startTime: 10,
      endTime: 40,
      changed: false,
    });
    expect(update.data.analysisJson.optimized.original).toEqual({ startTime: 10, endTime: 40 });

    // The persisted values must equal what the shared optimizer computes —
    // the stage is a thin, faithful application of the shared contract.
    const expected = optimizeBoundaries({
      startTime: 10,
      endTime: 40,
      segments: SEGMENTS,
      durationProfile: "30-60",
    });
    expect(expected.ok).toBe(true);
    if (expected.ok) {
      expect(update.data.startTime).toBe(expected.startTime);
      expect(update.data.endTime).toBe(expected.endTime);
    }
  });

  it("rejects a candidate that cannot reach the profile minimum, keeping raw boundaries", async () => {
    const prisma = createPrismaMock();
    prisma.projectScene.findMany.mockResolvedValue([
      sceneRow({ startTime: 5, endTime: 10, duration: 5 }),
    ]);
    prisma.contentMap.findFirst.mockResolvedValue({
      version: 2,
      segments: [{ start: 0, end: 10, text: "only ten seconds of speech" }],
    });

    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);

    expect(result).toMatchObject({ optimized: 0, rejected: 1 });
    const update = prisma.projectScene.update.mock.calls[0][0];
    expect(update.data.status).toBe("rejected");
    expect(update.data.errorMessage).toMatch(/No coherent content/);
    expect(update.data.analysisJson.optimized).toMatchObject({ rejected: true });
    // Raw boundaries are preserved for review — rejection never mutates them.
    expect(update.data.startTime).toBeUndefined();
    expect(update.data.endTime).toBeUndefined();
  });

  it("is idempotent: an already-optimized scene is skipped", async () => {
    const prisma = createPrismaMock();
    prisma.projectScene.findMany.mockResolvedValue([
      sceneRow({ analysisJson: { optimized: { startTime: 10, endTime: 40 } } }),
    ]);
    prisma.contentMap.findFirst.mockResolvedValue({ version: 2, segments: SEGMENTS });

    const result = await executeBoundaryOptimization(depsWith(prisma), ctx);

    expect(result).toMatchObject({ optimized: 0, rejected: 0, already: 1 });
    expect(prisma.projectScene.update).not.toHaveBeenCalled();
  });
});
