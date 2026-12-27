/**
 * S-B pipeline run API e2e (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * Real Nest app + real Postgres + real Redis (the run enqueues stage jobs on
 * the `pipeline` queue; no worker consumes them in tests, so runs stay
 * deterministic in `pending`).
 *
 * Pins the security contract: 401 without a session, 404 for cross-tenant
 * project/run ids (no existence leak), 403 for a source without a rights
 * assertion, plus idempotent create, cancel and validation behavior.
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { AUTO_STAGES } from "@spikeclip/shared";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession, destroySession, type TestSession } from "./session.helper";

const TAG = `pipe${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

interface Tenant {
  readonly userId: string;
  readonly projectId: string;
  readonly sourceId: string;
  readonly cookie: string;
  readonly session: TestSession;
}

describe("Pipeline run API (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Tenant;
  let foreign: Tenant;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);

    owner = await seedTenant("owner");
    foreign = await seedTenant("foreign");
    // Owner source carries a recorded rights assertion (FR-004 precondition).
    await prisma.projectSource.update({
      where: { id: owner.sourceId },
      data: {
        rightsConfirmed: true,
        rightsConfirmedBy: owner.userId,
        rightsConfirmedAt: new Date(),
        // Pipeline runs now require an uploaded original, not URL metadata.
        // This integration fixture represents an object already committed to storage.
        mediaStatus: "available",
        storageKey: `uploads/e2e/${owner.sourceId}/original.mp4`,
      },
    });
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      const ids = [owner?.projectId, foreign?.projectId].filter(
        (id): id is string => typeof id === "string",
      );
      const users = [owner?.userId, foreign?.userId].filter(
        (id): id is string => typeof id === "string",
      );
      await prisma.pipelineRun.deleteMany({ where: { projectId: { in: ids } } });
      await prisma.projectSource.deleteMany({ where: { projectId: { in: ids } } });
      await prisma.project.deleteMany({ where: { id: { in: ids } } });
      await Promise.all(
        [owner?.session, foreign?.session]
          .filter((s): s is TestSession => s !== undefined)
          .map((s) => destroySession(prisma, s)),
      );
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await app?.close();
  });

  async function seedTenant(tag: string): Promise<Tenant> {
    const email = `${TAG}-${tag}@example.test`;
    const session = await createSession(app, prisma, { email, name: `${TAG}-${tag}` });
    const project = await prisma.project.create({
      data: { userId: session.user.id, name: `${TAG}-${tag}` },
    });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `${TAG}-${tag}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${TAG}-${tag}`,
      },
    });
    return {
      userId: session.user.id,
      projectId: project.id,
      sourceId: source.id,
      cookie: session.cookie,
      session,
    };
  }

  function postRun(tenant: Tenant, body: Record<string, unknown>, url = `/api/projects/${tenant.projectId}/pipeline-runs`) {
    return request(app.getHttpServer()).post(url).set("Cookie", tenant.cookie).send(body);
  }

  it("rejects unauthenticated access with 401", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/pipeline-runs`)
      .send({ sourceId: owner.sourceId })
      .expect(401);
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/pipeline-runs`)
      .expect(401);
  });

  it("starts a run that seeds every auto stage in order", async () => {
    const res = await postRun(owner, { sourceId: owner.sourceId }).expect(201);

    expect(res.body).toMatchObject({
      projectId: owner.projectId,
      sourceId: owner.sourceId,
      status: "pending",
      currentStage: AUTO_STAGES[0],
      errorMessage: null,
    });
    expect(res.body.settings).toMatchObject({
      mode: "assisted",
      language: "auto",
      clipCount: 5,
      durationProfile: "30-60",
    });
    expect(res.body.stages).toHaveLength(AUTO_STAGES.length);
    expect(res.body.stages.map((s: { stage: string }) => s.stage)).toEqual([...AUTO_STAGES]);
    expect(res.body.stages[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("is idempotent for a repeated idempotencyKey (PRD §12)", async () => {
    const key = `${TAG}-idem-1`;
    const first = await postRun(owner, { sourceId: owner.sourceId, idempotencyKey: key }).expect(201);
    const second = await postRun(owner, { sourceId: owner.sourceId, idempotencyKey: key }).expect(201);

    expect(second.body.id).toBe(first.body.id);
    const count = await prisma.pipelineRun.count({
      where: { projectId: owner.projectId, idempotencyKey: key },
    });
    expect(count).toBe(1);
  });

  it("rejects invalid settings with 400 and never persists a run", async () => {
    const before = await prisma.pipelineRun.count({ where: { projectId: owner.projectId } });
    await postRun(owner, { sourceId: owner.sourceId, settings: { clipCount: 99 } }).expect(400);
    const after = await prisma.pipelineRun.count({ where: { projectId: owner.projectId } });
    expect(after).toBe(before);
  });

  it("rejects unknown body fields with 400 (whitelist)", async () => {
    await postRun(owner, { sourceId: owner.sourceId, sneaky: true }).expect(400);
  });

  it("refuses to run a source without a rights assertion (403, FR-004)", async () => {
    await postRun(foreign, { sourceId: foreign.sourceId }).expect(403);
  });

  it("404s cross-tenant: another tenant cannot start or read runs", async () => {
    // Foreign tenant probing the OWNER's project: indistinguishable from
    // missing — no existence leak (AC-16).
    await postRun(foreign, { sourceId: owner.sourceId }, `/api/projects/${owner.projectId}/pipeline-runs`).expect(404);
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/pipeline-runs`)
      .set("Cookie", foreign.cookie)
      .expect(404);

    // A run id from another tenant, addressed through the attacker's OWN
    // project, must not resolve (project/run mismatch → 404).
    const ownerRun = await prisma.pipelineRun.findFirstOrThrow({
      where: { projectId: owner.projectId },
      orderBy: { createdAt: "desc" },
    });
    await request(app.getHttpServer())
      .get(`/api/projects/${foreign.projectId}/pipeline-runs/${ownerRun.id}`)
      .set("Cookie", foreign.cookie)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/projects/${foreign.projectId}/pipeline-runs/${ownerRun.id}/cancel`)
      .set("Cookie", foreign.cookie)
      .expect(404);
  });

  it("lists runs newest-first and serves run detail", async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/pipeline-runs`)
      .set("Cookie", owner.cookie)
      .expect(200);
    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body.length).toBeGreaterThan(0);

    const runId = list.body[0].id;
    const detail = await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/pipeline-runs/${runId}`)
      .set("Cookie", owner.cookie)
      .expect(200);
    expect(detail.body.id).toBe(runId);
    expect(detail.body.stages).toHaveLength(AUTO_STAGES.length);
  });

  it("cancels a pending run; a second cancel is a terminal no-op", async () => {
    const started = await postRun(owner, { sourceId: owner.sourceId }).expect(201);
    const runId = started.body.id;

    const cancelled = await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/pipeline-runs/${runId}/cancel`)
      .set("Cookie", owner.cookie)
      .expect(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(cancelled.body.stages.every((s: { status: string }) => s.status === "cancelled")).toBe(true);

    const again = await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/pipeline-runs/${runId}/cancel`)
      .set("Cookie", owner.cookie)
      .expect(200);
    expect(again.body.status).toBe("cancelled");

    // The stage jobs enqueued at start must not resurrect the run.
    const row = await prisma.pipelineRun.findUniqueOrThrow({ where: { id: runId } });
    expect(row.status).toBe("cancelled");
  });

  it("404s an unknown run id for the rightful tenant", async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${owner.projectId}/pipeline-runs/00000000-0000-0000-0000-000000000000`)
      .set("Cookie", owner.cookie)
      .expect(404);
  });
});
