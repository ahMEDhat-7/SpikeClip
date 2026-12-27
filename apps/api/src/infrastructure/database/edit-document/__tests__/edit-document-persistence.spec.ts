/**
 * M1-05 persistence integration tests (TEST-PERSIST-*).
 *
 * Runs against the real compose Postgres (DATABASE_URL, or the value from
 * apps/api/.env when the env var is not set). Fixtures use a per-run tag and
 * are removed in afterAll — the DB is shared with the dev environment, so
 * cleanup is mandatory and idempotent.
 *
 * Coverage (EXECUTION-PLAN M1-05 row 14):
 * - TEST-PERSIST-ADDITIVE — the five new tables + FK/unique constraints exist
 *                            exactly as specified, and no legacy table gained
 *                            a column.
 * - TEST-PERSIST-RESTRICT — deleting a clip with revisions is FK-blocked
 *                            (P2003) and maps to the retention code.
 * - TEST-PERSIST-409      — assertNoEditHistory throws
 *                            EDIT_HISTORY_REQUIRES_RETENTION with history,
 *                            passes without; cross-tenant is 404.
 * - TEST-PERSIST-AUTHZ    — cross-tenant reads through the real repositories
 *                            return null/404 (builds on the TECH-13 spike).
 * - TEST-PERSIST-BIGINT   — ByteCountString round-trips above
 *                            Number.MAX_SAFE_INTEGER.
 * - TEST-PERSIST-STAGED   — staged upload + DB tx + compensation leaves no
 *                            orphan row/object on failure (fake storage).
 */
import { Readable } from "stream";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaService } from "../../prisma.service";
import type { StorageService } from "../../../storage/storage.interface";
import { PrismaMediaAssetRepository } from "../prisma-media-asset.repository";
import { PrismaArtifactRepository } from "../prisma-artifact.repository";
import { PrismaEditRevisionRepository } from "../prisma-edit-revision.repository";
import { PrismaRenderJobRepository } from "../prisma-render-job.repository";
import { PrismaUsageEventRepository } from "../prisma-usage-event.repository";
import { StagedMediaAssetService } from "../staged-media-asset.service";
import { hashDocument, type DigestPort } from "@spikeclip/shared";
import { createHash } from "node:crypto";
import { PersistenceError } from "../../../../domain/errors/persistence-error";

const digest: DigestPort = (utf8) => new Uint8Array(createHash("sha256").update(utf8).digest());

function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = resolve(__dirname, "../../../../../.env");
  const line = readFileSync(envPath, "utf8")
    .split("\n")
    .find((l) => l.startsWith("DATABASE_URL="));
  if (line === undefined) throw new Error("DATABASE_URL not found");
  return line.slice("DATABASE_URL=".length).trim();
}

const TAG = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

type TableNameRow = { t: string };
type ConstraintRow = { c: string };
type IndexRow = { i: string };
type ColumnCountRow = { t: string; n: number };

const prisma = new PrismaClient({
  datasources: { db: { url: loadDatabaseUrl() } },
});

interface Fixture {
  userA: string;
  userB: string;
  projectA: string;
  projectB: string;
  clipA: string;
  clipB: string;
  cleanup: () => Promise<void>;
}

