/**
 * M1-08 cancellation & restart tests (TEST-RENDER-CANCEL, TEST-RENDER-RESTART).
 *
 * `EDIT-DOCUMENT.md` §11.3/X-02 against the REAL `processRenderJob` and
 * real FFmpeg:
 *
 * TEST-RENDER-CANCEL   — queued cancel is immediate; a cancel landing
 *                        mid-FFmpeg stops the child cooperatively and is
 *                        terminal `cancelled` with NO retry; the
 *                        post-claim cancel race (cancel observed on the
 *                        just-claimed row) is honoured before any render
 *                        work; a cancelled row is never claimable again.
 * TEST-RENDER-RESTART  — an expired lease from a dead replica is
 *                        reclaimed (attempt + 1) and the job renders to
 *                        completion with exactly one artifact: the
 *                        restart does not duplicate anything.
 */
import { access, mkdir, rm } from "node:fs/promises";
import { type EditDocumentV1 } from "@spikeclip/shared";
import { processRenderJob } from "../render-processor";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  ensureRenderEnv,
  ensureSharedSourceFixture,
  fixtureZero,
  installSourceFixture,
  jobTempDirs,
  listTempEntries,
  prepareDocumentAsync,
  seedRenderFixture,
  TAG,
  waitFor,
  type RenderTestContext,
} from "./render-test-helpers";

jest.setTimeout(600_000);

ensureRenderEnv();

const storageRoot = `/tmp/opencode/m108/cancel-${TAG}`;
const policy = buildTestPolicy({ cancelPollMs: 50 });
const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

let userId = "";
let clipId = "";
let assetId = "";
let cleanupSeed: (() => Promise<void>) | null = null;
let seq = 0;

interface Row {
  status: string;
  attempt: number;
  lockedBy: string | null;
  startedAt: Date | null;
  progress: number | null;
  cancelRequestedAt: Date | null;
  completedAt: Date | null;
  artifactId: string | null;
  errorCode: string | null;
  rendererVersion: string;
}

async function readJob(id: string): Promise<Row> {
  const row = await ctx.shared.renderJob.findUnique({ where: { id } });
  if (row === null) throw new Error(`job ${id} vanished`);
  return row as unknown as Row;
}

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
    revision: 8_000 + seq,
  });
  return { jobId: setup.jobId, hash };
}

beforeAll(async () => {
  await mkdir(storageRoot, { recursive: true });
  const seed = await seedRenderFixture(ctx.shared, 1);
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
});

