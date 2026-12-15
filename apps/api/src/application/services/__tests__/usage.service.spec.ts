import { NotFoundException } from "@nestjs/common";
import { estimateCost, COST_TABLE_VERSION } from "@spikeclip/shared";
import { UsageService } from "../usage.service";
import type { ProjectAccessService } from "../project-access.service";

/**
 * FR-019 — usage is computed from persisted rows, so the tests pin the
 * arithmetic against fixtures that look exactly like what the pipeline
 * stores (flat `TranscriptSegment[]`, RenderJob timestamps, BigInt bytes).
 */

const NOW = new Date("2026-12-15T12:00:00.000Z");

interface PrismaShape {
  contentMap: { findMany: jest.Mock };
  renderJob: { findMany: jest.Mock };
  mediaAsset: { groupBy: jest.Mock };
  exportPackage: { findMany: jest.Mock };
}

function makePrisma(overrides: Partial<PrismaShape> = {}): PrismaShape {
  return {
    contentMap: {
      findMany: jest.fn(async () => [
        {
          provider: "openai-compatible",
          model: "whisper-1",
          // 30 s + 30 s of covered speech
          segments: [
            { start: 0, end: 30, text: "hello" },
            { start: 30, end: 60, text: "world" },
          ],
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
        },
        {
          provider: "openai-compatible",
          model: "whisper-1",
          segments: [{ start: 0, end: 60, text: "second run" }],
          createdAt: new Date("2026-12-02T00:00:00.000Z"),
        },
      ]),
      ...overrides.contentMap,
    },
    renderJob: {
      findMany: jest.fn(async () => [
        {
          status: "succeeded",
          rendererVersion: "ffmpeg-7.1-r3",
          startedAt: new Date("2026-12-03T00:00:00.000Z"),
          completedAt: new Date("2026-12-03T00:02:00.000Z"), // 120 000 ms
          createdAt: new Date("2026-12-03T00:00:00.000Z"),
          clip: { duration: 30 },
        },
        {
          status: "failed",
          rendererVersion: "ffmpeg-7.1-r3",
          startedAt: new Date("2026-12-04T00:00:00.000Z"),
          completedAt: new Date("2026-12-04T00:01:00.000Z"), // 60 000 ms
          createdAt: new Date("2026-12-04T00:00:00.000Z"),
          clip: { duration: 45 },
        },
        {
          status: "queued",
          rendererVersion: "ffmpeg-7.1-r3",
          startedAt: null,
          completedAt: null,
          createdAt: new Date("2026-12-05T00:00:00.000Z"),
          clip: { duration: null },
        },
      ]),
      ...overrides.renderJob,
    },
    mediaAsset: {
      groupBy: jest.fn(async () => [
        { kind: "source", _sum: { bytes: 500_000_000n }, _count: { _all: 1 } },
        { kind: "render", _sum: { bytes: 70_000_000n }, _count: { _all: 4 } },
        { kind: "thumbnail", _sum: { bytes: null }, _count: { _all: 2 } },
      ]),
      ...overrides.mediaAsset,
    },
    exportPackage: {
      findMany: jest.fn(async () => [
        { status: "ready", bytes: 60_000_000 },
        { status: "failed", bytes: null },
      ]),
      ...overrides.exportPackage,
    },
  };
}

function makeService(
  prisma: PrismaShape,
  options: { denied?: boolean } = {},
): UsageService {
  const access = {
    requireView: jest.fn(async () => {
      if (options.denied === true) throw new NotFoundException("Project not found");
      return { project: { organizationId: null }, role: null };
    }),
  } as unknown as ProjectAccessService;
  return new UsageService(prisma as never, access);
}

