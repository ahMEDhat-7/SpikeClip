/**
 * M1-08 end-to-end render tests (TEST-RENDER-E2E, TEST-RENDER-DEDUPE).
 *
 * These run the ACTUAL worker rendering path (`processRenderJob`, the
 * same function the BullMQ worker calls) against real Postgres, the real
 * bundled O10 fonts and the real FFmpeg binary — TECH-09 evidence that
 * a `RenderJob` row becomes a validated 9:16 MP4 with exactly one
 * artifact and a §9.3 immutable output key.
 *
 * TEST-RENDER-E2E   — silent fixture, Arabic caption fixture (fonts
 *                     verified in-process, D-R09), shell-metacharacter
 *                     captions (CP-31: argv is data, never a shell),
 *                     ffprobe validation, temp-dir cleanup.
 * TEST-RENDER-DEDUPE — duplicate queue delivery renders exactly once;
 *                     duplicate `jobRepo.create` yields one row; a lost
 *                     artifact-link CAS fails CLOSED with
 *                     RENDER_JOB_DEDUPE_CONFLICT and compensates the
 *                     staged object (§11.2/§7.3).
 */
import { createHash } from "node:crypto";
import { access, mkdir, rm } from "node:fs/promises";
import { computeProfileHash, getPublishedProfile, type EditDocumentV1 } from "@spikeclip/shared";
import { PersistenceError } from "../../../domain/errors/persistence-error";
import { processRenderJob, renderDedupeKey } from "../render-processor";
import { getRendererVersion } from "../renderer-fingerprint";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  digest,
  ensureRenderEnv,
  ensureSharedSourceFixture,
  ffprobeFile,
  fixtureOne,
  fixtureZero,
  installSourceFixture,
  jobTempDirs,
  listTempEntries,
  prepareDocumentAsync,
  seedRenderFixture,
  TAG,
  type RenderTestContext,
} from "./render-test-helpers";

jest.setTimeout(600_000);

ensureRenderEnv();

const storageRoot = `/tmp/opencode/m108/e2e-${TAG}`;
// `slotMaxWaitMs` deliberately generous: the duplicate-delivery test
// needs the SECOND delivery to WAIT for the first render (serialization)
// rather than fall into the SLOT_BUSY backpressure path — under full
// suite load a render can exceed the default 30 s wait. The SLOT_BUSY
// path itself is covered by TEST-RENDER-CAP with a 400 ms bound.
const policy = buildTestPolicy({ slotMaxWaitMs: 240_000, slotPollMs: 200 });
const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

let userId = "";
let clipId = "";
let projectId = "";
let assetId = "";
let cleanupSeed: (() => Promise<void>) | null = null;
let seq = 0;

async function readJob(id: string): Promise<Record<string, unknown>> {
  const row = await ctx.shared.renderJob.findUnique({ where: { id } });
  if (row === null) throw new Error(`job ${id} vanished`);
  return row as unknown as Record<string, unknown>;
}

/** Unique document (metadata salt) → unique §11.2 dedupe key per job. */
async function uniqueDoc(base: EditDocumentV1, salt: string): Promise<EditDocumentV1> {
  return { ...base, metadata: { ...base.metadata, [`spikeclip.test.${salt}`]: String((seq += 1)) } };
}

interface RenderedJob {
  readonly jobId: string;
  readonly hash: string;
  readonly key: string;
}

/**
 * Run one job to a terminal `completed*` status and assert the terminal
 * row shape. `expectedStatus` defaults to `completed`; the M1-09 QA gate
 * maps a `pass_with_warnings` report to `completed_with_warnings` (§12.3),
 * which oversized captions deliberately exercise.
 */
