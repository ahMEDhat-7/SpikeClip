/**
 * M1-08 failure-class & bounded-retry tests (TEST-RENDER-RETRY).
 *
 * `EDIT-DOCUMENT.md` §11.3/§14.1 + decision D-R02, exercised through the
 * REAL `processRenderJob` pipeline against real Postgres and (where the
 * failure lives there) the real FFmpeg binary:
 *
 *  - terminal classes never consume a second attempt: renderer-runtime
 *    drift, revision hash tamper, invalid document, unpublished/hashed
 *    profile, missing/wrong-kind source asset, crop-aspect compile
 *    failure, bundled-font verification failure;
 *  - transient classes requeue with attempt + 1 and the §11.3 backoff
 *    (2 s then 8 s, ±20 % jitter, cap 60 s) recorded per failure;
 *  - no retry after the third failure — the row ends `failed`;
 *  - a storage read failure is transient, a renderer probe failure is
 *    transient (fails closed, never a fabricated version).
 *
 * Every assertion reads the row back from Postgres; `ctx.requeues`
 * captures exactly what the worker would hand BullMQ.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { hashDocument, type EditDocumentV1 } from "@spikeclip/shared";
import { processRenderJob } from "../render-processor";
import { resetRendererVersionCache, getRendererVersion } from "../renderer-fingerprint";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  digest,
  ensureRenderEnv,
  fixtureOne,
  fixtureZero,
  ensureSharedSourceFixture,
  installSourceFixture,
  prepareDocumentAsync,
  seedRenderFixture,
  TAG,
  type RenderTestContext,
} from "./render-test-helpers";

jest.setTimeout(300_000);

ensureRenderEnv();

const storageRoot = `/tmp/opencode/m108/retry-${TAG}`;
// Short execution bound so a real FFmpeg run hits the §11.3 timeout
// quickly (the transient class under test).
const policy = buildTestPolicy({ execTimeoutMs: 400, cancelPollMs: 50 });
const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

let userId = "";
let clipId = "";
let assetId = "";
let cleanupSeed: (() => Promise<void>) | null = null;
let seq = 0;

interface Row {
  status: string;
  attempt: number;
  errorCode: string | null;
}

async function readJob(id: string): Promise<Row> {
  const row = await ctx.shared.renderJob.findUnique({ where: { id } });
  if (row === null) throw new Error(`job ${id} vanished`);
  return { status: row.status, attempt: row.attempt, errorCode: row.errorCode };
}

/** Run one delivery and assert the row is terminal-failed at attempt 1. */
async function expectTerminal(jobId: string, code: string): Promise<void> {
  const before = ctx.requeues.length;
  const result = await processRenderJob(jobId, ctx.deps);
  expect(result).toBe("failed_terminal");
  const row = await readJob(jobId);
  expect(row.status).toBe("failed");
  expect(row.errorCode).toBe(code);
  expect(row.attempt).toBe(1); // terminal classes never burn attempts
  expect(ctx.requeues.length).toBe(before); // nothing re-enqueued
}

