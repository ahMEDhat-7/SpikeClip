import { UnrecoverableError } from "bullmq";
import { processStageJob, isStageJobData, type PipelineJobDeps, type StageJobData } from "../pipeline.worker";
import type { PrismaService } from "../../database/prisma.service";
import type { FfmpegService } from "../../external/ffmpeg.service";
import type { StorageService } from "../../storage/storage.interface";
import type { SceneGenerationService } from "../../../application/services/scene-generation.service";
import { StageExecutionStatus } from "@spikeclip/shared";

describe("pipeline stage queue contract", () => {
  it("accepts only the supported v1 payload with a known stage and UUID", () => {
    expect(isStageJobData({
      schemaVersion: 1,
      runId: "00000000-0000-4000-8000-000000000001",
      stage: "acquisition",
    })).toBe(true);
  });

  it.each([
    { runId: "not-a-uuid", stage: "acquisition", schemaVersion: 1 },
    { runId: "00000000-0000-4000-8000-000000000001", stage: "unknown", schemaVersion: 1 },
    { runId: "00000000-0000-4000-8000-000000000001", stage: "acquisition", schemaVersion: 2 },
    { runId: "00000000-0000-4000-8000-000000000001", stage: "acquisition", schemaVersion: 1, extra: true },
    null,
    [],
  ])("rejects malformed or unsupported payloads", (payload) => {
    expect(isStageJobData(payload)).toBe(false);
  });
});


/**
 * S-B — stage job execution (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * The worker's contract with BullMQ:
 * - terminal runs and already-completed stages are NO-OPS (at-least-once
 *   delivery never double-applies side effects, AC-15);
 * - permanent failures become `UnrecoverableError` AND fail the run;
 * - transient failures record the attempt error and rethrow WITHOUT failing
 *   the run (the retry budget still has room).
 */

const RUN_ID = "run-1";
const PROJECT_ID = "project-1";
const SOURCE_ID = "source-1";

const SOURCE_ROW = {
  id: SOURCE_ID,
  projectId: PROJECT_ID,
  youtubeUrl: "https://www.youtube.com/watch?v=abc12345678",
  duration: 600,
  rightsConfirmed: true,
  mediaStatus: "available",
  storageKey: `sources/${PROJECT_ID}/${SOURCE_ID}/full.mp4`,
  sourceStatus: "ready",
  errorMessage: null as string | null,
};

interface PrismaMockShape {
  pipelineRun: { findUnique: jest.Mock; updateMany: jest.Mock };
  stageExecution: { updateMany: jest.Mock };
  projectSource: { findFirst: jest.Mock; findUnique: jest.Mock };
  contentMap: { findFirst: jest.Mock };
  projectScene: { findMany: jest.Mock; update: jest.Mock };
  mediaAsset: { findFirst: jest.Mock; create: jest.Mock };
  outboxEvent: { create: jest.Mock };
  $transaction: jest.Mock;
}

function createPrismaMock(over: Partial<PrismaMockShape> = {}): PrismaMockShape {
  return {
    pipelineRun: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    stageExecution: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    projectSource: {
      findFirst: jest.fn().mockResolvedValue(SOURCE_ROW),
      findUnique: jest.fn().mockResolvedValue(SOURCE_ROW),
    },
    contentMap: { findFirst: jest.fn().mockResolvedValue(null) },
    projectScene: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue(undefined),
    },
    mediaAsset: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    outboxEvent: { create: jest.fn().mockResolvedValue({ id: "outbox-1" }) },
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        pipelineRun: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        outboxEvent: { create: jest.fn().mockResolvedValue({ id: "outbox-advance" }) },
      }),
    ),
    ...over,
  };
}

function activeRun(stageStatus = "pending"): {
  id: string;
  status: string;
  projectId: string;
  sourceId: string;
  project: { userId: string };
  settingsJson: unknown;
  stageExecutions: Array<{ stage: string; status: string }>;
} {
  return {
    id: RUN_ID,
    status: "pending",
    projectId: PROJECT_ID,
    sourceId: SOURCE_ID,
    project: { userId: "owner-1" },
    settingsJson: {},
    stageExecutions: [{ stage: "scene-generation", status: stageStatus }],
  };
}

function depsWith(
  prisma: PrismaMockShape,
  over: Partial<PipelineJobDeps> = {},
): PipelineJobDeps {
  return {
    prisma: prisma as unknown as PrismaService,
    ffmpeg: {} as FfmpegService,
    transcription: {} as never,
    sceneGeneration: {
      generateScenes: jest.fn().mockResolvedValue({ sceneCount: 2, sourceStatus: "completed" }),
    } as unknown as SceneGenerationService,
    queue: { add: jest.fn().mockResolvedValue(undefined) },
    ...over,
  };
}

const JOB: StageJobData = { schemaVersion: 1, runId: RUN_ID, stage: "scene-generation" };

beforeEach(() => {
  jest.clearAllMocks();
});

