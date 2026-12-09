/**
 * M1-08 BullMQ render-queue tests (TEST-RENDER-QUEUE).
 *
 * The LAST mile of the worker path: the real `buildRenderQueueAndWorker`
 * factory (D-R06 function wiring), a real Redis, a real BullMQ
 * `queue.add` → `Worker` consumption → `processRenderJob` → DB row
 * `completed` with one artifact.
 *
 * `render.worker` reads its Redis connection from module-level env
 * (`renderConnectionOptions`), so the REDIS_* environment is installed
 * BEFORE the dynamic import — a static import would freeze whatever
 * ambient env the test runner had.
 *
 * Fail-closed contract (D-R05/R03): without `slotDatabaseUrl` the
 * factory must refuse to build the worker at all (no queue, no consumer)
 * — the cross-replica cap can never be silently skipped.
 */
import { access, mkdir, rm } from "node:fs/promises";
import { QueueName } from "@spikeclip/shared";
import type { PrismaService } from "../../database/prisma.service";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  ensureRenderEnv,
  ensureSharedSourceFixture,
  fixtureZero,
  installSourceFixture,
  loadEnvValue,
  prepareDocumentAsync,
  seedRenderFixture,
  TAG,
  waitFor,
  type RenderTestContext,
} from "./render-test-helpers";

jest.setTimeout(360_000);

ensureRenderEnv();

// Redis env BEFORE the worker module is loaded (module-level options).
process.env.REDIS_HOST = loadEnvValue("REDIS_HOST") ?? "localhost";
process.env.REDIS_PORT = loadEnvValue("REDIS_PORT") ?? "6379";
const redisPassword = loadEnvValue("REDIS_PASSWORD");
if (redisPassword !== undefined && redisPassword !== "") {
  process.env.REDIS_PASSWORD = redisPassword;
}

const storageRoot = `/tmp/opencode/m108/queue-${TAG}`;
const policy = buildTestPolicy();
const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

let userId = "";
let clipId = "";
let projectId = "";
let assetId = "";
let cleanupSeed: (() => Promise<void>) | null = null;
let seq = 0;

type WorkerModule = typeof import("../render.worker");
let workerMod: WorkerModule | null = null;
let started: Awaited<ReturnType<WorkerModule["buildRenderQueueAndWorker"]>> | null = null;

beforeAll(async () => {
  await mkdir(storageRoot, { recursive: true });
  const seed = await seedRenderFixture(ctx.shared, 1);
  userId = seed.userId;
  clipId = seed.clipIds[0] ?? "";
  projectId = seed.projectId;
  cleanupSeed = seed.cleanup;

  const fixture = await ensureSharedSourceFixture();
  await installSourceFixture(storageRoot, fixture);
  assetId = await createSourceAsset(ctx.shared, seed.projectId, fixture);

  // Dynamic import AFTER the env above is in place.
  workerMod = await import("../render.worker");
});

afterAll(async () => {
  if (started !== null) await started.close();
  if (cleanupSeed !== null) await cleanupSeed();
  await ctx.close();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("TEST-RENDER-QUEUE: real BullMQ producer/consumer over real Redis", () => {
  it("fails closed when the dedicated slot datasource is not configured", () => {
    if (workerMod === null) throw new Error("render.worker not imported");
    const refused = workerMod.buildRenderQueueAndWorker(
      ctx.shared as unknown as PrismaService,
      ctx.storage,
      { ...policy, slotDatabaseUrl: null },
    );
    // No queue handle, no worker, no consumer — the cap is mandatory.
    expect(refused).toBeNull();
  });

  it("queue.add → worker → DB row completed with exactly one artifact", async () => {
    if (workerMod === null) throw new Error("render.worker not imported");
    started =
      workerMod.buildRenderQueueAndWorker(
        ctx.shared as unknown as PrismaService,
        ctx.storage,
        policy,
      ) ?? null;
    expect(started).not.toBeNull();
    expect(started?.queue.name).toBe(QueueName.RENDER);

    // Create the job through the same repository graph the API uses.
    seq += 1;
    const doc = {
      ...fixtureZero,
      metadata: { ...fixtureZero.metadata, "spikeclip.test.queue": String(seq) },
    };
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 9_500 + seq,
    });

    // One BullMQ delivery; the DB row is the single retry budget.
    await started?.queue.add("render", { jobId: setup.jobId });

    const row = await waitFor(
      async () => {
        const r = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
        return r !== null && (r.status === "completed" || r.status === "failed") ? r : null;
      },
      { timeoutMs: 240_000, intervalMs: 250, label: "render row terminal via BullMQ" },
    );

    expect(row.status).toBe("completed");
    expect(row.progress).toBe(100);
    expect(row.attempt).toBe(1);
    expect(row.errorCode).toBeNull();
    expect(row.artifactId).not.toBeNull();
    expect(row.bullJobId).toBeNull(); // producer never pins BullMQ ids (D-R06)

    // Exactly one artifact + the §9.3 output object on disk.
    const artifacts = await ctx.shared.artifact.count({
      where: { renderJobs: { some: { id: setup.jobId } } },
    });
    expect(artifacts).toBe(1);
    const artifact = await ctx.shared.artifact.findUnique({
      where: { id: row.artifactId as string },
    });
    const mediaAsset = await ctx.shared.mediaAsset.findUnique({
      where: { id: artifact?.mediaAssetId ?? "" },
    });
    const expectedKey = `renders/${projectId}/${clipId}/${hash}/vertical-1080x1920/1/${row.rendererVersion}.mp4`;
    expect(mediaAsset?.storageKey).toBe(expectedKey);
    await expect(access(ctx.storage.absolutePath(expectedKey))).resolves.toBeUndefined();
  });
});