/** Build a valid fixture document job pointed at the real source asset. */
async function validJob(base: EditDocumentV1 = fixtureZero): Promise<string> {
  seq += 1;
  // Unique metadata → unique document hash → unique §11.2 dedupe key.
  // Without it `jobs.create` dedupe-hands back an EARLIER terminal row
  // of the same content and the claim CAS correctly reports no_claim.
  const unique: EditDocumentV1 = {
    ...base,
    metadata: { ...base.metadata, "spikeclip.test.seq": String(seq) },
  };
  const { document, hash } = await prepareDocumentAsync(unique, assetId);
  const setup = await createRenderJob(ctx, {
    tenantUserId: userId,
    clipId,
    document,
    hash,
    revision: 5_000 + seq,
  });
  return setup.jobId;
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

describe("TEST-RENDER-RETRY: terminal validation classes (D-R02, never retried)", () => {
  it("renderer runtime drift → INTERNAL / RENDER_RUNTIME_CHANGED (§8.2)", async () => {
    const { document, hash } = await prepareDocumentAsync(fixtureZero, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_100,
      rendererVersion: "0".repeat(64), // never the live probe value
    });
    await expectTerminal(setup.jobId, "INTERNAL");
    const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
    expect(row?.errorMessage).toContain("Render runtime changed");
  });

  it("revision hash tampered after write → INTERNAL (read-time §6.3 fail-closed)", async () => {
    const jobId = await validJob();
    const job = await ctx.shared.renderJob.findUnique({ where: { id: jobId } });
    await ctx.shared.editRevision.update({
      where: { id: job?.editRevisionId ?? "" },
      data: { hash: "f".repeat(64) },
    });
    await expectTerminal(jobId, "INTERNAL");
  });

  it("document that fails re-validation → INTERNAL / DOCUMENT_INVALID", async () => {
    seq += 1;
    const bogus = {} as unknown as EditDocumentV1;
    const hash = await hashDocument(bogus, digest);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document: bogus,
      hash,
      revision: 5_200 + seq,
    });
    await expectTerminal(setup.jobId, "INTERNAL");
    const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
    expect(row?.errorMessage).toContain("re-validation");
  });

  it("unpublished profile → PROFILE_MISMATCH", async () => {
    const { document, hash } = await prepareDocumentAsync(fixtureZero, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_300,
      profileId: "nope-profile-1",
      profileHash: "0".repeat(64),
    });
    await expectTerminal(setup.jobId, "PROFILE_MISMATCH");
  });

  it("stored profile hash ≠ published profile → PROFILE_MISMATCH", async () => {
    const { document, hash } = await prepareDocumentAsync(fixtureZero, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_400,
      profileHash: "0".repeat(64),
    });
    await expectTerminal(setup.jobId, "PROFILE_MISMATCH");
  });

  it("source asset row missing → ASSET_MISSING", async () => {
    const { document, hash } = await prepareDocumentAsync(fixtureZero, `ghost${TAG}`);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_500,
    });
    await expectTerminal(setup.jobId, "ASSET_MISSING");
  });

  it("source asset exists but kind ≠ source → ASSET_MISSING", async () => {
    const wrongKind = await ctx.shared.mediaAsset.create({
      data: {
        kind: "render",
        bucket: "test-bucket",
        storageKey: `render/wrong-${TAG}.mp4`,
        sha256: "0".repeat(64),
        bytes: BigInt(1),
        contentType: "video/mp4",
      },
      select: { id: true },
    });
    const { document, hash } = await prepareDocumentAsync(fixtureZero, wrongKind.id);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_600,
    });
    await expectTerminal(setup.jobId, "ASSET_MISSING");
    const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
    expect(row?.errorMessage).toContain("kind");
  });

  it("crop aspect ≠ output profile → compile CROP_ASPECT_MISMATCH (terminal)", async () => {
    const broken: EditDocumentV1 = {
      ...fixtureZero,
      video: {
        ...fixtureZero.video,
        crop: { ...fixtureZero.video.crop, width: 0.5 }, // 960×1080 ≠ 9:16
      },
    };
    const jobId = await validJob(broken);
    await expectTerminal(jobId, "CROP_ASPECT_MISMATCH");
  });

  it("caption render with an empty fontsDir → ASSET_MISSING (D-R09, no substitution)", async () => {
    const emptyFonts = join(storageRoot, "empty-fonts");
    await mkdir(emptyFonts, { recursive: true });
    const fontPolicy = buildTestPolicy({ execTimeoutMs: 400, cancelPollMs: 50, fontsDir: emptyFonts });
    // Same storage root as the main ctx: the source fixture is installed
    // there, so this run reaches the font check (not a download failure).
    const fontCtx = buildRenderContext(fontPolicy, storageRoot);
    try {
      const { document, hash } = await prepareDocumentAsync(
        { ...fixtureOne, metadata: { ...fixtureOne.metadata, "spikeclip.test.fonts": TAG } },
        assetId,
      );
      const setup = await createRenderJob(fontCtx, {
        tenantUserId: userId,
        clipId,
        document,
        hash,
        revision: 5_700,
      });
      const result = await processRenderJob(setup.jobId, fontCtx.deps);
      expect(result).toBe("failed_terminal");
      const row = await fontCtx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
      expect(row?.status).toBe("failed");
      expect(row?.errorCode).toBe("ASSET_MISSING");
      expect(row?.attempt).toBe(1);
      expect(row?.errorMessage).toContain("font");
      expect(fontCtx.requeues).toHaveLength(0);
    } finally {
      await fontCtx.close();
    }
  });
});

