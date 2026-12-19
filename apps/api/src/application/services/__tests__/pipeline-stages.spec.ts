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
  mediaAsset: { findFirst: jest.Mock; create: jest.Mock };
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

  it("short-circuits when the source MediaAsset already exists (idempotent)", async () => {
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
    const storage = storageMock();

    const result = await executePreparation(depsWith(prisma, { storage }), ctx);

    expect(result).toEqual({ reused: true, mediaAssetId: "asset-1", sha256: "abc" });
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