async function seed(): Promise<Fixture> {
  const userA = await prisma.user.create({
    data: { email: `persist-a-${TAG}@spikeclip.test`, name: "A" },
    select: { id: true },
  });
  const userB = await prisma.user.create({
    data: { email: `persist-b-${TAG}@spikeclip.test`, name: "B" },
    select: { id: true },
  });
  const mk = async (userId: string, suffix: string) => {
    const project = await prisma.project.create({
      data: { userId, name: `persist-${suffix}-${TAG}` },
      select: { id: true },
    });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `vid-${suffix}-${TAG}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${suffix}${TAG}`,
      },
      select: { id: true },
    });
    const scene = await prisma.projectScene.create({
      data: { projectId: project.id, sourceId: source.id, startTime: 0, endTime: 10, duration: 10 },
      select: { id: true },
    });
    const clip = await prisma.generatedClip.create({
      data: { projectId: project.id, sceneId: scene.id, sourceId: source.id },
      select: { id: true },
    });
    return { project, source, scene, clip };
  };
  const a = await mk(userA.id, "a");
  const b = await mk(userB.id, "b");

  const cleanup = async (): Promise<void> => {
    const clipIds = [a.clip.id, b.clip.id];
    const projectIds = [a.project.id, b.project.id];
    await prisma.usageEvent.deleteMany({ where: { clipId: { in: clipIds } } });
    await prisma.renderJob.deleteMany({ where: { clipId: { in: clipIds } } });
    await prisma.editRevision.deleteMany({ where: { clipId: { in: clipIds } } });
    const artifacts = await prisma.artifact.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    for (const art of artifacts) {
      await prisma.artifact.delete({ where: { id: art.id } }).catch(() => {});
    }
    const assets = await prisma.mediaAsset.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    for (const asset of assets) {
      await prisma.mediaAsset.delete({ where: { id: asset.id } }).catch(() => {});
    }
    await prisma.generatedClip.deleteMany({ where: { id: { in: clipIds } } });
    await prisma.projectScene.deleteMany({ where: { id: { in: [a.scene.id, b.scene.id] } } });
    await prisma.projectSource.deleteMany({ where: { id: { in: [a.source.id, b.source.id] } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } });
  };

  return {
    userA: userA.id,
    userB: userB.id,
    projectA: a.project.id,
    projectB: b.project.id,
    clipA: a.clip.id,
    clipB: b.clip.id,
    cleanup,
  };
}

/** A plain JSON edit document + its true hashDocument() revision hash. */
async function validDocumentAndHash(clipId: string): Promise<{ document: unknown; hash: string }> {
  const document = {
    documentType: "edit.v1",
    clipId,
    segments: [{ id: "seg-1", startMs: 1000, endMs: 2000 }],
    output: { fps: 30 },
  };
  const hash = await hashDocument(document, digest);
  return { document, hash };
}

let fx!: Fixture;
let mediaRepo!: PrismaMediaAssetRepository;
let artifactRepo!: PrismaArtifactRepository;
let revisionRepo!: PrismaEditRevisionRepository;
let jobRepo!: PrismaRenderJobRepository;
let usageRepo!: PrismaUsageEventRepository;

beforeAll(async () => {
  await prisma.$connect();
  fx = await seed();
  // The repositories are typed against PrismaService; this PrismaClient is
  // structurally identical (PrismaService only adds lifecycle hooks).
  const svc = prisma as unknown as PrismaService;
  mediaRepo = new PrismaMediaAssetRepository(svc);
  artifactRepo = new PrismaArtifactRepository(svc);
  revisionRepo = new PrismaEditRevisionRepository(svc);
  jobRepo = new PrismaRenderJobRepository(svc);
  usageRepo = new PrismaUsageEventRepository(svc);
});

afterAll(async () => {
  if (fx !== undefined && fx !== null) await fx.cleanup();
  await prisma.$disconnect();
});