describe("TEST-RENDER-CANCEL: cooperative cancellation (X-02, never a retry)", () => {
  it("cancel while queued is immediate; the worker later reports no_claim", async () => {
    const { jobId } = await uniqueJob("cxlq");
    const now = new Date();
    const result = await ctx.jobs.requestCancel(jobId, now);
    expect(result?.status).toBe("cancelled");

    const delivered = await processRenderJob(jobId, ctx.deps);
    expect(delivered).toBe("no_claim"); // terminal row, claim CAS refuses
    const row = await readJob(jobId);
    expect(row.status).toBe("cancelled");
    expect(row.attempt).toBe(1);
    expect(row.artifactId).toBeNull();
    expect(ctx.requeues).toHaveLength(0);
  });

  it("cancel mid-FFmpeg stops the child, cleans temp, never retries", async () => {
    const { jobId } = await uniqueJob("cxmid");

    const running = processRenderJob(jobId, ctx.deps);
    // Wait until FFmpeg is provably emitting progress (D-R08 → row
    // `progress` is only written from `-progress pipe:1`).
    await waitFor(
      async () => {
        const row = await readJob(jobId);
        return row.status === "running" && row.progress !== null ? row : null;
      },
      { timeoutMs: 120_000, intervalMs: 100, label: "ffmpeg emitting progress" },
    );

    const cancelAt = new Date();
    const flagged = await ctx.jobs.requestCancel(jobId, cancelAt);
    expect(flagged?.status).toBe("running"); // derived `cancelling`, not a status
    expect(flagged?.cancelRequestedAt).not.toBeNull();

    const outcome = await running;
    expect(outcome).toBe("cancelled");

    const row = await readJob(jobId);
    expect(row.status).toBe("cancelled");
    expect(row.completedAt).not.toBeNull();
    expect(row.lockedBy).toBeNull();
    expect(row.artifactId).toBeNull(); // nothing persisted
    expect(row.errorCode).toBeNull();
    expect(ctx.requeues).toHaveLength(0); // cancel is NEVER retried (X-02)

    // The per-job temp dir is gone (child stopped, then rm in finally).
    const leftovers = jobTempDirs(await listTempEntries(policy), jobId);
    expect(leftovers).toHaveLength(0);

    // A redelivery after cancel changes nothing.
    expect(await processRenderJob(jobId, ctx.deps)).toBe("no_claim");
    expect((await readJob(jobId)).status).toBe("cancelled");
  });

  it("post-claim cancel race: cancel observed on the just-claimed row → cancelled before render", async () => {
    const { jobId } = await uniqueJob("cxrace");
    // Race artifact: the cancel write landed while the row still looked
    // claimable (between the cancel reader's read and the claim CAS).
    // The processor's post-claim check must honour it BEFORE step 2.
    await ctx.shared.renderJob.update({
      where: { id: jobId },
      data: { cancelRequestedAt: new Date() },
    });

    const outcome = await processRenderJob(jobId, ctx.deps);
    expect(outcome).toBe("cancelled");
    const row = await readJob(jobId);
    expect(row.status).toBe("cancelled");
    expect(row.attempt).toBe(1);
    expect(row.artifactId).toBeNull();
    expect(row.progress).toBeNull(); // claim reset it; FFmpeg never ran
    expect(ctx.requeues).toHaveLength(0);

    // Never claimable afterwards.
    expect(await processRenderJob(jobId, ctx.deps)).toBe("no_claim");
  });
});

describe("TEST-RENDER-RESTART: expired-lease reclaim → exactly-once completion", () => {
  it("dead replica's expired lease is reclaimed (attempt + 1) and renders to ONE artifact", async () => {
    const { jobId, hash } = await uniqueJob("restart");

    // A dead replica claimed the job and never heartbeated: the lease
    // expired long ago (claim with a past `now`).
    const dead = await ctx.jobs.claim(jobId, `dead.${TAG}`, new Date(Date.now() - 120_000), 60_000);
    expect(dead).not.toBeNull();
    expect(dead?.attempt).toBe(1);

    const outcome = await processRenderJob(jobId, ctx.deps);
    expect(outcome).toBe("completed");

    const row = await readJob(jobId);
    expect(row.status).toBe("completed");
    expect(row.attempt).toBe(2); // exactly one reclaim consumed
    expect(row.progress).toBe(100);
    expect(row.lockedBy).toBeNull();
    expect(row.artifactId).not.toBeNull();

    // Exactly one artifact and one output object for the restarted job.
    const artifacts = await ctx.shared.artifact.count({
      where: { renderJobs: { some: { id: jobId } } },
    });
    expect(artifacts).toBe(1);
    const key = `renders/${(await ctx.shared.generatedClip.findUnique({ where: { id: clipId } }))?.projectId ?? ""}/${clipId}/${hash}/vertical-1080x1920/1/${row.rendererVersion}.mp4`;
    const assets = await ctx.shared.mediaAsset.count({ where: { storageKey: key } });
    expect(assets).toBe(1);
    await expect(access(ctx.storage.absolutePath(key))).resolves.toBeUndefined();

    // Temp cleaned; no stray requeues.
    const leftovers = jobTempDirs(await listTempEntries(policy), jobId);
    expect(leftovers).toHaveLength(0);
    expect(ctx.requeues).toHaveLength(0);
  });
});
