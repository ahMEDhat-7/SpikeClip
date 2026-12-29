import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import {
  AUTO_STAGES,
  PipelineRunStatus,
  StageExecutionStatus,
} from "@spikeclip/shared";
import {
  advanceRun,
  cancelRun,
  failRunStage,
  recoverInflightRuns,
  sanitizeErrorMessage,
  startRun,
  type OrchestratorDeps,
} from "../pipeline-orchestrator";
import type { PrismaService } from "../../../infrastructure/database/prisma.service";

/**
 * S-B — pipeline orchestration (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * Pins the invariants the run API and worker rely on:
 * - idempotent create (per key + P2002 race recovery),
 * - deterministic stage chaining (jobId = `${runId}-${stage}`),
 * - terminal-state guards (a cancelled run can never be advanced),
 * - cooperative cancel and restart recovery,
 * - sanitized failure messages (no paths, no credential-shaped fragments).
 */

const PROJECT_ID = "project-1";
const SOURCE_ID = "source-1";
const RUN_ID = "run-1";

interface MockTx {
  pipelineRun: { create: jest.Mock; updateMany: jest.Mock };
  stageExecution: { createMany: jest.Mock };
  outboxEvent: { create: jest.Mock };
}

interface PrismaMockShape {
  project: { findUnique: jest.Mock };
  projectSource: { findFirst: jest.Mock };
  pipelineRun: { findUnique: jest.Mock; findMany: jest.Mock; updateMany: jest.Mock };
  stageExecution: { updateMany: jest.Mock };
  outboxEvent: { create: jest.Mock };
  $transaction: jest.Mock;
  tx: MockTx;
}

