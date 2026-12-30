import { BadRequestException } from "@nestjs/common";
import { ProjectExportService } from "../project-export.service";

const scene = (id: string, sourceId = `source-${id}`) => ({
  id,
  projectId: "project-1",
  sourceId,
  duration: 12,
  startTime: 2,
  endTime: 14,
});

const source = (id: string) => ({
  id,
  projectId: "project-1",
  rightsConfirmed: true,
  mediaStatus: "available",
  storageKey: `uploads/test/${id}/original.mp4`,
  youtubeUrl: `https://www.youtube.com/watch?v=${id}`,
});

type SourceFixture = Omit<ReturnType<typeof source>, "storageKey"> & { storageKey: string | null };

function makeService(options: {
  scenes?: Array<ReturnType<typeof scene> | null>;
  sources?: Array<SourceFixture | null>;
  incrementClips?: jest.Mock;
  queue?: jest.Mock;
} = {}) {
  const scenes = options.scenes ?? [scene("scene-1")];
  const sources = options.sources ?? [source("source-scene-1")];
  const sceneRepo = {
    findById: jest.fn().mockImplementation(async (id: string) => scenes.find((item) => item?.id === id) ?? null),
  };
  const sourceRepo = {
    findById: jest.fn().mockImplementation(async (id: string) => sources.find((item) => item?.id === id) ?? null),
  };
  let nextClip = 0;
  const clipRepo = {
    create: jest.fn().mockImplementation(async () => ({ id: `clip-${++nextClip}` })),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const userRepo = {
    findById: jest.fn().mockResolvedValue({ clipsLimit: 10, clipsUsed: 0, analysesResetAt: new Date("2026-12-01T00:00:00.000Z") }),
    checkAndResetMonthlyUsage: jest.fn().mockResolvedValue(undefined),
    incrementClips: options.incrementClips ?? jest.fn().mockResolvedValue(true),
    decrementClips: jest.fn().mockResolvedValue(true),
  };
  const access = { requireExport: jest.fn().mockResolvedValue(undefined) };
  const queueService = {
    addProjectExportJob: options.queue ?? jest.fn().mockResolvedValue(undefined),
  };
  const prismaTransactionClient = {
    generatedClip: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    outboxEvent: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    ...prismaTransactionClient,
    $transaction: jest.fn(async (callback: (tx: never) => Promise<unknown>) =>
      callback(prismaTransactionClient as never)),
  };
  const service = new ProjectExportService(
    sourceRepo as never,
    sceneRepo as never,
    clipRepo as never,
    userRepo as never,
    access as never,
    queueService as never,
    prisma as never,
  );
  return { service, sceneRepo, sourceRepo, clipRepo, userRepo, access, queueService, prisma };
}

describe("ProjectExportService", () => {
  it("rejects empty and duplicate scene selections before reserving quota", async () => {
    const { service, userRepo } = makeService();
    await expect(service.exportClips("user-1", "project-1", [])).rejects.toThrow(BadRequestException);
    await expect(service.exportClips("user-1", "project-1", ["scene-1", "scene-1"])).rejects.toThrow(BadRequestException);
    expect(userRepo.incrementClips).not.toHaveBeenCalled();
  });

  it("rejects scenes that do not belong to the requested project", async () => {
    const foreignScene = { ...scene("scene-foreign"), projectId: "project-2" };
    const { service, userRepo } = makeService({ scenes: [foreignScene] });
    await expect(service.exportClips("user-1", "project-1", ["scene-foreign"])).rejects.toThrow(
      "do not belong to this project",
    );
    expect(userRepo.incrementClips).not.toHaveBeenCalled();
  });

  it("requires a project-owned source with confirmed processing rights", async () => {
    const unconfirmed = { ...source("source-scene-1"), rightsConfirmed: false };
    const { service, userRepo } = makeService({ sources: [unconfirmed] });
    await expect(service.exportClips("user-1", "project-1", ["scene-1"])).rejects.toThrow(
      "confirmed processing rights",
    );
    expect(userRepo.incrementClips).not.toHaveBeenCalled();
  });

  it("rejects exports when the authorized original media has not been uploaded", async () => {
    const metadataOnly = {
      ...source("source-scene-1"),
      mediaStatus: "pending",
      storageKey: null,
    };
    const { service, userRepo, clipRepo, queueService } = makeService({
      sources: [metadataOnly],
    });

    await expect(service.exportClips("user-1", "project-1", ["scene-1"])).rejects.toThrow(
      "Upload the authorized original video before exporting clips",
    );
    expect(userRepo.incrementClips).not.toHaveBeenCalled();
    expect(clipRepo.create).not.toHaveBeenCalled();
    expect(queueService.addProjectExportJob).not.toHaveBeenCalled();
  });

  it("rejects invalid scene ranges before reserving quota", async () => {
    const invalidScene = { ...scene("scene-1"), startTime: 20, endTime: 10 };
    const { service, userRepo } = makeService({ scenes: [invalidScene] });
    await expect(service.exportClips("user-1", "project-1", ["scene-1"])).rejects.toThrow("valid time range");
    expect(userRepo.incrementClips).not.toHaveBeenCalled();
  });

  it("uses a conditional quota reservation before creating export jobs", async () => {
    const incrementClips = jest.fn().mockResolvedValue(false);
    const { service, clipRepo } = makeService({ incrementClips });
    await expect(service.exportClips("user-1", "project-1", ["scene-1"])).rejects.toThrow(
      "Clip export limit reached",
    );
    expect(incrementClips).toHaveBeenCalledWith("user-1", 1);
    expect(clipRepo.create).not.toHaveBeenCalled();
  });

  it("keeps both clips and quota reservations when one dispatch is deferred to the outbox", async () => {
    const queue = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("queue unavailable"));
    const { service, clipRepo, userRepo, prisma } = makeService({
      scenes: [scene("scene-1"), scene("scene-2")],
      sources: [source("source-scene-1"), source("source-scene-2")],
      queue,
    });

    await expect(
      service.exportClips("user-1", "project-1", ["scene-1", "scene-2"]),
    ).resolves.toEqual({ clipIds: ["clip-1", "clip-2"], count: 2 });

    expect(prisma.outboxEvent.upsert).toHaveBeenCalledTimes(2);
    expect(clipRepo.delete).not.toHaveBeenCalled();
    expect(userRepo.decrementClips).not.toHaveBeenCalled();
  });

  it("returns IDs for successfully queued exports", async () => {
    const { service, userRepo, queueService } = makeService();
    await expect(service.exportClips("user-1", "project-1", ["scene-1"])).resolves.toEqual({
      clipIds: ["clip-1"],
      count: 1,
    });
    expect(userRepo.incrementClips).toHaveBeenCalledWith("user-1", 1);
    expect(queueService.addProjectExportJob).toHaveBeenCalledWith(expect.objectContaining({
      clipId: "clip-1",
      projectId: "project-1",
      sourceId: "source-scene-1",
      sceneId: "scene-1",
    }));
  });
});