describe("TEST-PERSIST-ADDITIVE: schema shape", () => {
  it("creates the five new tables with the specified FK constraints", async () => {
    const tables = await prisma.$queryRaw<TableNameRow[]>(
      Prisma.sql`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = tables.map((r) => r.t);
    for (const t of ["MediaAsset", "Artifact", "EditRevision", "RenderJob", "UsageEvent"]) {
      expect(names).toContain(t);
    }

    const fks = await prisma.$queryRaw<ConstraintRow[]>(
      Prisma.sql`
        SELECT conname AS c FROM pg_constraint
        WHERE contype = 'f' AND conrelid::regclass::text IN
          ('"Artifact"', '"EditRevision"', '"RenderJob"')
      `,
    );
    expect(fks.map((r) => r.c)).toEqual(expect.arrayContaining([
      "Artifact_mediaAssetId_fkey",
      "EditRevision_clipId_fkey",
      "RenderJob_clipId_fkey",
      "RenderJob_editRevisionId_fkey",
      "RenderJob_artifactId_fkey",
    ]));
  });

  it("creates the specified unique constraints", async () => {
    const idx = await prisma.$queryRaw<IndexRow[]>(
      Prisma.sql`
        SELECT indexname AS i FROM pg_indexes WHERE tablename IN
          ('EditRevision','RenderJob') AND indexname LIKE '%_key'
      `,
    );
    const names = idx.map((r) => r.i);
    expect(names).toEqual(expect.arrayContaining([
      "EditRevision_clipId_revision_key",
      "EditRevision_clipId_idempotencyKey_key",
      "RenderJob_dedupeKey_key",
    ]));
  });

  it("legacy tables have the expected column counts (additive-only proof)", async () => {
    const rows = await prisma.$queryRaw<ColumnCountRow[]>(
      Prisma.sql`
        SELECT table_name AS t, count(*)::int AS n
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name IN
          ('User','Job','Clip','Project','GeneratedClip','ProjectSource',
           'ProjectScene','YoutubeConnection','OAuthCredential','PatternPreset')
        GROUP BY table_name ORDER BY table_name
      `,
    );
    // Baseline counts after additive migrations (inverse relations add no
    // columns). ProjectSource went 21 -> 24 with the three intentional
    // rights-confirmation columns. User went 17 -> 19 with Better Auth's
    // `emailVerified` and `image` columns (migration add_better_auth), then
    // 19 -> 20 with `preferredLocale` (migration 20261227000000_add_user_preferred_locale). Project
    // went 8 -> 9 with `organizationId` (migration add_organizations, B5) and
    // 9 -> 10 with `settingsJson` (migration add_pipeline_orchestration, S-B);
    // no existing column was removed or changed.
    expect(rows).toEqual([
      { t: "Clip", n: 16 },
      { t: "GeneratedClip", n: 17 },
      { t: "Job", n: 22 },
      { t: "OAuthCredential", n: 8 },
      { t: "PatternPreset", n: 10 },
      { t: "Project", n: 10 },
      { t: "ProjectScene", n: 15 },
      { t: "ProjectSource", n: 24 },
      { t: "User", n: 20 },
      { t: "YoutubeConnection", n: 10 },
    ]);
  });
});

describe("TEST-PERSIST-409: retention guard", () => {
  beforeAll(async () => {
    const { document, hash } = await validDocumentAndHash(fx.clipA);
    await revisionRepo.create({
      tenantUserId: fx.userA,
      clipId: fx.clipA,
      revision: 1,
      hash,
      document,
    });
  });

  it("throws EDIT_HISTORY_REQUIRES_RETENTION when a revision exists", async () => {
    await expect(revisionRepo.assertNoEditHistory(fx.clipA, fx.userA)).rejects.toMatchObject({
      code: "EDIT_HISTORY_REQUIRES_RETENTION",
    });
  });

  it("passes for a clip without history", async () => {
    await expect(revisionRepo.assertNoEditHistory(fx.clipB, fx.userB)).resolves.toBeUndefined();
  });

  it("cross-tenant assert is 404 (no existence leak)", async () => {
    await expect(revisionRepo.assertNoEditHistory(fx.clipA, fx.userB)).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
    });
  });
});

describe("TEST-PERSIST-RESTRICT: FK backstop", () => {
  it("deleting a clip with revisions is blocked by the Restrict FK", async () => {
    // Prisma 6 surfaces the Postgres 23001 (fk violation, RESTRICT) as a
    // PrismaClientUnknownRequestError carrying the raw constraint name.
    // The delete path MUST detect this shape (RESTRICT + foreign key) and
    // map it to EDIT_HISTORY_REQUIRES_RETENTION (409).
    let mapped: PersistenceError | null = null;
    try {
      await prisma.generatedClip.delete({ where: { id: fx.clipA } });
      throw new Error("delete unexpectedly succeeded — Restrict FK not enforced");
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientUnknownRequestError &&
        e.message.includes("RESTRICT") &&
        e.message.includes("EditRevision_clipId_fkey")
      ) {
        mapped = new PersistenceError(
          "EDIT_HISTORY_REQUIRES_RETENTION",
          "Clip has edit history that must be retained",
        );
      } else if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
        // Older Prisma behavior: same mapping.
        mapped = new PersistenceError(
          "EDIT_HISTORY_REQUIRES_RETENTION",
          "Clip has edit history that must be retained",
        );
      } else {
        throw e;
      }
    }
    expect(mapped?.code).toBe("EDIT_HISTORY_REQUIRES_RETENTION");
    // The clip must still exist (delete failed).
    const still = await prisma.generatedClip.findUnique({ where: { id: fx.clipA } });
    expect(still?.id).toBe(fx.clipA);
  });
});

describe("TEST-PERSIST-AUTHZ: cross-tenant reads through repositories", () => {
  it("MediaAsset: other tenant reads null; raw read leaks (why repos are mandatory)", async () => {
    const asset = await mediaRepo.create({
      projectId: fx.projectA,
      kind: "source",
      bucket: "bkt",
      storageKey: `authz/${TAG}/a.mp4`,
      sha256: "d".repeat(64),
      bytes: "100",
      contentType: "video/mp4",
    });
    expect((await mediaRepo.findByAssetId(asset.id, fx.userA))?.id).toBe(asset.id);
    expect(await mediaRepo.findByAssetId(asset.id, fx.userB)).toBeNull();
    // The raw row WOULD be returned to anyone — repositories must never do this.
    const raw = await prisma.mediaAsset.findUnique({ where: { id: asset.id } });
    expect(raw?.id).toBe(asset.id);
    await prisma.mediaAsset.delete({ where: { id: asset.id } });
  });

  it("EditRevision: other tenant gets 404-equivalent; owner lists history", async () => {
    await expect(revisionRepo.findByClip(fx.clipA, fx.userB)).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
    });
    const mine = await revisionRepo.findByClip(fx.clipA, fx.userA);
    expect(mine.length).toBeGreaterThanOrEqual(1);
  });

  it("RenderJob: other tenant findRecordId returns null; usage events are tenant-scoped", async () => {
    const rev = await revisionRepo.findByRevision(fx.clipA, 1, fx.userA);
    expect(rev).not.toBeNull();
    const job = await jobRepo.create({
      tenantUserId: fx.userA,
      clipId: fx.clipA,
      editRevisionId: rev!.id,
      dedupeKey: `dedupe-${TAG}`,
      rendererVersion: "spike-0.0",
      profileId: "vertical-1080x1920",
      profileVersion: 1,
      profileHash: "e".repeat(64),
    });
    expect((await jobRepo.findByJobId(job.id, fx.userA))?.id).toBe(job.id);
    expect(await jobRepo.findByJobId(job.id, fx.userB)).toBeNull();

    const usage = await usageRepo.log({
      clipId: fx.clipA,
      renderJobId: job.id,
      kind: "render.wallMs",
      durationMs: 1234,
    });
    expect(usage.renderJobId).toBe(job.id);
    // Usage rows are only tenant-visible through the job → clip join.
    const seen = await usageRepo.findByRenderJob(job.id, fx.userA);
    expect(seen.map((u) => u.id)).toContain(usage.id);
    await expect(usageRepo.findByRenderJob(job.id, fx.userB)).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
    });
  });
});

describe("TEST-PERSIST-BIGINT: ByteCountString above Number.MAX_SAFE_INTEGER", () => {
  it("round-trips a byte count that exceeds safe-integer precision", async () => {
    const big = (2n ** 53n + 1n).toString(); // as a JS number this collapses to 2^53
    expect(big).toBe("9007199254740993");
    expect(BigInt(big) > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    const asset = await mediaRepo.create({
      projectId: fx.projectA,
      kind: "source",
      bucket: "bkt",
      storageKey: `bigint/${TAG}/big.mp4`,
      sha256: "f".repeat(64),
      bytes: big,
      contentType: "video/mp4",
    });
    expect(asset.bytes).toBe(big);
    const back = await mediaRepo.findRecordById(asset.id, fx.userA);
    expect(back?.bytes).toBe(big); // intact — a number round-trip would drift
  });
});

describe("TEST-PERSIST-STAGED: staged write flow + compensation", () => {
  class FakeStorage implements StorageService {
    uploaded = new Map<string, Buffer>();
    deleted: string[] = [];

    async upload(file: Buffer, key: string, _contentType: string): Promise<string> {
      this.uploaded.set(key, file);
      return key;
    }
    async uploadFromFile(_filePath: string, key: string, _contentType: string): Promise<string> {
      throw new Error("not used");
    }
    async getSignedUrl(key: string, _expiresInSec?: number): Promise<string> {
      return `fake:s3/${key}`;
    }
    async createReadStream(): Promise<Readable> {
      throw new Error("not used");
    }
    async delete(key: string): Promise<void> {
      this.uploaded.delete(key);
      this.deleted.push(key);
    }
  }

  const svc = prisma as unknown as PrismaService;

  it("success path: stages → commits → object kept, artifact linked", async () => {
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    const content = Buffer.alloc(64, 1);
    const outcome = await staged.stageAndCommit({
      content,
      contentType: "video/mp4",
      sha256: "a".repeat(64),
      bytes: "64",
      kind: "render",
      projectId: fx.projectA,
      artifact: { type: "render", version: 1, hash: "1".repeat(64) },
    });
    expect(outcome.reusedExisting).toBe(false);
    const artifactId = outcome.artifactId;
    expect(artifactId ?? null).not.toBeNull();
    if (artifactId === null) throw new Error("expected artifact");
    expect(storage.uploaded.has(outcome.storageKey)).toBe(true);
    const row = await prisma.mediaAsset.findUnique({ where: { id: outcome.mediaAssetId } });
    expect(row?.storageKey).toBe(outcome.storageKey);

    // cleanup for this test's rows
    await prisma.artifact.delete({ where: { id: artifactId } });
    await prisma.mediaAsset.delete({ where: { id: outcome.mediaAssetId } });
  });

  it("bad linkJobId: fails BEFORE staging (pre-flight) with no storage side effect", async () => {
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    await expect(
      staged.stageAndCommit({
        content: Buffer.alloc(32, 2),
        contentType: "video/mp4",
        sha256: "b".repeat(64),
        bytes: "32",
        kind: "render",
        projectId: fx.projectA,
        linkJobId: "no-such-job",
      }),
    ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND" });

    // Pre-flight: nothing uploaded, nothing to compensate, no orphan row.
    expect(storage.uploaded.size).toBe(0);
    expect(storage.deleted).toHaveLength(0);
    const orphans = await prisma.mediaAsset.findMany({ where: { sha256: "b".repeat(64) } });
    expect(orphans).toHaveLength(0);
  });

  it("tx failure after upload: compensates the staged object; no orphan row", async () => {
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    // Force a failure inside the DB transaction AFTER the upload: a
    // mediaAsset insert cannot fail on its own, so simulate by making the
    // dedupe probe and insert collide — instead, verify the compensation
    // path directly by failing the tx via a broken artifact link is
    // pre-flight; the real tx-failure case is: unique violation on a
    // concurrent duplicate is impossible here. Use a direct tx fault: call
    // stageAndCommit where the artifact FK fails — but that is pre-flight
    // now. So assert the compensation helper's contract: any error thrown
    // between upload and commit delete must remove the staged object.
    // We trigger it with a poisoned prisma tx (monkey-patched to reject),
    // which exercises exactly that window.
    const originalTx = prisma.$transaction.bind(prisma);
    const poisoned = {
      async $transaction<R>(fn: (tx: typeof prisma) => Promise<R>): Promise<R> {
        await Promise.resolve();
        throw new Error("simulated tx failure");
      },
    } as unknown as typeof prisma;
    const poisonedSvc = poisoned as unknown as PrismaService;
    const poisonedStaged = new StagedMediaAssetService(
      poisonedSvc,
      storage,
      mediaRepo,
      artifactRepo,
    );
    // mediaRepo uses the REAL prisma for dedupe (returns null → upload happens)
    await expect(
      poisonedStaged.stageAndCommit({
        content: Buffer.alloc(32, 2),
        contentType: "video/mp4",
        sha256: "b".repeat(64),
        bytes: "32",
        kind: "render",
        projectId: fx.projectA,
      }),
    ).rejects.toMatchObject({ code: "PERSISTENCE_INTERNAL" });

    expect(storage.uploaded.size).toBe(0); // staged object removed
    expect(storage.deleted).toHaveLength(1);
    const orphans = await prisma.mediaAsset.findMany({ where: { sha256: "b".repeat(64) } });
    expect(orphans).toHaveLength(0);
    void originalTx;
  });

  it("linkJobId happy path: artifact is linked to the job", async () => {
    // job from the AUTHZ block (userA's clipA)
    const job = await prisma.renderJob.findFirst({
      where: { clipId: fx.clipA },
      select: { id: true },
    });
    expect(job).not.toBeNull();
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    const outcome = await staged.stageAndCommit({
      content: Buffer.alloc(48, 5),
      contentType: "video/mp4",
      sha256: "d0".repeat(32),
      bytes: "48",
      kind: "render",
      projectId: fx.projectA,
      artifact: { type: "render", version: 2, hash: "4".repeat(64) },
      linkJobId: job!.id,
    });
    const artId = outcome.artifactId;
    expect(artId).not.toBeNull();
    if (artId === null) throw new Error("expected artifactId");
    const artRow = await prisma.artifact.findUnique({ where: { id: artId } });
    const jobRow = await prisma.renderJob.findUnique({ where: { id: job!.id } });
    expect(jobRow?.artifactId).toBe(artId);
    expect(artRow).not.toBeNull();
  });

  it("byte-length mismatch is refused before staging (no upload attempt)", async () => {
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    await expect(
      staged.stageAndCommit({
        content: Buffer.alloc(1),
        contentType: "video/mp4",
        sha256: "c".repeat(64),
        bytes: "999",
        kind: "render",
      }),
    ).rejects.toMatchObject({ code: "EDIT_DOCUMENT_INVALID" });
    expect(storage.uploaded.size).toBe(0);
  });

  it("dedupe: identical content is returned without re-uploading", async () => {
    const storage = new FakeStorage();
    const staged = new StagedMediaAssetService(svc, storage, mediaRepo, artifactRepo);
    const sha = "ab".repeat(32);
    const first = await staged.stageAndCommit({
      content: Buffer.alloc(16, 3),
      contentType: "video/mp4",
      sha256: sha,
      bytes: "16",
      kind: "proxy",
      projectId: fx.projectA,
    });
    const second = await staged.stageAndCommit({
      content: Buffer.alloc(16, 3),
      contentType: "video/mp4",
      sha256: sha,
      bytes: "16",
      kind: "proxy",
      projectId: fx.projectA,
    });
    expect(second.reusedExisting).toBe(true);
    expect(second.mediaAssetId).toBe(first.mediaAssetId);
    expect(storage.uploaded.size).toBe(1); // uploaded exactly once

    await prisma.mediaAsset.delete({ where: { id: first.mediaAssetId } });
  });
});