function createPrismaMock(): PrismaMockShape {
  const tx: MockTx = {
    pipelineRun: { create: jest.fn().mockResolvedValue({ id: RUN_ID }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    stageExecution: { createMany: jest.fn().mockResolvedValue({ count: AUTO_STAGES.length }) },
    outboxEvent: { create: jest.fn().mockResolvedValue({ id: "outbox-1" }) },
  };
  return {
    project: { findUnique: jest.fn() },
    projectSource: { findFirst: jest.fn() },
    pipelineRun: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    stageExecution: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    outboxEvent: { create: jest.fn().mockResolvedValue({ id: "outbox-recovery" }) },
    $transaction: jest.fn(async (arg: unknown) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      return (arg as (t: MockTx) => Promise<unknown>)(tx);
    }),
    tx,
  };
}

function createQueueMock(): { add: jest.Mock } {
  return { add: jest.fn().mockResolvedValue(undefined) };
}

function depsWith(
  prisma: PrismaMockShape,
  queue: { add: jest.Mock },
): OrchestratorDeps {
  return { prisma: prisma as unknown as PrismaService, queue };
}

let prisma: PrismaMockShape;
let queue: { add: jest.Mock };

beforeEach(() => {
  prisma = createPrismaMock();
  queue = createQueueMock();
});

describe("startRun", () => {
  it("creates the run, seeds every auto stage and persists its first dispatch intent atomically", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });

    const result = await startRun(depsWith(prisma, queue), {
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      userId: "user-1",
    });

    expect(result.created).toBe(true);
    expect(result.runId).toBe(RUN_ID);
    const createData = prisma.tx.pipelineRun.create.mock.calls[0][0].data;
    expect(createData).toMatchObject({
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      mode: "assisted",
      status: PipelineRunStatus.PENDING,
      currentStage: AUTO_STAGES[0],
      idempotencyKey: null,
    });
    expect(createData.settingsJson).toMatchObject({
      mode: "assisted",
      language: "auto",
      clipCount: 5,
      durationProfile: "30-60",
    });

    const seed = prisma.tx.stageExecution.createMany.mock.calls[0][0].data;
    expect(seed).toHaveLength(AUTO_STAGES.length);
    expect(seed.map((s: { stage: string; order: number }) => s.stage)).toEqual([...AUTO_STAGES]);
    expect(seed[0].order).toBe(0);
    expect(seed[seed.length - 1].order).toBe(AUTO_STAGES.length - 1);

    expect(prisma.tx.outboxEvent.create).toHaveBeenCalledWith({ data: { eventType: "pipeline.stage.requested", aggregateId: RUN_ID, schemaVersion: 1, dedupeKey: "pipeline:" + RUN_ID + ":" + AUTO_STAGES[0] + ":initial", payload: { schemaVersion: 1, runId: RUN_ID, stage: AUTO_STAGES[0] } } });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("marks the newly-created run failed when the first stage cannot be enqueued", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });
    queue.add.mockRejectedValue(new Error("Redis connection refused"));

    await expect(startRun(depsWith(prisma, queue), {
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      userId: "user-1",
    })).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(prisma.stageExecution.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { runId: RUN_ID, stage: AUTO_STAGES[0], status: { in: ["pending", "running"] } },
      data: expect.objectContaining({ status: StageExecutionStatus.FAILED }),
    }));
    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: RUN_ID, status: { in: ["pending", "running"] } },
      data: expect.objectContaining({ status: PipelineRunStatus.FAILED }),
    }));
  });

  it("returns the existing run for a repeated idempotencyKey (no duplicate)", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });
    prisma.pipelineRun.findUnique.mockResolvedValue({ id: "existing-run" });

    const result = await startRun(depsWith(prisma, queue), {
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      userId: "user-1",
      idempotencyKey: "client-key-1",
    });

    expect(result).toMatchObject({ runId: "existing-run", created: false });
    expect(prisma.tx.pipelineRun.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("recovers from a concurrent duplicate-key race (P2002)", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });
    // First read (pre-check) finds nothing; the transaction loses the race.
    prisma.pipelineRun.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "winner-run" });
    prisma.$transaction.mockRejectedValueOnce({ code: "P2002" });

    const result = await startRun(depsWith(prisma, queue), {
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      userId: "user-1",
      idempotencyKey: "client-key-1",
    });

    expect(result).toMatchObject({ runId: "winner-run", created: false });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("refuses to run a source without a recorded rights assertion (FR-004)", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: false });

    await expect(
      startRun(depsWith(prisma, queue), {
        projectId: PROJECT_ID,
        sourceId: SOURCE_ID,
        userId: "user-1",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.tx.pipelineRun.create).not.toHaveBeenCalled();
  });

  it("rejects a rights-confirmed source until its original media is uploaded", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({
      id: SOURCE_ID,
      rightsConfirmed: true,
      mediaStatus: "pending",
      storageKey: null,
    });

    await expect(
      startRun(depsWith(prisma, queue), {
        projectId: PROJECT_ID,
        sourceId: SOURCE_ID,
        userId: "user-1",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.tx.pipelineRun.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("404s for a source that belongs to another project", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue(null);

    await expect(
      startRun(depsWith(prisma, queue), {
        projectId: PROJECT_ID,
        sourceId: "foreign-source",
        userId: "user-1",
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("rejects an invalid settings override with an actionable 400", async () => {
    prisma.project.findUnique.mockResolvedValue({ id: PROJECT_ID, settingsJson: null });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });

    await expect(
      startRun(depsWith(prisma, queue), {
        projectId: PROJECT_ID,
        sourceId: SOURCE_ID,
        userId: "user-1",
        settings: { clipCount: 99 },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.tx.pipelineRun.create).not.toHaveBeenCalled();
  });

  it("freezes settings as defaults < project settings < run override", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: PROJECT_ID,
      settingsJson: { durationProfile: "60-90", clipCount: 3, mode: "automatic" },
    });
    prisma.projectSource.findFirst.mockResolvedValue({ id: SOURCE_ID, rightsConfirmed: true, mediaStatus: "available", storageKey: "sources/project-1/source-1/original.mp4" });

    const result = await startRun(depsWith(prisma, queue), {
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      userId: "user-1",
      settings: { clipCount: 7 },
    });

    expect(result.settings).toMatchObject({
      mode: "automatic", // from project settings
      durationProfile: "60-90", // from project settings
      clipCount: 7, // run override wins
      language: "auto", // default fills the gap
    });
    const createData = prisma.tx.pipelineRun.create.mock.calls[0][0].data;
    expect(createData.settingsJson).toMatchObject({ clipCount: 7, mode: "automatic" });
  });
});

describe("advanceRun", () => {
  it("moves to the next auto stage and enqueues it with a deterministic jobId", async () => {
    await advanceRun(depsWith(prisma, queue), RUN_ID, "acquisition");

    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith({
      where: { id: RUN_ID, status: { in: ["pending", "running"] } },
      data: { status: PipelineRunStatus.RUNNING, currentStage: "preparation" },
    });
    expect(queue.add).toHaveBeenCalledWith(
      "stage",
      { runId: RUN_ID, stage: "preparation" },
      expect.objectContaining({ jobId: `${RUN_ID}-preparation` }),
    );
  });

  it("marks the next stage and run failed when stage chaining cannot enqueue", async () => {
    queue.add.mockRejectedValue(new Error("Redis connection refused"));

    await expect(advanceRun(depsWith(prisma, queue), RUN_ID, "acquisition"))
      .rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(prisma.stageExecution.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { runId: RUN_ID, stage: "preparation", status: { in: ["pending", "running"] } },
      data: expect.objectContaining({ status: StageExecutionStatus.FAILED }),
    }));
    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: RUN_ID, status: { in: ["pending", "running"] } },
      data: expect.objectContaining({ status: PipelineRunStatus.FAILED }),
    }));
  });

  it("completes the run after the last auto stage without enqueuing anything", async () => {
    const lastStage = AUTO_STAGES[AUTO_STAGES.length - 1];
    await advanceRun(depsWith(prisma, queue), RUN_ID, lastStage);

    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith({
      where: { id: RUN_ID, status: { in: ["pending", "running"] } },
      data: { status: PipelineRunStatus.COMPLETED, completedAt: expect.any(Date) },
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("does not resurrect a run that was cancelled/failed concurrently", async () => {
    prisma.pipelineRun.updateMany.mockResolvedValue({ count: 0 });

    await advanceRun(depsWith(prisma, queue), RUN_ID, "acquisition");

    expect(queue.add).not.toHaveBeenCalled();
  });

  it("ignores stages outside the auto chain", async () => {
    await advanceRun(depsWith(prisma, queue), RUN_ID, "render");
    expect(prisma.pipelineRun.updateMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe("failRunStage", () => {
  it("marks stage and run failed with a sanitized, capped message", async () => {
    const error = new Error(
      `download failed for /home/ahmedhat/.github/SpikeClip/secret.mp4 with password=hunter2secret ` +
        `x`.repeat(300),
    );

    await failRunStage(depsWith(prisma, queue), RUN_ID, "acquisition", error);

    const stageUpdate = prisma.stageExecution.updateMany.mock.calls[0][0];
    expect(stageUpdate.where).toMatchObject({ runId: RUN_ID, stage: "acquisition" });
    expect(stageUpdate.data.status).toBe(StageExecutionStatus.FAILED);
    const message: string = stageUpdate.data.errorMessage;
    expect(message).not.toContain("/home/ahmedhat");
    expect(message).toContain("[path]");
    expect(message).toContain("[redacted]");
    expect(message.length).toBeLessThanOrEqual(200);

    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RUN_ID, status: { in: ["pending", "running"] } },
        data: expect.objectContaining({ status: PipelineRunStatus.FAILED }),
      }),
    );
  });
});

describe("cancelRun", () => {
  it("cancels an active run and every non-terminal stage", async () => {
    prisma.pipelineRun.findUnique.mockResolvedValue({ id: RUN_ID, status: "running" });

    const result = await cancelRun(depsWith(prisma, queue), RUN_ID);

    expect(result).toEqual({ status: PipelineRunStatus.CANCELLED, alreadyTerminal: false });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RUN_ID, status: { in: ["pending", "running"] } },
        data: expect.objectContaining({ status: PipelineRunStatus.CANCELLED }),
      }),
    );
    expect(prisma.stageExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { runId: RUN_ID, status: { in: ["pending", "running"] } },
        data: expect.objectContaining({ status: StageExecutionStatus.CANCELLED }),
      }),
    );
  });

  it("is a no-op for an already-terminal run", async () => {
    prisma.pipelineRun.findUnique.mockResolvedValue({ id: RUN_ID, status: "failed" });

    const result = await cancelRun(depsWith(prisma, queue), RUN_ID);

    expect(result.alreadyTerminal).toBe(true);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("404s for an unknown run", async () => {
    prisma.pipelineRun.findUnique.mockResolvedValue(null);
    await expect(cancelRun(depsWith(prisma, queue), "missing")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe("recoverInflightRuns", () => {
  it("finalizes a run whose stages all completed (crash before finalize)", async () => {
    prisma.pipelineRun.findMany.mockResolvedValue([
      {
        id: RUN_ID,
        stageExecutions: AUTO_STAGES.map((stage) => ({ stage, status: "completed" })),
      },
    ]);

    const recovered = await recoverInflightRuns(depsWith(prisma, queue));

    expect(recovered).toBe(0);
    expect(prisma.pipelineRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RUN_ID, status: { in: ["pending", "running"] } },
        data: expect.objectContaining({ status: PipelineRunStatus.COMPLETED }),
      }),
    );
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("re-enqueues the first non-terminal stage", async () => {
    prisma.pipelineRun.findMany.mockResolvedValue([
      {
        id: RUN_ID,
        stageExecutions: [
          { stage: "acquisition", status: "completed" },
          { stage: "preparation", status: "pending" },
          { stage: "content-understanding", status: "pending" },
        ],
      },
    ]);

    const recovered = await recoverInflightRuns(depsWith(prisma, queue));

    expect(recovered).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      "stage",
      { runId: RUN_ID, stage: "preparation" },
      expect.objectContaining({ jobId: `${RUN_ID}-preparation` }),
    );
  });

  it("hands a crashed RUNNING stage back to pending before re-enqueueing", async () => {
    prisma.pipelineRun.findMany.mockResolvedValue([
      {
        id: RUN_ID,
        stageExecutions: [{ stage: "acquisition", status: "running" }],
      },
    ]);

    const recovered = await recoverInflightRuns(depsWith(prisma, queue));

    expect(recovered).toBe(1);
    expect(prisma.stageExecution.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stage: "acquisition", status: StageExecutionStatus.RUNNING },
      data: { status: StageExecutionStatus.PENDING },
    });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it("continues recovery beyond the first 100 active runs", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: `run-${String(index).padStart(3, "0")}`,
      stageExecutions: [{ stage: "acquisition", status: "pending" }],
    }));
    const secondPage = [{
      id: "run-100",
      stageExecutions: [{ stage: "acquisition", status: "pending" }],
    }];
    prisma.pipelineRun.findMany
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    const recovered = await recoverInflightRuns(depsWith(prisma, queue));

    expect(recovered).toBe(101);
    expect(prisma.pipelineRun.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.pipelineRun.findMany.mock.calls[1][0]).toMatchObject({
      cursor: { id: "run-099" },
      skip: 1,
      take: 100,
    });
    expect(queue.add).toHaveBeenCalledTimes(101);
  });

  it("returns 0 when there is nothing in flight", async () => {
    prisma.pipelineRun.findMany.mockResolvedValue([]);
    await expect(recoverInflightRuns(depsWith(prisma, queue))).resolves.toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe("sanitizeErrorMessage", () => {
  it("redacts filesystem paths and credential-shaped fragments", () => {
    const out = sanitizeErrorMessage(
      new Error("failed reading /var/data/media.mp4 token=abc123secret"),
    );
    expect(out).not.toContain("/var/data");
    expect(out).toContain("[path]");
    expect(out).toContain("[redacted]");
  });

  it("caps the message and stringifies non-Error values", () => {
    expect(sanitizeErrorMessage("boom").length).toBeLessThanOrEqual(200);
    expect(sanitizeErrorMessage({ weird: true })).toContain("[object Object]");
  });
});
