/**
 * M1-08 cross-replica global render slot tests (TEST-RENDER-CAP).
 *
 * `EDIT-DOCUMENT.md` §11.2 "Global slot" + TECH-09 ("run two worker
 * processes against one Postgres; assert only one render executes at a
 * time"), decisions D-R03/D-R06:
 *
 * Part A (in-process) — a foreign holder of the advisory-lock key makes
 *   `processRenderJob` report SLOT_BUSY: the row is NOT touched (still
 *   `queued`, attempt 1, no lease, no error) and the worker re-enqueues
 *   with `slotBusyDelayMs` — backpressure without burning an attempt.
 *
 * Part B (two REAL processes) — spawns `render-worker.test-harness.ts`
 * twice (independent Prisma pools, shared disk storage, one job each),
 * both racing the same advisory-lock key family. Evidence file asserts:
 *   - `pg_locks` granted-count for the key family NEVER exceeds 1
 *     (sampled by both processes at 1 Hz for the whole run);
 *   - each job completes exactly once, with exactly one artifact;
 *   - at least one sample observes the lock HELD (the cap was exercised);
 *   - both processes exit 0 with no infra faults; temp dirs cleaned.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import type { EditDocumentV1 } from "@spikeclip/shared";
import { processRenderJob } from "../render-processor";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  DEV_IMAGE_DIGEST,
  ensureRenderEnv,
  ensureSharedSourceFixture,
  fixtureZero,
  installSourceFixture,
  jobTempDirs,
  listTempEntries,
  loadDatabaseUrl,
  prepareDocumentAsync,
  seedRenderFixture,
  TAG,
  type RenderTestContext,
} from "./render-test-helpers";

jest.setTimeout(600_000);

ensureRenderEnv();

const storageRoot = `/tmp/opencode/m108/cap-${TAG}`;
const evidenceFile = `/tmp/opencode/m108/evidence/cap-${TAG}.jsonl`;
const policy = buildTestPolicy({ slotMaxWaitMs: 400, slotPollMs: 50, slotBusyDelayMs: 1_234 });
const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

let userId = "";
let clipId = "";
let assetId = "";
let cleanupSeed: (() => Promise<void>) | null = null;
let seq = 0;

async function uniqueJob(salt: string): Promise<{ jobId: string; hash: string }> {
  seq += 1;
  const doc: EditDocumentV1 = {
    ...fixtureZero,
    metadata: { ...fixtureZero.metadata, [`spikeclip.test.${salt}`]: String(seq) },
  };
  const { document, hash } = await prepareDocumentAsync(doc, assetId);
  const setup = await createRenderJob(ctx, {
    tenantUserId: userId,
    clipId,
    document,
    hash,
    revision: 9_000 + seq,
  });
  return { jobId: setup.jobId, hash };
}

interface EvidenceLine {
  readonly pid?: number;
  readonly event?: string;
  readonly jobId?: string;
  readonly result?: string;
  readonly held?: number;
  readonly hardFailures?: number;
  readonly at?: string;
  readonly startedAt?: number;
  readonly endedAt?: number;
}

beforeAll(async () => {
  await mkdir(storageRoot, { recursive: true });
  await mkdir("/tmp/opencode/m108/evidence", { recursive: true });
  const seed = await seedRenderFixture(ctx.shared, 2);
  userId = seed.userId;
  clipId = seed.clipIds[0] ?? "";
  cleanupSeed = seed.cleanup;

  const fixture = await ensureSharedSourceFixture();
  await installSourceFixture(storageRoot, fixture);
  assetId = await createSourceAsset(ctx.shared, seed.projectId, fixture);
});

afterAll(async () => {
  if (cleanupSeed !== null) await cleanupSeed();
  await ctx.close();
  await rm(storageRoot, { recursive: true, force: true });
  await rm(evidenceFile, { force: true });
});

describe("TEST-RENDER-CAP: DB-backed global slot (D-R03, TECH-09)", () => {
  it("foreign lock holder → SLOT_BUSY: row untouched + delayed requeue, no attempt burned", async () => {
    const { jobId } = await uniqueJob("busy");

    // Hold the slot key on an independent connection for the duration
    // of the attempt (advisory xact lock; auto-released at commit).
    const holdClient = new PrismaClient({ datasources: { db: { url: loadDatabaseUrl() } } });
    let markLock = (): void => undefined;
    const lockSeen = new Promise<void>((resolve) => {
      markLock = resolve;
    });
    let lockAcquired = false;
    const txDone = holdClient.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${policy.globalSlotKey}) AS locked`;
        lockAcquired = rows[0]?.locked === true;
        markLock();
        await new Promise((r) => setTimeout(r, 2_500));
      },
      { timeout: 15_000 },
    );
    await lockSeen;
    expect(lockAcquired).toBe(true);

    try {
      // A context sharing the same slot key (per-file SLOT_BASE).
      const busyCtx = buildRenderContext(policy, storageRoot);
      try {
        const result = await processRenderJob(jobId, busyCtx.deps);
        expect(result).toBe("requeued");
        // The exact §11.3 backpressure delay, and nothing else recorded.
        expect(busyCtx.requeues).toEqual([{ jobId, delayMs: 1_234 }]);

        // The row was never claimed: no lease, no attempt, no error.
        const row = await ctx.shared.renderJob.findUnique({ where: { id: jobId } });
        expect(row?.status).toBe("queued");
        expect(row?.attempt).toBe(1);
        expect(row?.lockedBy).toBeNull();
        expect(row?.leaseExpiresAt).toBeNull();
        expect(row?.startedAt).toBeNull();
        expect(row?.progress).toBeNull();
        expect(row?.errorCode).toBeNull();
        expect(row?.cancelRequestedAt).toBeNull();
      } finally {
        await busyCtx.close();
      }
    } finally {
      await txDone;
      await holdClient.$disconnect();
    }
  });

  it("two spawned worker processes → renders serialized cluster-wide (pg_locks ≤ 1)", async () => {
    const jobA = await uniqueJob("repa");
    const jobB = await uniqueJob("repb");

    // Independent process env: own pools, shared disk, one job each —
    // both race the SAME advisory key family (RENDER_SLOT_KEY).
    const apiRoot = join(__dirname, "../../../..");
    const harnessEntry = "src/infrastructure/render/render-worker.test-harness.ts";
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      DATABASE_URL: loadDatabaseUrl(),
      // MUST equal the marker the jobs were created with (§8.2 facts
      // include containerImageDigest) — same labeled dev identity.
      CONTAINER_IMAGE_DIGEST: DEV_IMAGE_DIGEST,
      CLIPS_DIR: storageRoot,
      CLIP_SIGNING_SECRET: "cap-test-secret",
      RENDER_HARNESS_EVIDENCE_FILE: evidenceFile,
      RENDER_SLOT_KEY: String(policy.globalSlotKey),
      RENDER_TMP_ROOT: policy.tempRoot,
      RENDER_EXEC_TIMEOUT_MS: "300000",
      RENDER_SLOT_MAX_WAIT_MS: "60000",
      RENDER_SLOT_BUSY_DELAY_MS: "500",
      RENDER_CANCEL_POLL_MS: "100",
      RENDER_HARNESS_SAMPLE_MS: "250",
    };

    const runHarness = (
      jobIds: readonly string[],
    ): Promise<{ code: number | null; out: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn(join(apiRoot, "node_modules/.bin/ts-node"), [harnessEntry], {
          cwd: apiRoot,
          env: { ...baseEnv, RENDER_HARNESS_JOB_IDS: jobIds.join(",") },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        child.stdout.on("data", (d: Buffer) => {
          out += d.toString();
        });
        child.stderr.on("data", (d: Buffer) => {
          out += d.toString();
        });
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, out }));
      });

    // Both replicas start at once; each owns one job so both processes
    // MUST render, contending for the single slot key.
    const [a, b] = await Promise.all([
      runHarness([jobA.jobId]),
      runHarness([jobB.jobId]),
    ]);
    expect(a.code).toBe(0);
    expect(b.code).toBe(0);

    const lines = (await readFile(evidenceFile, "utf8"))
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as EvidenceLine);

    // Lifecycle: both processes started and finished with zero faults.
    expect(lines.filter((l) => l.event === "started")).toHaveLength(2);
    const done = lines.filter((l) => l.event === "done");
    expect(done).toHaveLength(2);
    expect(done.every((l) => l.hardFailures === 0)).toBe(true);
    expect(lines.filter((l) => l.event === "job-fault")).toHaveLength(0);

    // TECH-09 core: the granted-count of the slot key family, sampled
    // independently by BOTH processes at 1 Hz, never exceeds 1.
    const lockSamples = lines.filter((l) => l.event === "pg_locks");
    expect(lockSamples.length).toBeGreaterThan(0);
    expect(Math.max(...lockSamples.map((l) => l.held ?? 0))).toBeLessThanOrEqual(1);
    // …and the cap was actually exercised: some sample saw it HELD.
    expect(Math.max(...lockSamples.map((l) => l.held ?? 0))).toBe(1);

    // Exactly one completion per job (the loser's claim CAS is a no-op).
    for (const jobId of [jobA.jobId, jobB.jobId]) {
      const completions = lines.filter((l) => l.event === "job" && l.jobId === jobId && l.result === "completed");
      expect(completions).toHaveLength(1);
    }

    // Each completed render ran while SOMEONE held the cap: every
    // completed delivery's wall window contains a held==1 sample.
    const completions = lines.filter((l) => l.event === "job" && l.result === "completed");
    expect(completions).toHaveLength(2);
    const pids = new Set(completions.map((l) => l.pid));
    expect(pids.size).toBe(2); // both replicas really rendered
    for (const c of completions) {
      const start = c.startedAt ?? Number.MAX_SAFE_INTEGER;
      const end = c.endedAt ?? 0;
      const heldDuring = lockSamples.some((s) => {
        const t = s.at === undefined ? Number.NaN : Date.parse(s.at);
        return s.held === 1 && Number.isFinite(t) && t >= start && t <= end;
      });
      expect(heldDuring).toBe(true);
    }

    // Final row state: both completed with exactly one artifact each.
    for (const { jobId } of [jobA, jobB]) {
      const row = await ctx.shared.renderJob.findUnique({ where: { id: jobId } });
      expect(row?.status).toBe("completed");
      expect(row?.attempt).toBe(1);
      expect(row?.progress).toBe(100);
      expect(row?.artifactId).not.toBeNull();
      const artifacts = await ctx.shared.artifact.count({
        where: { renderJobs: { some: { id: jobId } } },
      });
      expect(artifacts).toBe(1);
    }

    // Both replicas cleaned their per-job temp dirs (no `job-*` left).
    const leftovers = [
      ...jobTempDirs(await listTempEntries(policy), jobA.jobId),
      ...jobTempDirs(await listTempEntries(policy), jobB.jobId),
    ];
    expect(leftovers).toHaveLength(0);
  });
});
