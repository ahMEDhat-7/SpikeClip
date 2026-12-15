import { UnrecoverableError } from "bullmq";
import { Readable } from "node:stream";
import {
  processTranscriptionJob,
  type TranscriptionDeps,
} from "../content-understanding.worker";
import type { PrismaService } from "../../database/prisma.service";
import type { FfmpegService } from "../../external/ffmpeg.service";
import type { YtdlpService } from "../../external/ytdlp.service";
import type { StorageService } from "../../storage/storage.interface";
import {
  TranscriptionError,
  TranscriptionUnavailableError,
  type TranscriptionProvider,
} from "../../external/transcription/transcription-provider.interface";

const PROJECT_ID = "project-1";
const SOURCE_ID = "source-1";

const SOURCE_ROW = {
  id: SOURCE_ID,
  projectId: PROJECT_ID,
  youtubeUrl: "https://www.youtube.com/watch?v=abc12345678",
  duration: 600,
  mediaStatus: "available",
  storageKey: "sources/project-1/source-1/full.mp4",
};

function createPrismaMock(options?: { existingContentMap?: { id: string; version: number } | null }) {
  const existing = options?.existingContentMap === undefined ? null : options.existingContentMap;
  return {
    projectSource: {
      findUnique: jest.fn().mockResolvedValue(SOURCE_ROW),
    },
    contentMap: {
      findFirst: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue({ id: "cm-1" }),
    },
  } as unknown as PrismaService & {
    projectSource: { findUnique: jest.Mock };
    contentMap: { findFirst: jest.Mock; create: jest.Mock };
  };
}

function createProviderMock(overrides?: Partial<TranscriptionProvider>): TranscriptionProvider {
  return {
    providerId: "test-provider",
    isAvailable: jest.fn().mockReturnValue(true),
    transcribe: jest.fn().mockResolvedValue({
      provider: "test-provider",
      model: "test-model",
      language: "ar",
      segments: [{ start: 0, end: 1, text: "أهلا", direction: "rtl" }],
    }),
    ...overrides,
  } as TranscriptionProvider;
}

function createFfmpegMock(): FfmpegService {
  return {
    extractAudioForTranscription: jest.fn().mockResolvedValue(undefined),
  } as unknown as FfmpegService;
}

function createStorageMock(): StorageService {
  return {
    createReadStream: jest.fn().mockImplementation(() => Readable.from(Buffer.from("media"))),
  } as unknown as StorageService;
}

function createDeps(overrides?: Partial<TranscriptionDeps>): TranscriptionDeps {
  return {
    prisma: createPrismaMock(),
    provider: createProviderMock(),
    ffmpeg: createFfmpegMock(),
    storage: createStorageMock(),
    ...overrides,
  };
}

