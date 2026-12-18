import {
  isRetentionDue,
  retentionRepoFor,
  runRetentionSweep,
  sanitizeRetentionError,
  type RetentionRecordRow,
  type RetentionRepo,
} from "../retention-sweep";

/**
 * C3b — retention sweep (PRD §16 decision record): due-date math, idempotent
 * per-bucket purge markers, fail-soft per record, missing objects as success,
 * and the global audit ageing pass.
 */

const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-16T12:00:00.000Z");
const CONFIG = { sourceDays: 30, renderDays: 90, auditDays: 365 };

function record(overrides: Partial<RetentionRecordRow> = {}): RetentionRecordRow {
  return {
    id: "ret-1",
    projectId: "project-1",
    deletedAt: new Date(NOW.getTime() - 100 * DAY_MS), // 100 days ago
    sourceKeys: ["sources/a.mp4", "proxies/a.mp4"],
    renderKeys: ["renders/a.mp4"],
    sourcePurgedAt: null,
    renderPurgedAt: null,
    ...overrides,
  };
}

interface FakeRepo {
  repo: RetentionRepo;
  findDue: jest.Mock;
  markSourcePurged: jest.Mock;
  markRenderPurged: jest.Mock;
  markPurged: jest.Mock;
  recordFailure: jest.Mock;
  purgeAuditEvents: jest.Mock;
}

function makeRepo(records: RetentionRecordRow[]): FakeRepo {
  const findDue = jest.fn().mockResolvedValue(records);
  const markSourcePurged = jest.fn().mockResolvedValue(undefined);
  const markRenderPurged = jest.fn().mockResolvedValue(undefined);
  const markPurged = jest.fn().mockResolvedValue(undefined);
  const recordFailure = jest.fn().mockResolvedValue(undefined);
  const purgeAuditEvents = jest.fn().mockResolvedValue(7);
  return {
    repo: { findDue, markSourcePurged, markRenderPurged, markPurged, recordFailure, purgeAuditEvents },
    findDue,
    markSourcePurged,
    markRenderPurged,
    markPurged,
    recordFailure,
    purgeAuditEvents,
  };
}

function makeStorage(deleteImpl?: (key: string) => Promise<void>) {
  return {
    delete: jest.fn(deleteImpl ?? jest.fn().mockResolvedValue(undefined)),
  };
}

function sweep(overrides: {
  records?: RetentionRecordRow[];
  storage?: ReturnType<typeof makeStorage>;
  now?: Date;
  batchSize?: number;
} = {}) {
  const records = overrides.records ?? [record()];
  const fake = makeRepo(records);
  const storage = overrides.storage ?? makeStorage();
  const result = runRetentionSweep({
    repo: fake.repo,
    storage,
    config: CONFIG,
    now: () => overrides.now ?? NOW,
    batchSize: overrides.batchSize,
  });
  return { result, fake, storage };
}

describe("isRetentionDue", () => {
  it("is due exactly at deletedAt + days and not a millisecond before", () => {
    const deletedAt = new Date("2026-01-01T00:00:00.000Z");
    const justBefore = new Date(deletedAt.getTime() + 30 * DAY_MS - 1);
    const exactlyAt = new Date(deletedAt.getTime() + 30 * DAY_MS);
    expect(isRetentionDue(deletedAt, 30, justBefore)).toBe(false);
    expect(isRetentionDue(deletedAt, 30, exactlyAt)).toBe(true);
  });
});

