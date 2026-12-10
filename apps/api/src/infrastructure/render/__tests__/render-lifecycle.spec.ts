/**
 * M1-08 lease & state-machine tests (TEST-RENDER-LEASE).
 *
 * `EDIT-DOCUMENT.md` §11.1–§11.4 against the REAL Postgres through the
 * real `PrismaRenderJobRepository` — every transition is a CAS:
 *  - claim: queued → running pinned on `(id, leaseExpiresAt, attempt)`;
 *  - expired-lease reclaim: exactly one reclaimer wins (queued +
 *    attempt + 1), terminal `interrupted` only when no attempt remains;
 *  - heartbeat / progress / cancel / complete are worker-pinned;
 *  - `progress` is monotonic and 100 exists only in `complete` (X-03).
 *
 * No FFmpeg in this file: rows are created directly (the processor
 * paths are covered by TEST-RENDER-RETRY / -E2E / -CANCEL-RESTART).
 */
import { PrismaClient } from "@prisma/client";
import type { PrismaService } from "../../database/prisma.service";
import { PrismaRenderJobRepository } from "../../database/edit-document/prisma-render-job.repository";
import { buildTestPolicy, loadDatabaseUrl, seedRenderFixture, TAG } from "./render-test-helpers";

jest.setTimeout(60_000);

const prisma = new PrismaClient({ datasources: { db: { url: loadDatabaseUrl() } } });
const svc = prisma as unknown as PrismaService;
const jobs = new PrismaRenderJobRepository(svc);

const WORKER_A = `lease-a.${TAG}`;
const WORKER_B = `lease-b.${TAG}`;
const TTL_MS = 60_000;

let userId = "";
let clipId = "";
let cleanup: (() => Promise<void>) | null = null;
let seq = 0;

interface JobRow {
  id: string;
}

async function mkJob(overrides: Record<string, unknown> = {}): Promise<JobRow> {
  seq += 1;
  const revision = await prisma.editRevision.create({
    data: { clipId, revision: 900 + seq, hash: "0".repeat(64), document: {} },
    select: { id: true },
  });
  const job = await prisma.renderJob.create({
    data: {
      clipId,
      editRevisionId: revision.id,
      dedupeKey: `lease-${TAG}-${seq}`,
      rendererVersion: "0".repeat(64),
      profileId: "vertical-1080x1920",
      profileVersion: 1,
      profileHash: "0".repeat(64),
      ...overrides,
    },
    select: { id: true },
  });
  return { id: job.id };
}

async function readJob(id: string): Promise<Record<string, unknown>> {
  const row = await prisma.renderJob.findUnique({ where: { id } });
  if (row === null) throw new Error(`job ${id} vanished`);
  return row as unknown as Record<string, unknown>;
}

beforeAll(async () => {
  const seed = await seedRenderFixture(prisma, 1);
  userId = seed.userId;
  clipId = seed.clipIds[0] ?? "";
  cleanup = seed.cleanup;
  // Build the policy once (pure config; validates DATABASE_URL fallback).
  buildTestPolicy();
});

afterAll(async () => {
  if (cleanup !== null) await cleanup();
  await prisma.$disconnect();
});