describe("processStageJob", () => {
  it("no-ops when the run no longer exists", async () => {
    const prisma = createPrismaMock();
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);
    expect(prisma.stageExecution.updateMany).not.toHaveBeenCalled();
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("no-ops for a terminal run (cancel wins over a late delivery)", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue({
      ...activeRun(),
      status: "cancelled",
    });
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);
    expect(prisma.stageExecution.updateMany).not.toHaveBeenCalled();
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("no-ops for an already-completed stage (idempotent redelivery)", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun("completed"));
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);
    expect(prisma.stageExecution.updateMany).not.toHaveBeenCalled();
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("no-ops for a stage that is not part of the run", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun());
    const deps = depsWith(prisma);

    await expect(
      processStageJob(deps, { schemaVersion: 1, runId: RUN_ID, stage: "export" }),
    ).resolves.toBe(false);
    expect(prisma.stageExecution.updateMany).not.toHaveBeenCalled();
  });

  it("fails the run when the stored settings snapshot is invalid", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue({
      ...activeRun(),
      settingsJson: { clipCount: 99 },
    });
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);
    const runFail = prisma.pipelineRun.updateMany.mock.calls.find(
      (c) => c[0].data?.status === "failed",
    );
    expect(runFail).toBeDefined();
  });

  it("does not execute a stage when another worker owns its live lease", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun());
    prisma.stageExecution.updateMany.mockResolvedValueOnce({ count: 0 });
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);

    expect(deps.sceneGeneration.generateScenes).not.toHaveBeenCalled();
    expect(prisma.pipelineRun.updateMany).not.toHaveBeenCalled();
  });

  it("does not advance the run when the stage lease was lost before commit", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun());
    prisma.stageExecution.updateMany
      .mockResolvedValueOnce({ count: 1 }) // claim
      .mockResolvedValueOnce({ count: 0 }); // fenced completion
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(false);

    expect(deps.sceneGeneration.generateScenes).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("runs the stage, records the artifact and advances to the next stage", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun());
    const txOutboxCreate = jest.fn().mockResolvedValue({ id: "outbox-advance" });
    prisma.$transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        pipelineRun: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        outboxEvent: { create: txOutboxCreate },
      }),
    );
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).resolves.toBe(true);
    expect(deps.sceneGeneration.generateScenes).toHaveBeenCalledWith(
      PROJECT_ID,
      SOURCE_ID,
      "owner-1",
    );

    // pending → running on first pickup (status-guarded, idempotent).
    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith({
      where: { id: RUN_ID, status: "pending" },
      data: { status: "running", startedAt: expect.any(Date) },
    });
    // Stage marked running (attempt incremented), then completed with artifact.
    const runningCall = prisma.stageExecution.updateMany.mock.calls.find(
      (c) => c[0].data?.status === "running",
    );
    expect(runningCall?.[0].data.attempt).toEqual({ increment: 1 });
    const completedCall = prisma.stageExecution.updateMany.mock.calls.find(
      (c) => c[0].data?.status === "completed",
    );
    expect(completedCall?.[0].data.artifactJson).toEqual({
      sceneCount: 2,
      sourceStatus: "completed",
    });
    expect(completedCall?.[0].data.errorMessage).toBeNull();

    // Chain: the NEXT auto stage is committed to the outbox atomically.
    expect(txOutboxCreate).toHaveBeenCalledWith({
      data: {
        eventType: "pipeline.stage.requested",
        aggregateId: RUN_ID,
        schemaVersion: 1,
        dedupeKey: `pipeline:${RUN_ID}:boundary-optimization:v1`,
        payload: { schemaVersion: 1, runId: RUN_ID, stage: "boundary-optimization" },
      },
    });
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("records a transient failure without failing the run (retry budget intact)", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue(activeRun());
    const sceneGeneration = {
      generateScenes: jest.fn().mockRejectedValue(new Error("provider timed out")),
    } as unknown as SceneGenerationService;
    const deps = depsWith(prisma, { sceneGeneration });

    await expect(processStageJob(deps, JOB)).rejects.toThrow("provider timed out");

    const recorded = prisma.stageExecution.updateMany.mock.calls.find(
      (c) => c[0].data?.errorMessage !== undefined,
    );
    expect(recorded?.[0].data.errorMessage).toBe("provider timed out");
    const runFail = prisma.pipelineRun.updateMany.mock.calls.find(
      (c) => c[0].data?.status === "failed",
    );
    expect(runFail).toBeUndefined();
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("fails the run and throws UnrecoverableError for a permanent failure", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue({
      ...activeRun(),
      stageExecutions: [{ stage: "scene-generation", status: "pending" }],
    });
    prisma.projectSource.findFirst.mockResolvedValue({
      ...SOURCE_ROW,
      sourceStatus: "error",
      errorMessage: "Source is unavailable in your region",
    });
    const deps = depsWith(prisma);

    await expect(processStageJob(deps, JOB)).rejects.toBeInstanceOf(UnrecoverableError);

    const stageFail = prisma.stageExecution.updateMany.mock.calls.find(
      (c) => c[0].data?.status === StageExecutionStatus.FAILED,
    );
    expect(stageFail?.[0].data.errorMessage).toContain("unavailable in your region");
    const runFail = prisma.pipelineRun.updateMany.mock.calls.find(
      (c) => c[0].data?.status === "failed",
    );
    expect(runFail).toBeDefined();
    expect(deps.queue.add).not.toHaveBeenCalled();
  });

  it("fails permanently for an auto-chain stage with no handler", async () => {
    const prisma = createPrismaMock();
    prisma.pipelineRun.findUnique.mockResolvedValue({
      ...activeRun(),
      stageExecutions: [{ stage: "render", status: "pending" }],
    });
    const deps = depsWith(prisma);

    await expect(
      processStageJob(deps, { schemaVersion: 1, runId: RUN_ID, stage: "render" }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(deps.queue.add).not.toHaveBeenCalled();
  });
});