describe("TEST-RENDER-RETRY: transient classes + §11.3 bounded backoff", () => {
  it("storage read failure → transient ASSET_MISSING requeue (attempt + 1)", async () => {
    const jobId = await validJob();
    // Remove the materialized source: `createReadStream` fails → transient.
    await rm(join(storageRoot, "source/source-v1.mp4"), { force: true });

    const before = ctx.requeues.length;
    const result = await processRenderJob(jobId, ctx.deps);
    expect(result).toBe("requeued");
    const row = await readJob(jobId);
    expect(row.status).toBe("queued");
    expect(row.attempt).toBe(2);
    expect(row.errorCode).toBe("ASSET_MISSING");
    expect(ctx.requeues.length).toBe(before + 1);

    // Restore the fixture for the remaining tests.
    const fixture = await ensureSharedSourceFixture();
    await installSourceFixture(storageRoot, fixture);
  });

  it("FFmpeg timeout ×3 → requeue at 2 s then 8 s (±20 %), then terminal TIMEOUT", async () => {
    const jobId = await validJob();
    const delays: number[] = [];

    // Attempt 1 → requeued with the 2 s step.
    expect(await processRenderJob(jobId, ctx.deps)).toBe("requeued");
    let row = await readJob(jobId);
    expect(row.status).toBe("queued");
    expect(row.attempt).toBe(2);
    expect(row.errorCode).toBe("TIMEOUT");
    delays.push(ctx.requeues[ctx.requeues.length - 1]?.delayMs ?? -1);

    // Attempt 2 → requeued with the 8 s step.
    expect(await processRenderJob(jobId, ctx.deps)).toBe("requeued");
    row = await readJob(jobId);
    expect(row.status).toBe("queued");
    expect(row.attempt).toBe(3);
    expect(row.errorCode).toBe("TIMEOUT");
    delays.push(ctx.requeues[ctx.requeues.length - 1]?.delayMs ?? -1);

    // Attempt 3 (budget spent) → terminal, no further requeue.
    const before = ctx.requeues.length;
    expect(await processRenderJob(jobId, ctx.deps)).toBe("failed_terminal");
    row = await readJob(jobId);
    expect(row.status).toBe("failed");
    expect(row.attempt).toBe(3);
    expect(row.errorCode).toBe("TIMEOUT");
    expect(ctx.requeues.length).toBe(before); // no retry after the third

    // §11.3: 2 s and 8 s with ±20 % jitter, cap 60 s.
    expect(delays).toHaveLength(2);
    expect(delays[0]).toBeGreaterThanOrEqual(1_600);
    expect(delays[0]).toBeLessThanOrEqual(2_400);
    expect(delays[1]).toBeGreaterThanOrEqual(6_400);
    expect(delays[1]).toBeLessThanOrEqual(9_600);
  });

  it("renderer probe failure → transient INTERNAL (fails closed, no fabricated version)", async () => {
    const { document, hash } = await prepareDocumentAsync(
      { ...fixtureZero, metadata: { ...fixtureZero.metadata, "spikeclip.test.probe": TAG } },
      assetId,
    );
    // Explicit stored version: no probe runs during setup, so the only
    // probe in this test is the processor's (against a missing binary).
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 5_800,
      rendererVersion: "0".repeat(64),
    });
    // Drop the warm cache so `getRendererVersion` really executes the
    // probe — it throws BEFORE the parity check (fails closed).
    resetRendererVersionCache();
    const badPolicy = buildTestPolicy({ ffmpegPath: "/nonexistent-ffmpeg-m108" });
    const badCtx = buildRenderContext(badPolicy, `${storageRoot}-probe`);
    try {
      const result = await processRenderJob(setup.jobId, badCtx.deps);
      expect(result).toBe("requeued");
      const row = await readJob(setup.jobId);
      expect(row.status).toBe("queued");
      expect(row.attempt).toBe(2);
      expect(row.errorCode).toBe("INTERNAL");
      expect(badCtx.requeues).toHaveLength(1);
    } finally {
      await badCtx.close();
      await rm(`${storageRoot}-probe`, { recursive: true, force: true });
      // Restore the warm, real probe for any later use in this process.
      resetRendererVersionCache();
      await getRendererVersion("ffmpeg");
    }
  });
});