describe("UsageService (FR-019)", () => {
  it("denies non-members before touching any data (404)", async () => {
    const prisma = makePrisma();
    const service = makeService(prisma, { denied: true });
    await expect(service.getProjectUsage("u1", "p1")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.contentMap.findMany).not.toHaveBeenCalled();
  });

  it("sums transcription minutes from segment spans, grouped by provider/model", async () => {
    const service = makeService(makePrisma());
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.transcription.count).toBe(2);
    // 60 s + 30 s + 60 s = 150 s = 2.5 min
    // 60 s (run 1) + 60 s (run 2) = 120 s = 2 min
    expect(report.transcription.minutes).toBe(2);
    expect(report.transcription.byProvider).toHaveLength(1);
    expect(report.transcription.byProvider[0]).toMatchObject({
      provider: "openai-compatible",
      model: "whisper-1",
      count: 2,
      minutes: 2,
    });
    expect(report.transcription.byProvider[0]!.lastAt).toEqual(
      new Date("2026-12-02T00:00:00.000Z"),
    );
  });

  it("treats an unparseable transcript as zero minutes but still counts the run", async () => {
    const prisma = makePrisma({
      contentMap: {
        findMany: jest.fn(async () => [
          { provider: "p", model: "m", segments: { hostile: true }, createdAt: NOW },
        ]),
      },
    });
    const service = makeService(prisma);
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.transcription.count).toBe(1);
    expect(report.transcription.minutes).toBe(0);
    expect(report.estimatedCost.transcriptionMicros).toBe(0);
  });

  it("counts render outcomes, processing time and output minutes", async () => {
    const service = makeService(makePrisma());
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.renders.count).toBe(3);
    expect(report.renders.succeeded).toBe(1);
    expect(report.renders.failed).toBe(1);
    // 120 s + 60 s of actual processing (the queued job has no timestamps)
    expect(report.renders.processingMs).toBe(180_000);
    // 30 s + 45 s of output = 1.25 min (null duration excluded)
    expect(report.renders.outputMinutes).toBe(1.25);
    expect(report.renders.byRenderer[0]).toMatchObject({
      rendererVersion: "ffmpeg-7.1-r3",
      count: 3,
      durationMs: 180_000,
      outputMinutes: 1.25,
    });
  });

  it("reports storage as BigInt-safe strings, largest first, null sums as zero", async () => {
    const service = makeService(makePrisma());
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.storage.totalBytes).toBe("570000000");
    expect(report.storage.byKind.map((k) => k.kind)).toEqual(["source", "render", "thumbnail"]);
    expect(report.storage.byKind[2]).toMatchObject({ bytes: "0", count: 2 });
    // every byte figure is a string — JSON can't represent BigInt safely
    for (const row of report.storage.byKind) expect(typeof row.bytes).toBe("string");
  });

  it("sums export packages separately from their readiness", async () => {
    const service = makeService(makePrisma());
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.exports).toEqual({ count: 2, completed: 1, bytes: 60_000_000 });
  });

  it("produces a versioned cost estimate that matches the shared table", async () => {
    const service = makeService(makePrisma());
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.estimatedCost.version).toBe(COST_TABLE_VERSION);
    expect(report.estimatedCost).toEqual(
      estimateCost({
        transcriptions: [{ provider: "openai-compatible", model: "whisper-1", count: 2, minutes: 2 }],
        renders: [{ rendererVersion: "ffmpeg-7.1-r3", count: 3, minutes: 1.25 }],
      }),
    );
    expect(report.estimatedCost.totalMicros).toBeGreaterThan(0);
  });

  it("handles an empty project without NaN or divide-by-zero", async () => {
    const prisma = makePrisma({
      contentMap: { findMany: jest.fn(async () => []) },
      renderJob: { findMany: jest.fn(async () => []) },
      mediaAsset: { groupBy: jest.fn(async () => []) },
      exportPackage: { findMany: jest.fn(async () => []) },
    });
    const service = makeService(prisma);
    const report = await service.getProjectUsage("u1", "p1");

    expect(report.transcription).toMatchObject({ count: 0, minutes: 0, byProvider: [] });
    expect(report.renders).toMatchObject({ count: 0, succeeded: 0, failed: 0, processingMs: 0 });
    expect(report.storage.totalBytes).toBe("0");
    expect(report.exports).toEqual({ count: 0, completed: 0, bytes: 0 });
    expect(report.estimatedCost.totalMicros).toBe(0);
  });
});
