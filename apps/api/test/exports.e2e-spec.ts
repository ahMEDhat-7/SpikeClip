/**
 * B4 export packages e2e (FR-016/FR-017).
 *
 * Real Nest app + real Postgres + real Redis queue producer. Workers do not
 * run under e2e, so packaging stays asynchronous: these tests verify the HTTP
 * contract (eligibility, authorization, signing, streaming) and that the job
 * is enqueued rather than built inside the request.
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { Queue } from "bullmq";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession, destroySession, type TestSession } from "./session.helper";

const TAG = `exp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const SHA = "b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8";
const CLIPS_DIR = process.env.CLIPS_DIR || "/tmp/spikeclips-clips";

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

interface Tenant {
  readonly userId: string;
  readonly projectId: string;
  readonly sourceId: string;
  readonly clipId: string;
  readonly cookie: string;
  readonly session: TestSession;
}

describe("Export packages (e2e, FR-017)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Tenant;
  let foreign: Tenant;
  let exportQueue: Queue;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);
    exportQueue = new Queue("export-package", { connection: connectionOptions });

    owner = await seedTenant("owner");
    foreign = await seedTenant("foreign");
    await seedValidatedRender(owner);
  }, 60_000);

  afterAll(async () => {
    try {
      await exportQueue?.close();
      const projectIds = [owner?.projectId, foreign?.projectId].filter((id): id is string => typeof id === "string");
      await prisma?.retentionRecord.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.exportPackage.deleteMany({ where: { projectId: { in: projectIds } } });
      const clipIds = [owner?.clipId, foreign?.clipId].filter((id): id is string => typeof id === "string");
      await prisma?.renderJob.deleteMany({ where: { clipId: { in: clipIds } } });
      await prisma?.editRevision.deleteMany({ where: { clipId: { in: clipIds } } });
      await prisma?.artifact.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.mediaAsset.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.generatedClip.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.projectScene.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.projectSource.deleteMany({ where: { projectId: { in: projectIds } } });
      await prisma?.project.deleteMany({ where: { id: { in: projectIds } } });
      for (const session of [owner?.session, foreign?.session]) {
        if (session) await destroySession(prisma, session).catch(() => undefined);
      }
      await rm(join(CLIPS_DIR, "exports"), { recursive: true, force: true }).catch(() => undefined);
    } finally {
      await app?.close();
    }
  }, 60_000);

  async function seedTenant(tag: string): Promise<Tenant> {
    const session = await createSession(app, prisma, {
      email: `${TAG}-${tag}@example.test`,
      name: `${TAG}-${tag}`,
    });
    createdUserIds.push(session.user.id);
    const project = await prisma.project.create({ data: { userId: session.user.id, name: `${TAG}-${tag}` } });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `${TAG}-${tag}`,
        youtubeUrl: "https://youtu.be/example",
      },
    });
    const scene = await prisma.projectScene.create({
      data: { projectId: project.id, sourceId: source.id, startTime: 0, endTime: 60, duration: 60 },
    });
    const clip = await prisma.generatedClip.create({
      data: { projectId: project.id, sceneId: scene.id, sourceId: source.id, duration: 32 },
    });
    return {
      userId: session.user.id,
      projectId: project.id,
      sourceId: source.id,
      clipId: clip.id,
      cookie: session.cookie,
      session,
    };
  }

  /** One completed render with a passing QA report and a stored artifact. */
  async function seedValidatedRender(tenant: Tenant): Promise<void> {
    const asset = await prisma.mediaAsset.create({
      data: {
        projectId: tenant.projectId,
        kind: "render",
        bucket: "test",
        storageKey: `${TAG}/render.mp4`,
        sha256: SHA,
        bytes: BigInt(8),
        contentType: "video/mp4",
      },
    });
    await writeFile(join(CLIPS_DIR, `${TAG}/render.mp4`), Buffer.from("TESTDATA")).catch(() => undefined);
    const artifact = await prisma.artifact.create({
      data: { projectId: tenant.projectId, type: "render", version: 1, hash: SHA, mediaAssetId: asset.id },
    });
    const revision = await prisma.editRevision.create({
      data: { clipId: tenant.clipId, revision: 1, hash: SHA, document: {} },
    });
    await prisma.renderJob.create({
      data: {
        clipId: tenant.clipId,
        editRevisionId: revision.id,
        artifactId: artifact.id,
        dedupeKey: `${TAG}:${tenant.userId}:pass`,
        rendererVersion: "test",
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        profileHash: SHA,
        status: "completed",
        progress: 100,
        qaOutcome: "pass",
        qaReport: {
          version: 1,
          outcome: "pass",
          checks: [{ checkId: "FILE_READABLE", status: "pass" }],
        },
        completedAt: new Date(),
      },
    });
    // A render that must never be packaged: still queued, no QA, no artifact.
    await prisma.renderJob.create({
      data: {
        clipId: tenant.clipId,
        editRevisionId: revision.id,
        dedupeKey: `${TAG}:${tenant.userId}:queued`,
        rendererVersion: "test",
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        profileHash: SHA,
        status: "queued",
      },
    });
  }

  const base = (t: Tenant) => `/api/projects/${t.projectId}/exports`;

  describe("authorization", () => {
    it("401s an unauthenticated create", async () => {
      await request(app.getHttpServer()).post(base(owner)).expect(401);
    });

    it("401s an unauthenticated list", async () => {
      await request(app.getHttpServer()).get(base(owner)).expect(401);
    });

    it("404s a cross-tenant create (no probing)", async () => {
      await request(app.getHttpServer())
        .post(base(owner))
        .set("Cookie", foreign.cookie)
        .expect(404);
    });

    it("404s cross-tenant list, detail and download", async () => {
      const created = await request(app.getHttpServer())
        .post(base(owner))
        .set("Cookie", owner.cookie)
        .expect(201);
      const exportId = created.body.id as string;

      await request(app.getHttpServer())
        .get(base(owner))
        .set("Cookie", foreign.cookie)
        .expect(404);
      await request(app.getHttpServer())
        .get(`${base(owner)}/${exportId}`)
        .set("Cookie", foreign.cookie)
        .expect(404);
      await request(app.getHttpServer())
        .post(`${base(owner)}/${exportId}/download`)
        .set("Cookie", foreign.cookie)
        .expect(404);

      await prisma.exportPackage.deleteMany({ where: { id: exportId } });
    });
  });

  describe("creation", () => {
    it("400s when the project has no QA-validated render", async () => {
      const res = await request(app.getHttpServer())
        .post(base(foreign))
        .set("Cookie", foreign.cookie)
        .expect(400);
      expect(res.body.message).toMatch(/validated renders/i);
      expect(await prisma.exportPackage.count({ where: { projectId: foreign.projectId } })).toBe(0);
    });

    it("creates a package, enqueues it and never builds inline (201)", async () => {
      const before = await exportQueue.getWaitingCount();
      const res = await request(app.getHttpServer())
        .post(base(owner))
        .set("Cookie", owner.cookie)
        .expect(201);

      expect(res.body).toMatchObject({
        status: "queued",
        clipCount: 1,
        includedCount: 0,
        excludedCount: 0,
        storageKey: null,
        manifestJson: null,
      });
      expect(res.body.id).toEqual(expect.any(String));

      const row = await prisma.exportPackage.findUnique({ where: { id: res.body.id } });
      expect(row?.status).toBe("queued");

      // The queue received the job (async), the request did not do the work.
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(await exportQueue.getWaitingCount()).toBe(before + 1);
    });

    it("returns the in-flight package instead of stacking duplicates", async () => {
      const first = await request(app.getHttpServer())
        .post(base(owner))
        .set("Cookie", owner.cookie)
        .expect(201);
      const second = await request(app.getHttpServer())
        .post(base(owner))
        .set("Cookie", owner.cookie)
        .expect(201);

      expect(second.body.id).toBe(first.body.id);
      expect(
        await prisma.exportPackage.count({ where: { projectId: owner.projectId } }),
      ).toBe(1);
    });
  });

  describe("read & download", () => {
    let exportId = "";

    beforeAll(async () => {
      const row = await prisma.exportPackage.findFirst({
        where: { projectId: owner.projectId },
        orderBy: { createdAt: "desc" },
      });
      exportId = row?.id ?? "";
      expect(exportId).not.toBe("");
    });

    it("lists the project's packages to its owner", async () => {
      const res = await request(app.getHttpServer())
        .get(base(owner))
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({ id: exportId, status: "queued" });
      // Signed URLs are never present in list responses.
      expect(JSON.stringify(res.body)).not.toContain("sig=");
    });

    it("returns the detail row (manifest is null until the worker runs)", async () => {
      const res = await request(app.getHttpServer())
        .get(`${base(owner)}/${exportId}`)
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(res.body).toMatchObject({ id: exportId, manifestJson: null, bytes: null });
    });

    it("404s an unknown export id", async () => {
      await request(app.getHttpServer())
        .get(`${base(owner)}/00000000-0000-4000-8000-000000000000`)
        .set("Cookie", owner.cookie)
        .expect(404);
    });

    it("refuses to sign a package that is not ready", async () => {
      const res = await request(app.getHttpServer())
        .post(`${base(owner)}/${exportId}/download`)
        .set("Cookie", owner.cookie)
        .expect(400);
      expect(res.body.message).toMatch(/not ready/i);
    });

    it("rejects a file request with a missing or forged signature before any lookup", async () => {
      const soon = Math.floor(Date.now() / 1000) + 120;
      await request(app.getHttpServer())
        .get(`${base(owner)}/${exportId}/file?expires=${soon}&sig=deadbeef`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`${base(owner)}/${exportId}/file`)
        .expect(403);
      // A signature over a non-integer expiry is malformed, not merely stale.
      await request(app.getHttpServer())
        .get(`${base(owner)}/${exportId}/file?expires=abc&sig=deadbeef`)
        .expect(403);
    });
  });

  describe("signed file streaming", () => {
    let exportId = "";
    let signedPath = "";
    const zipBytes = Buffer.from("PK\u0003\u0004-fake-zip-payload");

    beforeAll(async () => {
      const row = await prisma.exportPackage.findFirst({
        where: { projectId: owner.projectId },
        orderBy: { createdAt: "desc" },
      });
      exportId = row?.id ?? "";
      const storageKey = `exports/${owner.projectId}/${exportId}.zip`;
      await mkdir(join(CLIPS_DIR, `exports/${owner.projectId}`), { recursive: true });
      await writeFile(join(CLIPS_DIR, storageKey), zipBytes);
      await prisma.exportPackage.update({
        where: { id: exportId },
        data: { status: "ready", storageKey, bytes: zipBytes.length, includedCount: 1 },
      });

      const res = await request(app.getHttpServer())
        .post(`${base(owner)}/${exportId}/download`)
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(res.body.url).toContain("sig=");
      expect(res.body.url).not.toContain("undefined");
      const url = new URL(res.body.url);
      signedPath = `${url.pathname}${url.search}`;
    });

    it("streams the archive bytes to whoever holds the valid signature", async () => {
      const res = await request(app.getHttpServer())
        .get(signedPath)
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers["content-type"]).toContain("application/zip");
      expect(res.headers["content-disposition"]).toContain("attachment");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(Buffer.from(res.body)).toEqual(zipBytes);
    });

    it("rejects an expired signature", async () => {
      const past = Math.floor(Date.now() / 1000) - 60;
      const res = await request(app.getHttpServer())
        .post(`${base(owner)}/${exportId}/download`)
        .set("Cookie", owner.cookie)
        .expect(200);
      const good = new URL(res.body.url);
      const tampered = `${good.pathname}?expires=${past}&sig=${good.searchParams.get("sig")}`;
      const rejected = await request(app.getHttpServer()).get(tampered).expect(400);
      expect(rejected.body.message).toMatch(/expired/i);
    });

    it("404s a valid signature presented under a different project path", async () => {
      const res = await request(app.getHttpServer())
        .post(`${base(owner)}/${exportId}/download`)
        .set("Cookie", owner.cookie)
        .expect(200);
      const url = new URL(res.body.url);
      const wrongProject = url.pathname.replace(owner.projectId, foreign.projectId) + url.search;
      await request(app.getHttpServer()).get(wrongProject).expect(404);
    });
  });

  // Must stay the LAST describe: it deletes the owner's project fixture.
  describe("project deletion with full child tree (C3b retention)", () => {
    it("deletes a fully-processed project and snapshots its object keys", async () => {
      // Capture what the retention snapshot must contain BEFORE deletion.
      const assets = await prisma.mediaAsset.findMany({
        where: { projectId: owner.projectId },
        select: { kind: true, storageKey: true },
      });
      expect(assets.length).toBeGreaterThan(0);
      const packageKeys = (
        await prisma.exportPackage.findMany({
          where: { projectId: owner.projectId },
          select: { storageKey: true },
        })
      )
        .map((p) => p.storageKey)
        .filter((key): key is string => key !== null);

      // This project carries EditRevision + RenderJob rows, whose FKs to
      // GeneratedClip are onDelete: Restrict — before C3b this DELETE failed
      // with a FK violation for exactly this shape of project.
      const renderJobs = await prisma.renderJob.count({
        where: { clip: { projectId: owner.projectId } },
      });
      const revisions = await prisma.editRevision.count({
        where: { clip: { projectId: owner.projectId } },
      });
      expect(renderJobs).toBeGreaterThan(0);
      expect(revisions).toBeGreaterThan(0);

      await request(app.getHttpServer())
        .delete(`/api/projects/${owner.projectId}`)
        .set("Cookie", owner.cookie)
        .expect(200);

      // Project + every child row are gone in one transaction.
      expect(await prisma.project.findUnique({ where: { id: owner.projectId } })).toBeNull();
      expect(
        await prisma.renderJob.count({ where: { clip: { projectId: owner.projectId } } }),
      ).toBe(0);
      expect(
        await prisma.editRevision.count({ where: { clip: { projectId: owner.projectId } } }),
      ).toBe(0);
      expect(await prisma.generatedClip.count({ where: { projectId: owner.projectId } })).toBe(0);
      expect(await prisma.exportPackage.count({ where: { projectId: owner.projectId } })).toBe(0);
      expect(await prisma.mediaAsset.count({ where: { projectId: owner.projectId } })).toBe(0);
      expect(await prisma.projectSource.count({ where: { projectId: owner.projectId } })).toBe(0);

      // The retention snapshot buckets every stored object key: render
      // assets AND any built export-package ZIPs land in the render bucket,
      // the source bucket stays empty (this fixture stores no source media).
      // Purge itself runs on the daily sweep, not here.
      const snapshot = await prisma.retentionRecord.findUnique({
        where: { projectId: owner.projectId },
      });
      expect(snapshot).not.toBeNull();
      expect(snapshot?.sourceKeys).toEqual([]);
      expect([...(snapshot?.renderKeys ?? [])].sort()).toEqual(
        [
          ...assets.filter((a) => a.kind === "render").map((a) => a.storageKey),
          ...packageKeys,
        ].sort(),
      );
      expect(snapshot?.purgedAt).toBeNull();

      // The audit trail survives the project (no FK by design).
      const audit = await prisma.auditEvent.findFirst({
        where: { action: "project.deleted", targetId: owner.projectId },
      });
      expect(audit).not.toBeNull();
      await prisma.auditEvent.deleteMany({ where: { targetId: owner.projectId } });
    });
  });
});