describe("TEST-RENDER-LEASE: claim CAS (§11.3)", () => {
  it("queued → running pins worker, lease, heartbeat and resets progress", async () => {
    const job = await mkJob({ progress: 7 });
    const now = new Date();
    const claimed = await jobs.claim(job.id, WORKER_A, now, TTL_MS);
    expect(claimed).not.toBeNull();
    expect(claimed?.status).toBe("running");
    expect(claimed?.lockedBy).toBe(WORKER_A);
    expect(claimed?.progress).toBeNull(); // reset at claim (X-03)
    expect(claimed?.startedAt).not.toBeNull();
    expect(claimed?.leaseExpiresAt?.getTime()).toBe(now.getTime() + TTL_MS);
    expect(claimed?.heartbeatAt?.getTime()).toBe(now.getTime());
    expect(claimed?.attempt).toBe(1);
  });

  it("a live lease blocks every other claimant (including the same worker)", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    expect(await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS)).toBeNull();
    expect(await jobs.claim(job.id, WORKER_B, new Date(), TTL_MS)).toBeNull();
  });

  it("expired lease + attempts remaining: exactly ONE reclaimer wins, then claims", async () => {
    const job = await mkJob();
    const past = new Date(Date.now() - TTL_MS - 1_000);
    await jobs.claim(job.id, WORKER_A, past, TTL_MS); // lease already expired

    const [first, second] = await Promise.all([
      jobs.claim(job.id, WORKER_B, new Date(), TTL_MS),
      jobs.claim(job.id, `lease-c.${TAG}`, new Date(), TTL_MS),
    ]);
    const winners = [first, second].filter((r) => r !== null);
    expect(winners).toHaveLength(1);
    const winner = winners[0];
    expect(winner?.status).toBe("running");
    expect(winner?.attempt).toBe(2); // reclaim consumed exactly one attempt
    expect([WORKER_B, `lease-c.${TAG}`]).toContain(winner?.lockedBy);
  });

  it("expired lease + no attempt remaining → terminal interrupted (D8)", async () => {
    const job = await mkJob({ attempt: 3, maxAttempts: 3 });
    const past = new Date(Date.now() - TTL_MS - 1_000);
    await jobs.claim(job.id, WORKER_A, past, TTL_MS);

    const reclaim = await jobs.claim(job.id, WORKER_B, new Date(), TTL_MS);
    expect(reclaim).toBeNull();
    const row = await readJob(job.id);
    expect(row.status).toBe("interrupted");
    expect(row.errorCode).toBe("INTERRUPTED_LEASE_EXPIRED");
    expect(row.lockedBy).toBeNull();
    expect(row.leaseExpiresAt).toBeNull();
    expect(row.completedAt).not.toBeNull();
    expect(row.attempt).toBe(3); // no attempt consumed → terminal
  });

  it("terminal rows are never claimable", async () => {
    for (const status of ["completed", "failed", "cancelled", "interrupted"]) {
      const job = await mkJob({ status, completedAt: new Date() });
      expect(await jobs.claim(job.id, WORKER_B, new Date(), TTL_MS)).toBeNull();
    }
  });

  it("unknown job id → null (no leak, no throw)", async () => {
    expect(
      await jobs.claim("00000000-0000-0000-0000-000000000000", WORKER_A, new Date(), TTL_MS),
    ).toBeNull();
  });
});

describe("TEST-RENDER-LEASE: heartbeat + progress CAS", () => {
  it("heartbeat extends the lease only for the owning worker", async () => {
    const job = await mkJob();
    const t0 = new Date();
    await jobs.claim(job.id, WORKER_A, t0, TTL_MS);

    expect(await jobs.heartbeat(job.id, WORKER_B, new Date(), TTL_MS)).toBe(false);
    const later = new Date(t0.getTime() + 5_000);
    expect(await jobs.heartbeat(job.id, WORKER_A, later, TTL_MS)).toBe(true);

    const row = await readJob(job.id);
    expect(row.lockedBy).toBe(WORKER_A);
    expect((row.leaseExpiresAt as Date).getTime()).toBe(later.getTime() + TTL_MS);
    expect((row.heartbeatAt as Date).getTime()).toBe(later.getTime());
  });

  it("heartbeat on a non-running row is a no-op", async () => {
    const job = await mkJob();
    expect(await jobs.heartbeat(job.id, WORKER_A, new Date(), TTL_MS)).toBe(false);
  });

  it("progress is monotonic within an attempt and rejects out-of-range values", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);

    expect(await jobs.updateProgress(job.id, WORKER_A, 40)).toBe(true);
    // Strictly-increasing CAS: re-writing the same value matches nothing
    // (the executor only ever emits `pct > last`, D-R08) — no-op, not a
    // regression: the stored value stays 40.
    expect(await jobs.updateProgress(job.id, WORKER_A, 40)).toBe(false);
    expect(await jobs.updateProgress(job.id, WORKER_A, 20)).toBe(false); // never regresses
    expect(await jobs.updateProgress(job.id, WORKER_B, 90)).toBe(false); // not ours
    expect(await jobs.updateProgress(job.id, WORKER_A, 101)).toBe(false); // range
    expect(await jobs.updateProgress(job.id, WORKER_A, -1)).toBe(false);
    expect(await jobs.updateProgress(job.id, WORKER_A, 12.5)).toBe(false); // integer only

    const row = await readJob(job.id);
    expect(row.progress).toBe(40);
  });

  it("the terminal complete CAS writes progress 100 and kills later writes (X-03)", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    expect(await jobs.complete(job.id, WORKER_A, "completed", new Date())).toBe(true);
    expect(await jobs.updateProgress(job.id, WORKER_A, 99)).toBe(false);
    const row = await readJob(job.id);
    expect(row.progress).toBe(100);
    expect(row.status).toBe("completed");
    expect(row.lockedBy).toBeNull();
    expect(row.leaseExpiresAt).toBeNull();
    // double-complete is a lost CAS
    expect(await jobs.complete(job.id, WORKER_A, "completed", new Date())).toBe(false);
  });
});