async function renderToCompletion(
  doc: EditDocumentV1,
  label: string,
  expectedStatus: "completed" | "completed_with_warnings" = "completed",
): Promise<RenderedJob> {
  const { document, hash } = await prepareDocumentAsync(doc, assetId);
  const setup = await createRenderJob(ctx, {
    tenantUserId: userId,
    clipId,
    document,
    hash,
    revision: 7_000 + (seq += 1),
  });
  const result = await processRenderJob(setup.jobId, ctx.deps);
  expect(result).toBe("completed");

  const row = await readJob(setup.jobId);
  expect(row.status).toBe(expectedStatus);
  expect(row.progress).toBe(100); // X-03: only the complete CAS writes 100
  expect(row.attempt).toBe(1);
  expect(row.errorCode).toBeNull();
  expect(row.lockedBy).toBeNull();
  expect(row.leaseExpiresAt).toBeNull();
  expect(row.completedAt).not.toBeNull();
  expect(row.artifactId).not.toBeNull();

  // §9.3 immutable output key, segment for segment.
  const expectedKey = `renders/${projectId}/${clipId}/${hash}/${setup.profileId}/${setup.profileVersion}/${setup.rendererVersion}.mp4`;
  const artifact = await ctx.shared.artifact.findUnique({ where: { id: row.artifactId as string } });
  expect(artifact).not.toBeNull();
  const mediaAsset = await ctx.shared.mediaAsset.findUnique({
    where: { id: artifact?.mediaAssetId ?? "" },
  });
  expect(mediaAsset?.storageKey).toBe(expectedKey);
  expect(mediaAsset?.kind).toBe("render");

  // The bytes really exist on disk at that key, with the recorded hash.
  const abs = ctx.storage.absolutePath(expectedKey);
  await expect(access(abs)).resolves.toBeUndefined();
  const probe = await ffprobeFile(abs);
  const video = probe.streams.find((s) => s.codec_type === "video");
  expect(video).toBeDefined();
  expect(video?.codec_name).toBe("h264");
  expect(video?.width).toBe(1080);
  expect(video?.height).toBe(1920);
  const duration = Number(probe.format.duration ?? "0");
  expect(duration).toBeGreaterThan(29);
  expect(duration).toBeLessThan(31);

  // Per-job temp dir removed (§11.3 cleanup) — on success AND failure.
  const leftovers = jobTempDirs(await listTempEntries(policy), setup.jobId);
  expect(leftovers).toHaveLength(0);

  void label;
  return { jobId: setup.jobId, hash, key: expectedKey };
}