describe("runRetentionSweep", () => {
  it("purges nothing before the source window closes", async () => {
    const { result, fake, storage } = sweep({
      records: [record({ deletedAt: new Date(NOW.getTime() - 1 * DAY_MS) })],
    });

    const out = await result;
    expect(storage.delete).not.toHaveBeenCalled();
    expect(fake.markSourcePurged).not.toHaveBeenCalled();
    expect(fake.markPurged).not.toHaveBeenCalled();
    expect(out.recordsProcessed).toBe(1);
    expect(out.failures).toBe(0);
  });

  it("purges only the source bucket when only the source window closed", async () => {
    // 31 days old: source (30d) due, render (90d) not.
    const { result, fake, storage } = sweep({
      records: [record({ deletedAt: new Date(NOW.getTime() - 31 * DAY_MS) })],
    });

    const out = await result;
    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(fake.markSourcePurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(fake.markRenderPurged).not.toHaveBeenCalled();
    expect(fake.markPurged).not.toHaveBeenCalled(); // render still pending
    expect(out.keysPurged).toBe(2);
  });

  it("purges both buckets and closes the record once both windows passed", async () => {
    const { result, fake, storage } = sweep(); // 100 days old

    const out = await result;
    expect(storage.delete).toHaveBeenCalledTimes(3);
    expect(fake.markSourcePurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(fake.markRenderPurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(fake.markPurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(out.keysPurged).toBe(3);
    expect(out.failures).toBe(0);
  });

  it("resumes from persisted markers (source already purged on an earlier pass)", async () => {
    const { result, fake, storage } = sweep({
      records: [record({ sourcePurgedAt: new Date(NOW.getTime() - 5 * DAY_MS) })],
    });

    await result;
    expect(storage.delete).toHaveBeenCalledTimes(1); // only the render key
    expect(storage.delete).toHaveBeenCalledWith("renders/a.mp4");
    expect(fake.markSourcePurged).not.toHaveBeenCalled();
    expect(fake.markRenderPurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(fake.markPurged).toHaveBeenCalledWith("ret-1", NOW);
  });

  it("marks a keyless record purged without touching storage", async () => {
    const { result, fake, storage } = sweep({
      records: [record({ sourceKeys: [], renderKeys: [] })],
    });

    const out = await result;
    expect(storage.delete).not.toHaveBeenCalled();
    expect(fake.markPurged).toHaveBeenCalledWith("ret-1", NOW);
    expect(out.keysPurged).toBe(0);
  });

  it("fails soft: a storage error records a sanitized failure and keeps the bucket pending", async () => {
    const storage = makeStorage(
      jest.fn().mockRejectedValue(new Error("AccessDenied:  denied\n  at line 2")),
    );
    const { result, fake } = sweep({ storage });

    const out = await result;
    expect(out.failures).toBe(1);
    expect(fake.markSourcePurged).not.toHaveBeenCalled();
    expect(fake.recordFailure).toHaveBeenCalledWith(
      "ret-1",
      expect.stringContaining("AccessDenied"),
    );
    // Sanitized: single line, no newline injection into the stored message.
    const stored = (fake.recordFailure as jest.Mock).mock.calls[0][1] as string;
    expect(stored).not.toContain("\n");
  });

  it("treats a missing object (ENOENT) as already-purged success", async () => {
    const enoent = Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
    const storage = makeStorage(jest.fn().mockRejectedValue(enoent));
    const { result, fake } = sweep({ storage });

    const out = await result;
    expect(out.failures).toBe(0);
    expect(fake.recordFailure).not.toHaveBeenCalled();
    expect(fake.markSourcePurged).toHaveBeenCalledWith("ret-1", NOW);
  });

  it("ages audit events out at the audit window cutoff", async () => {
    const { result, fake } = sweep();

    await result;
    expect(fake.purgeAuditEvents).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 365 * DAY_MS),
    );
    expect((await result).auditEventsPurged).toBe(7);
  });

  it("caps each pass at the batch size", async () => {
    const { result, fake } = sweep({ batchSize: 5 });
    await result;
    expect(fake.findDue).toHaveBeenCalledWith(5);
  });
});

describe("sanitizeRetentionError", () => {
  it("flattens whitespace and truncates to the cap", () => {
    const long = `x\n${"y".repeat(500)}`;
    const out = sanitizeRetentionError(new Error(long));
    expect(out).not.toContain("\n");
    expect(out).toHaveLength(300);
  });

  it("stringifies non-Error values", () => {
    expect(sanitizeRetentionError("boom")).toBe("boom");
    expect(sanitizeRetentionError(undefined)).toBe("unknown error");
  });
});

describe("retentionRepoFor (Prisma adapter)", () => {
  function fakePrisma() {
    const prisma = {
      retentionRecord: {
        findMany: jest.fn().mockResolvedValue([record()]),
        update: jest.fn().mockResolvedValue({}),
      },
      auditEvent: {
        deleteMany: jest.fn().mockResolvedValue({ count: 4 }),
      },
    };
    return prisma;
  }

  it("queries only un-purged records, oldest first, with the batch cap", async () => {
    const prisma = fakePrisma();
    await retentionRepoFor(prisma).findDue(42);
    expect(prisma.retentionRecord.findMany).toHaveBeenCalledWith({
      where: { purgedAt: null },
      orderBy: { deletedAt: "asc" },
      take: 42,
    });
  });

  it("writes the per-bucket markers and failure bookkeeping", async () => {
    const prisma = fakePrisma();
    const repo = retentionRepoFor(prisma);

    await repo.markSourcePurged("r1", NOW);
    await repo.markRenderPurged("r1", NOW);
    await repo.markPurged("r1", NOW);
    await repo.recordFailure("r1", "nope");

    expect(prisma.retentionRecord.update).toHaveBeenNthCalledWith(1, {
      where: { id: "r1" },
      data: { sourcePurgedAt: NOW },
    });
    expect(prisma.retentionRecord.update).toHaveBeenNthCalledWith(2, {
      where: { id: "r1" },
      data: { renderPurgedAt: NOW },
    });
    expect(prisma.retentionRecord.update).toHaveBeenNthCalledWith(3, {
      where: { id: "r1" },
      data: { purgedAt: NOW },
    });
    expect(prisma.retentionRecord.update).toHaveBeenNthCalledWith(4, {
      where: { id: "r1" },
      data: { attempts: { increment: 1 }, lastError: "nope" },
    });
  });

  it("returns the audit purge count", async () => {
    const prisma = fakePrisma();
    const count = await retentionRepoFor(prisma).purgeAuditEvents(NOW);
    expect(count).toBe(4);
    expect(prisma.auditEvent.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: NOW } } });
  });
});
