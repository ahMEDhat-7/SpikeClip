/**
 * Stage 04 content understanding e2e (ContentMap, FR-007).
 *
 * Real Nest app + real Postgres + real Redis queue producer. Verifies that:
 * - transcription is enqueued (202) and never executed in the request,
 * - rights confirmation gates transcription,
 * - the ContentMap read endpoint returns the latest version to its owner,
 * - cross-tenant and unauthenticated access never leak a source's transcript.
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { Queue } from "bullmq";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession, destroySession, type TestSession } from "./session.helper";

const TAG = `cmap${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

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
  readonly cookie: string;
  readonly session: TestSession;
}

/** Extra project/source under an existing tenant (for mismatch checks). */
interface ExtraResource {
  readonly projectId: string;
  readonly sourceId: string;
}

describe("ContentMap transcription (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Tenant;
  let foreign: Tenant;
  let pending: Tenant;
  /** Second project of `owner` — for project/source mismatch checks. */
  let ownerExtra: ExtraResource;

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

    owner = await seedTenant("owner", { rightsConfirmed: true });
    foreign = await seedTenant("foreign", { rightsConfirmed: true });
    pending = await seedTenant("pending", { rightsConfirmed: false });
    // Second project of the same user — for project/source mismatch checks.
    ownerExtra = await seedExtraResource(owner.userId, "owner-extra");
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      const sourceIds = [owner?.sourceId, foreign?.sourceId, pending?.sourceId, ownerExtra?.sourceId].filter(
        (id): id is string => typeof id === "string",
      );
      const projectIds = [owner?.projectId, foreign?.projectId, pending?.projectId, ownerExtra?.projectId].filter(
        (id): id is string => typeof id === "string",
      );
      await prisma.contentMap.deleteMany({ where: { projectSourceId: { in: sourceIds } } });
      await prisma.projectSource.deleteMany({ where: { id: { in: sourceIds } } });
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
      for (const tenant of [owner, foreign, pending]) {
        if (tenant?.session) await destroySession(prisma, tenant.session);
      }
    }
    // Best-effort queue cleanup: no worker runs under e2e, so only our jobs sit there.
    try {
      const queue = new Queue("content-understanding", { connection: connectionOptions });
      await queue.clean(0, 100, "wait");
      await queue.clean(0, 100, "delayed");
      await queue.clean(0, 100, "failed");
      await queue.close();
    } catch {
      // Redis cleanup is cosmetic; never fail teardown on it.
    }
    await app?.close();
  });

  async function seedTenant(tag: string, options: { rightsConfirmed: boolean }): Promise<Tenant> {
    const email = `${TAG}-${tag}@example.test`;
    const session = await createSession(app, prisma, { email, name: `${TAG}-${tag}` });
    const userId = session.user.id;
    const project = await prisma.project.create({ data: { userId, name: `${TAG}-${tag}` } });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `${TAG}-${tag}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${TAG}-${tag}`,
        rightsConfirmed: options.rightsConfirmed,
        rightsConfirmedAt: options.rightsConfirmed ? new Date() : null,
        rightsConfirmedBy: options.rightsConfirmed ? userId : null,
      },
    });
    return {
      userId,
      projectId: project.id,
      sourceId: source.id,
      cookie: session.cookie,
      session,
    };
  }

  /** Extra project + confirmed source owned by `userId` (no new session). */
  async function seedExtraResource(userId: string, tag: string): Promise<ExtraResource> {
    const project = await prisma.project.create({ data: { userId, name: `${TAG}-${tag}` } });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `${TAG}-${tag}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${TAG}-${tag}`,
        rightsConfirmed: true,
        rightsConfirmedAt: new Date(),
        rightsConfirmedBy: userId,
      },
    });
    return { projectId: project.id, sourceId: source.id };
  }

  it("enqueues transcription with 202 and does not create a ContentMap inline", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
      .set("Cookie", owner.cookie)
      .expect(202);

    expect(res.body).toEqual({ jobId: expect.any(String), status: "queued" });

    const count = await prisma.contentMap.count({ where: { projectSourceId: owner.sourceId } });
    expect(count).toBe(0);
  });

  it("rejects transcription before rights confirmation with 400", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${pending.projectId}/sources/${pending.sourceId}/transcribe`)
      .set("Cookie", pending.cookie)
      .expect(400);

    const count = await prisma.contentMap.count({ where: { projectSourceId: pending.sourceId } });
    expect(count).toBe(0);
  });

  it("rejects cross-tenant transcription requests with 404", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
      .set("Cookie", foreign.cookie)
      .expect(404);
  });

  it("rejects transcription when the source belongs to a different project with 404", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${ownerExtra.sourceId}/transcribe`)
      .set("Cookie", owner.cookie)
      .expect(404);
  });

  it("rejects unauthenticated transcription with 401", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
      .expect(401);
  });

  it("404s the content-map read while none exists", async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/content-map`)
      .set("Cookie", owner.cookie)
      .expect(404);
  });

  it("returns the persisted ContentMap with transcript and provenance to its owner", async () => {
    // Simulate the worker's write (the queue has no consumer under e2e).
    await prisma.contentMap.create({
      data: {
        projectId: owner.projectId,
        projectSourceId: owner.sourceId,
        version: 1,
        provider: "openai-compatible",
        model: "whisper-1",
        language: "ar",
        segments: [
          { start: 0, end: 1.2, text: "أهلا وسهلا", direction: "rtl" },
          { start: 1.2, end: 3, text: "welcome back", language: "en", direction: "ltr" },
        ],
        provenanceJson: { provider: "openai-compatible", model: "whisper-1", segmentCount: 2 },
      },
    });

    const res = await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/content-map`)
      .set("Cookie", owner.cookie)
      .expect(200);

    expect(res.body).toMatchObject({
      projectId: owner.projectId,
      projectSourceId: owner.sourceId,
      version: 1,
      provider: "openai-compatible",
      model: "whisper-1",
      language: "ar",
    });
    expect(res.body.segments).toHaveLength(2);
    expect(res.body.segments[0]).toMatchObject({ text: "أهلا وسهلا", direction: "rtl" });
    expect(res.body.provenanceJson).toMatchObject({ segmentCount: 2 });
  });

  it("hides the ContentMap from cross-tenant reads with 404", async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/content-map`)
      .set("Cookie", foreign.cookie)
      .expect(404);
  });

  it("rejects unauthenticated content-map reads with 401", async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/content-map`)
      .expect(401);
  });
});