beforeAll(async () => {
  await mkdir(storageRoot, { recursive: true });
  const seed = await seedRenderFixture(ctx.shared, 2);
  userId = seed.userId;
  projectId = seed.projectId;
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

describe("TEST-RENDER-E2E: real FFmpeg render of the actual worker path", () => {
  it("silent fixture → completed 1080×1920 H.264 MP4, key + cleanup verified", async () => {
    const doc = await uniqueDoc(fixtureZero, "silent");
    await renderToCompletion(doc, "silent");
  });

  it("Arabic caption fixture → completed with in-process font verification (D-R09)", async () => {
    // `verifyBundledFonts` runs INSIDE processRenderJob before spawn;
    // an empty/mismatched fontsDir would fail the job here (covered by
    // TEST-RENDER-RETRY). The rendered file must carry source audio.
    const doc = await uniqueDoc(fixtureOne, "captions");
    const { key } = await renderToCompletion(doc, "captions");
    const probe = await ffprobeFile(ctx.storage.absolutePath(key));
    const audio = probe.streams.find((s) => s.codec_type === "audio");
    expect(audio).toBeDefined();
    expect(audio?.codec_name).toBe("aac");
  });

  it("caption text containing shell metacharacters renders literally (CP-31)", async () => {
    const markerA = `/tmp/opencode/m108/pwned-e2e-a-${TAG}`;
    const markerB = `/tmp/opencode/m108/pwned-e2e-b-${TAG}`;
    const markerC = `/tmp/opencode/m108/pwned-e2e-c-${TAG}`;
    const base = await uniqueDoc(fixtureOne, "meta");
    const doc: EditDocumentV1 = {
      ...base,
      captions: {
        ...base.captions,
        cues: base.captions.cues.map((cue, i) =>
          i === 0
            ? {
                ...cue,
                text: `hi; touch ${markerA} $(touch ${markerB}) \`touch ${markerC}\` | end`,
              }
            : cue,
        ),
      },
    };
    // M1-09 QA gate: the metachar text deliberately overflows the caption
    // safe area (10 wrapped lines at 60 px ≈ 780 px > 538 px safe height) →
    // `CAPTION_SAFE_AREA` is `warn` → outcome `pass_with_warnings` → the
    // terminal status is `completed_with_warnings` (§12.3), NOT a failure.
    const { key, jobId } = await renderToCompletion(doc, "metachar", "completed_with_warnings");
    const row = await readJob(jobId);
    expect(row.qaOutcome).toBe("pass_with_warnings");
    // The argv is an argument array executed with shell:false — none of
    // the metacharacters may have been interpreted by a shell.
    for (const marker of [markerA, markerB, markerC]) {
      await expect(access(marker)).rejects.toThrow();
    }
    await expect(access(ctx.storage.absolutePath(key))).resolves.toBeUndefined();
  });
});

describe("TEST-RENDER-DEDUPE: exactly-once semantics (§11.2)", () => {
  it("concurrent duplicate delivery → one `completed` + one `no_claim`, one artifact", async () => {
    const doc = await uniqueDoc(fixtureZero, "dup");
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 7_500,
    });

    const [a, b] = await Promise.all([
      processRenderJob(setup.jobId, ctx.deps),
      processRenderJob(setup.jobId, ctx.deps),
    ]);
    const outcomes = [a, b].sort();
    // The slot serializes the two deliveries; the loser's claim CAS
    // finds the terminal row and writes nothing.
    expect(outcomes).toEqual(["completed", "no_claim"].sort());

    const row = await readJob(setup.jobId);
    expect(row.status).toBe("completed");
    expect(row.artifactId).not.toBeNull();
    const artifacts = await ctx.shared.artifact.count({
      where: { id: row.artifactId as string },
    });
    expect(artifacts).toBe(1);
    // Exactly ONE render MediaAsset exists for this output key.
    const key = `renders/${projectId}/${clipId}/${hash}/vertical-1080x1920/1/${row.rendererVersion}.mp4`;
    const assets = await ctx.shared.mediaAsset.count({ where: { storageKey: key } });
    expect(assets).toBe(1);
    const leftovers = jobTempDirs(await listTempEntries(policy), setup.jobId);
    expect(leftovers).toHaveLength(0);
  });

  it("concurrent jobRepo.create with the same dedupeKey → exactly one row", async () => {
    const doc = await uniqueDoc(fixtureZero, "create");
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    // Build the create arguments once, then race the create itself.
    const profile = getPublishedProfile("vertical-1080x1920", 1);
    const rendererVersion = await getRendererVersion(policy.ffmpegPath);
    const revision = await ctx.revisions.create({
      tenantUserId: userId,
      clipId,
      revision: 7_600,
      hash,
      document,
    });
    const profileHash =
      profile === null ? "" : await computeProfileHash(profile, digest);
    const dedupeKey = renderDedupeKey(
      clipId,
      hash,
      "vertical-1080x1920",
      1,
      profileHash,
      rendererVersion,
    );

    const createOnce = (): ReturnType<typeof ctx.jobs.create> =>
      ctx.jobs.create({
        tenantUserId: userId,
        clipId,
        editRevisionId: revision.id,
        dedupeKey,
        rendererVersion,
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        profileHash,
      });

    const settled = await Promise.allSettled([createOnce(), createOnce()]);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const s of settled) {
      if (s.status === "rejected") {
        // A race loser may surface as a typed PersistenceError — never
        // as an unhandled crash, and never as a second row.
        expect(s.reason).toBeInstanceOf(PersistenceError);
      }
    }
    const rows = await ctx.shared.renderJob.count({ where: { dedupeKey } });
    expect(rows).toBe(1);
  });

  it("lost artifact-link CAS → RENDER_JOB_DEDUPE_CONFLICT + staged-object compensation", async () => {
    const doc = await uniqueDoc(fixtureZero, "link");
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 7_700,
    });

    // Simulate the winning concurrent completion: the job ALREADY has an
    // artifact attached, so the `artifactId IS NULL` CAS can never match.
    const preAsset = await ctx.shared.mediaAsset.create({
      data: {
        projectId,
        kind: "render",
        bucket: "test-bucket",
        storageKey: `renders/pre-${TAG}.mp4`,
        sha256: createHash("sha256").update(`pre-${TAG}`).digest("hex"),
        bytes: BigInt(4),
        contentType: "video/mp4",
      },
      select: { id: true },
    });
    const preArtifact = await ctx.shared.artifact.create({
      data: {
        projectId,
        type: "render",
        version: 1,
        hash: "0".repeat(64),
        mediaAssetId: preAsset.id,
      },
      select: { id: true },
    });
    await ctx.shared.renderJob.update({
      where: { id: setup.jobId },
      data: { artifactId: preArtifact.id },
    });

    // Fresh content (unique sha → NOT the dedupe-hit path, so an object
    // IS staged and the compensation is observable).
    const content = Buffer.from(`link-conflict-${TAG}-${Date.now()}`);
    const contentSha = createHash("sha256").update(content).digest("hex");
    const stagedKey = `renders/${projectId}/${clipId}/${hash}/vertical-1080x1920/1/${"0".repeat(64)}.mp4`;
    const before = ctx.storage.deleted.length;

    let caught: unknown;
    try {
      await ctx.staged.stageAndCommit({
        content,
        contentType: "video/mp4",
        sha256: contentSha,
        bytes: String(content.byteLength),
        kind: "render",
        projectId,
        storageKey: stagedKey,
        linkJobId: setup.jobId,
        artifact: { type: "render", version: 1, hash: "0".repeat(64), payload: null },
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe("RENDER_JOB_DEDUPE_CONFLICT");

    // Compensation: the staged object was deleted (no orphan bytes) …
    expect(ctx.storage.deleted.length).toBe(before + 1);
    expect(ctx.storage.deleted[ctx.storage.deleted.length - 1]).toBe(stagedKey);
    // … and no orphan MediaAsset row carries the conflicted content.
    const orphans = await ctx.shared.mediaAsset.count({ where: { sha256: contentSha } });
    expect(orphans).toBe(0);
    // The pre-existing artifact link is untouched (still exactly one).
    const row = await readJob(setup.jobId);
    expect(row.artifactId).toBe(preArtifact.id);
  });
});