describe("TEST-RENDER-LEASE: fail() retry budget (§11.3, D-R02)", () => {
  it("transient + attempts remaining → requeued with attempt + 1 and the code stored", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    const result = await jobs.fail(
      job.id,
      WORKER_A,
      { code: "TIMEOUT", message: "FFmpeg execution exceeded the execution timeout.", transient: true },
      new Date(),
    );
    expect(result).toBe("requeued");
    const row = await readJob(job.id);
    expect(row.status).toBe("queued");
    expect(row.attempt).toBe(2);
    expect(row.errorCode).toBe("TIMEOUT");
    expect(row.lockedBy).toBeNull();
    expect(row.leaseExpiresAt).toBeNull();
    expect(row.progress).toBeNull(); // reset for the retry
  });

  it("transient on the LAST attempt → terminal failed (no retry after the third)", async () => {
    const job = await mkJob({ attempt: 3, maxAttempts: 3 });
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    const result = await jobs.fail(
      job.id,
      WORKER_A,
      { code: "TIMEOUT", message: "timed out", transient: true },
      new Date(),
    );
    expect(result).toBe("failed");
    const row = await readJob(job.id);
    expect(row.status).toBe("failed");
    expect(row.attempt).toBe(3);
    expect(row.completedAt).not.toBeNull();
  });

  it("non-transient → terminal failed even with attempts remaining", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    const result = await jobs.fail(
      job.id,
      WORKER_A,
      { code: "ASSET_MISSING", message: "Source media asset is not available.", transient: false },
      new Date(),
    );
    expect(result).toBe("failed");
    const row = await readJob(job.id);
    expect(row.status).toBe("failed");
    expect(row.errorCode).toBe("ASSET_MISSING");
    expect(row.attempt).toBe(1); // terminal never burns attempts
  });

  it("a foreign worker or an unclaimed row can never fail the job", async () => {
    const job = await mkJob();
    expect(
      await jobs.fail(job.id, WORKER_A, { code: "INTERNAL", message: "x", transient: false }, new Date()),
    ).toBeNull(); // still queued
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    expect(
      await jobs.fail(job.id, WORKER_B, { code: "INTERNAL", message: "x", transient: false }, new Date()),
    ).toBeNull(); // not ours
    const row = await readJob(job.id);
    expect(row.status).toBe("running");
  });

  it("stores a sanitized, capped error message (H-10)", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    const raw = `boom\u0007\t${"x".repeat(600)}`;
    await jobs.fail(job.id, WORKER_A, { code: "EXEC_FAILED", message: raw, transient: false }, new Date());
    const row = await readJob(job.id);
    const message = row.errorMessage as string;
    expect(message).not.toContain("\u0007"); // control chars stripped
    expect(message).not.toContain("\t");
    expect(message.length).toBeLessThanOrEqual(500);
  });
});