describe("processTranscriptionJob", () => {
  it("persists a ContentMap with provenance after transcription", async () => {
    const prisma = createPrismaMock();
    const deps = createDeps({ prisma });

    await processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID });

    expect(prisma.contentMap.create).toHaveBeenCalledTimes(1);
    const data = (prisma.contentMap.create as jest.Mock).mock.calls[0]?.[0]?.data;
    expect(data).toMatchObject({
      projectId: PROJECT_ID,
      projectSourceId: SOURCE_ID,
      version: 1,
      provider: "test-provider",
      model: "test-model",
      language: "ar",
    });
    expect(Array.isArray(data.segments)).toBe(true);
    expect(data.provenanceJson).toMatchObject({ provider: "test-provider", segmentCount: 1 });
    expect(deps.ffmpeg.extractAudioForTranscription).toHaveBeenCalledTimes(1);
  });

  it("is idempotent: skips entirely when a ContentMap already exists", async () => {
    const prisma = createPrismaMock({ existingContentMap: { id: "cm-1", version: 1 } });
    const deps = createDeps({ prisma });

    await processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID });

    expect(prisma.contentMap.create).not.toHaveBeenCalled();
    expect(deps.provider.transcribe).not.toHaveBeenCalled();
    expect(deps.ffmpeg.extractAudioForTranscription).not.toHaveBeenCalled();
  });

  it("treats a concurrent unique-violation as success (at-least-once delivery)", async () => {
    const prisma = createPrismaMock();
    (prisma.contentMap.create as jest.Mock).mockRejectedValue(
      Object.assign(new Error("unique constraint"), { code: "P2002" }),
    );
    const deps = createDeps({ prisma });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).resolves.toBeUndefined();
  });

  it("fails permanently when the source does not exist or belongs to another project", async () => {
    const prisma = createPrismaMock();
    (prisma.projectSource.findUnique as jest.Mock).mockResolvedValue(null);
    const deps = createDeps({ prisma });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    (prisma.projectSource.findUnique as jest.Mock).mockResolvedValue({ ...SOURCE_ROW, projectId: "other" });
    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(prisma.contentMap.create).not.toHaveBeenCalled();
  });

  it("fails permanently when the ASR provider is not configured", async () => {
    const deps = createDeps({ provider: createProviderMock({ isAvailable: jest.fn().mockReturnValue(false) }) });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(deps.provider.transcribe).not.toHaveBeenCalled();
  });

  it("fails permanently on malformed job payloads", async () => {
    const deps = createDeps();
    await expect(processTranscriptionJob(deps, null)).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(processTranscriptionJob(deps, {})).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      processTranscriptionJob(deps, { projectId: "", sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(deps.provider.transcribe).not.toHaveBeenCalled();
  });

  it("propagates transient provider errors so the queue can retry", async () => {
    const deps = createDeps({
      provider: createProviderMock({
        transcribe: jest.fn().mockRejectedValue(new TranscriptionError("boom", true)),
      }),
    });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toThrow("boom");
    // Nothing persisted on a failed attempt — the retry starts clean.
    expect(deps.prisma.contentMap.create).not.toHaveBeenCalled();
  });

  it("propagates unavailable-provider errors from transcribe", async () => {
    const deps = createDeps({
      provider: createProviderMock({
        transcribe: jest.fn().mockRejectedValue(new TranscriptionUnavailableError("set ASR_API_KEY")),
      }),
    });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(TranscriptionUnavailableError);
  });

  it("does not write sourceStatus — transcription never mutates source state", async () => {
    const prisma = createPrismaMock();
    const deps = createDeps({ prisma });

    await processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID });

    // The Prisma mock only exposes projectSource.findUnique (a read). Any
    // attempted update would throw a TypeError and fail the job.
    expect((prisma.projectSource as unknown as { update?: jest.Mock }).update).toBeUndefined();
  });

  it("falls back to yt-dlp when the storage object is unreadable", async () => {
    const prisma = createPrismaMock();
    const storage = {
      createReadStream: jest.fn().mockRejectedValue(new Error("NoSuchKey")),
    } as unknown as StorageService;
    const ytdlp = {
      downloadSection: jest.fn().mockResolvedValue(undefined),
    } as unknown as YtdlpService;
    const deps = createDeps({ prisma, storage, ytdlp });

    await processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID });

    expect(ytdlp.downloadSection).toHaveBeenCalledWith(
      SOURCE_ROW.youtubeUrl,
      0,
      SOURCE_ROW.duration,
      expect.stringContaining(SOURCE_ID),
    );
    expect(prisma.contentMap.create).toHaveBeenCalledTimes(1);
  });

  it("fails permanently when the storage object is unreadable and yt-dlp is absent", async () => {
    const storage = {
      createReadStream: jest.fn().mockRejectedValue(new Error("NoSuchKey")),
    } as unknown as StorageService;
    const deps = createDeps({ storage });

    await expect(
      processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(deps.provider.transcribe).not.toHaveBeenCalled();
  });

  it("downloads via yt-dlp for scoped (not-yet-fetched) media", async () => {
    const prisma = createPrismaMock();
    (prisma.projectSource.findUnique as jest.Mock).mockResolvedValue({
      ...SOURCE_ROW,
      storageKey: `sources/scoped/${SOURCE_ID}`,
    });
    const storage = { createReadStream: jest.fn() } as unknown as StorageService;
    const ytdlp = {
      downloadSection: jest.fn().mockResolvedValue(undefined),
    } as unknown as YtdlpService;
    const deps = createDeps({ prisma, storage, ytdlp });

    await processTranscriptionJob(deps, { projectId: PROJECT_ID, sourceId: SOURCE_ID });

    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(ytdlp.downloadSection).toHaveBeenCalledTimes(1);
    expect(prisma.contentMap.create).toHaveBeenCalledTimes(1);
  });
});
