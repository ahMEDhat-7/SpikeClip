import type { Queue } from "bullmq";
import type { PrismaService } from "../../database/prisma.service";
import { startPipelineOutboxRelay } from "../pipeline.worker";

const payload = {
  schemaVersion: 1 as const,
  runId: "00000000-0000-4000-8000-000000000001",
  stage: "acquisition" as const,
};

function makePrisma(
  row: Record<string, unknown>,
  reconcileRows: Array<Record<string, unknown>> = [],
  claimRows: Array<Record<string, unknown>> = [row],
) {
  const tx = { $queryRawUnsafe: jest.fn().mockResolvedValue(claimRows) };
  const prisma = {
    $queryRawUnsafe: jest.fn().mockResolvedValue(reconcileRows),
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)),
    outboxEvent: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    stageExecution: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    renderJob: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  return { prisma, tx };
}

async function flushRelay(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("pipeline outbox relay", () => {
  it("publishes a committed event with a deterministic BullMQ id and acknowledges it", async () => {
    const row = {
      id: "outbox-1",
      eventType: "pipeline.stage.requested",
      schemaVersion: 1,
      payload,
      attempts: 1,
      leaseToken: "lease-1",
    };
    const { prisma, tx } = makePrisma(row);
    const producer = { add: jest.fn().mockResolvedValue({ id: "job-1" }) };
    const relay = startPipelineOutboxRelay(prisma as unknown as PrismaService, producer as unknown as Queue);

    await flushRelay();
    await relay.close();

    expect(tx.$queryRawUnsafe).toHaveBeenCalled();
    expect(tx.$queryRawUnsafe.mock.calls[0][0]).toContain("SKIP LOCKED");
    expect(producer.add).toHaveBeenCalledWith("stage", payload, expect.objectContaining({
      jobId: payload.runId + "-" + payload.stage,
      attempts: 3,
    }));
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "outbox-1", status: "processing", leaseToken: "lease-1" },
      data: expect.objectContaining({ status: "delivered", leaseToken: null, leaseUntil: null }),
    }));
  });

  it("dispatches durable render events to the render queue with deterministic ids", async () => {
    const renderId = "00000000-0000-4000-8000-000000000002";
    const row = {
      id: "outbox-render",
      eventType: "render.job.requested",
      schemaVersion: 1,
      payload: { jobId: renderId },
      attempts: 1,
      leaseToken: "lease-render",
    };
    const { prisma } = makePrisma(row);
    const pipelineProducer = { add: jest.fn() };
    const renderProducer = { add: jest.fn().mockResolvedValue({ id: `render-${renderId}` }) };
    const relay = startPipelineOutboxRelay(
      prisma as unknown as PrismaService,
      pipelineProducer as unknown as Queue,
      renderProducer as unknown as Queue,
    );

    await flushRelay();
    await relay.close();

    expect(pipelineProducer.add).not.toHaveBeenCalled();
    expect(renderProducer.add).toHaveBeenCalledWith("render", { jobId: renderId }, expect.objectContaining({
      jobId: `render-${renderId}`,
    }));
    expect(prisma.renderJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: renderId, status: "queued" },
      data: { bullJobId: `render-${renderId}` },
    }));
  });

  it("dispatches durable project-export events to the project-export queue", async () => {
    const payload = {
      clipId: "clip-1",
      projectId: "project-1",
      sourceId: "source-1",
      sceneId: "scene-1",
      videoUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      startTime: 2,
      endTime: 14,
      platform: "youtube-shorts",
    };
    const row = {
      id: "outbox-project-export",
      eventType: "project.export.requested",
      schemaVersion: 1,
      payload,
      attempts: 1,
      leaseToken: "lease-project-export",
    };
    const { prisma } = makePrisma(row);
    const pipelineProducer = { add: jest.fn() };
    const projectExportProducer = { add: jest.fn().mockResolvedValue({ id: "proj-export-clip-1" }) };
    const relay = startPipelineOutboxRelay(
      prisma as unknown as PrismaService,
      pipelineProducer as unknown as Queue,
      undefined,
      undefined,
      projectExportProducer as unknown as Queue,
    );

    await flushRelay();
    await relay.close();

    expect(pipelineProducer.add).not.toHaveBeenCalled();
    expect(projectExportProducer.add).toHaveBeenCalledWith(
      "export-clip",
      payload,
      expect.objectContaining({ jobId: "proj-export-clip-1", attempts: 2 }),
    );
  });

  it("returns a failed publish to pending with a bounded retry time", async () => {
    const row = {
      id: "outbox-2",
      eventType: "pipeline.stage.requested",
      schemaVersion: 1,
      payload,
      attempts: 2,
      leaseToken: "lease-2",
    };
    const { prisma } = makePrisma(row);
    const producer = { add: jest.fn().mockRejectedValue(new Error("Redis connection refused")) };
    const relay = startPipelineOutboxRelay(prisma as unknown as PrismaService, producer as unknown as Queue);

    await flushRelay();
    await relay.close();

    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "outbox-2", status: "processing", leaseToken: "lease-2" },
      data: expect.objectContaining({ status: "pending", lastError: "Redis connection refused" }),
    }));
  });

  it("reopens a delivered event when its active stage has no Redis job", async () => {
    const row = {
      id: "outbox-delivered",
      eventType: "pipeline.stage.requested",
      schemaVersion: 1,
      payload,
      attempts: 1,
      leaseToken: null,
    };
    const { prisma } = makePrisma(row, [{
      id: row.id,
      payload,
      stageStatus: "pending",
      leaseExpiresAt: null,
    }], []);
    const producer = {
      add: jest.fn().mockResolvedValue({ id: "job-reconciled" }),
      getJob: jest.fn().mockResolvedValue(null),
    };
    const relay = startPipelineOutboxRelay(prisma as unknown as PrismaService, producer as unknown as Queue);

    await flushRelay();
    await relay.close();

    expect(producer.getJob).toHaveBeenCalledWith(payload.runId + "-" + payload.stage);
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: row.id, status: "delivered" },
      data: expect.objectContaining({
        status: "pending",
        lastError: "Redis delivery missing; reconciled from durable stage state",
      }),
    }));
  });

  it("dead-letters an unsupported event without publishing it", async () => {
    const row = {
      id: "outbox-3",
      eventType: "pipeline.stage.requested",
      schemaVersion: 2,
      payload,
      attempts: 1,
      leaseToken: "lease-3",
    };
    const { prisma } = makePrisma(row);
    const producer = { add: jest.fn() };
    const relay = startPipelineOutboxRelay(prisma as unknown as PrismaService, producer as unknown as Queue);

    await flushRelay();
    await relay.close();

    expect(producer.add).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "outbox-3", status: "processing", leaseToken: "lease-3" },
      data: expect.objectContaining({ status: "dead" }),
    }));
  });
});