describe("TEST-RENDER-LEASE: cancellation (X-02, never a retry)", () => {
  it("queued cancels immediately — no worker involvement", async () => {
    const job = await mkJob();
    const now = new Date();
    const result = await jobs.requestCancel(job.id, now);
    expect(result?.status).toBe("cancelled");
    const row = await readJob(job.id);
    expect(row.status).toBe("cancelled");
    expect((row.cancelRequestedAt as Date).getTime()).toBe(now.getTime());
    expect(row.completedAt).not.toBeNull();
    expect(row.lockedBy).toBeNull();
    // never claimable afterwards
    expect(await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS)).toBeNull();
  });

  it("running sets the derived `cancelling` flag but keeps the status (X-02)", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    const result = await jobs.requestCancel(job.id, new Date());
    expect(result?.status).toBe("running"); // `cancelling` is NOT a status
    expect(result?.cancelRequestedAt).not.toBeNull();
    const row = await readJob(job.id);
    expect(row.status).toBe("running");
    expect(row.cancelRequestedAt).not.toBeNull();
  });

  it("markCancelled is worker-pinned and terminal", async () => {
    const job = await mkJob();
    await jobs.claim(job.id, WORKER_A, new Date(), TTL_MS);
    await jobs.requestCancel(job.id, new Date());

    expect(await jobs.markCancelled(job.id, WORKER_B, new Date())).toBe(false);
    expect(await jobs.markCancelled(job.id, WORKER_A, new Date())).toBe(true);

    const row = await readJob(job.id);
    expect(row.status).toBe("cancelled");
    expect(row.completedAt).not.toBeNull();
    expect(row.lockedBy).toBeNull();
    expect(await jobs.markCancelled(job.id, WORKER_A, new Date())).toBe(false); // already terminal
  });

  it("cancel on a terminal row is a no-op", async () => {
    const job = await mkJob({ status: "failed", completedAt: new Date() });
    const result = await jobs.requestCancel(job.id, new Date());
    expect(result?.status).toBe("failed");
    expect(result?.cancelRequestedAt).toBeNull();
  });

  it("double requestCancel keeps the first timestamp", async () => {
    const job = await mkJob();
    const first = await jobs.requestCancel(job.id, new Date());
    const ts = first?.cancelRequestedAt;
    await new Promise((r) => setTimeout(r, 10));
    const second = await jobs.requestCancel(job.id, new Date());
    expect(second?.cancelRequestedAt?.getTime()).toBe(ts?.getTime());
  });
});

describe("TEST-RENDER-LEASE: worker-context reads + dedupe", () => {
  it("findForWorker returns the full row; unknown id → null", async () => {
    const job = await mkJob();
    const row = await jobs.findForWorker(job.id);
    expect(row?.id).toBe(job.id);
    expect(await jobs.findForWorker("11111111-1111-1111-1111-111111111111")).toBeNull();
  });

  it("findProjectIdForWorker resolves the owning project (§9.3 key input)", async () => {
    const job = await mkJob();
    const row = await jobs.findForWorker(job.id);
    const projectId = await jobs.findProjectIdForWorker(row?.clipId ?? "");
    expect(projectId).not.toBeNull();
    expect(typeof projectId).toBe("string");
  });

  it("dedupe: a second create with the same key returns the existing row", async () => {
    const first = await mkJob();
    const row = await prisma.renderJob.findUnique({ where: { id: first.id } });
    const again = await jobs.create({
      tenantUserId: userId,
      clipId,
      editRevisionId: row?.editRevisionId ?? "",
      dedupeKey: row?.dedupeKey ?? "",
      rendererVersion: row?.rendererVersion ?? "",
      profileId: row?.profileId ?? "",
      profileVersion: row?.profileVersion ?? 1,
      profileHash: row?.profileHash ?? "",
    });
    expect(again.id).toBe(first.id);
    const count = await prisma.renderJob.count({ where: { dedupeKey: row?.dedupeKey ?? "" } });
    expect(count).toBe(1);
  });
});
