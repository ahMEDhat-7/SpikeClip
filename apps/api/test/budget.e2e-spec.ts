/**
 * C3c budget enforcement e2e (PRD §16 fail-closed monthly cost cap).
 *
 * Real Nest app + real Postgres + real Redis queue producer. This spec is
 * the only e2e that mounts `GlobalExceptionFilter` exactly as `main.ts`
 * does, so it is the proof that a legacy-route budget denial travels the
 * real HTTP stack as a 402 envelope. Verifies that:
 * - with `MAX_MONTHLY_COST_USD` reached, POST .../transcribe answers 402
 *   with a user-safe message and enqueues NOTHING,
 * - lifting the cap immediately restores 202 (the gate is per-request —
 *   no cached state, no restart),
 * - authorization still wins first: cross-tenant stays 404 even when the
 *   cap is reached (the budget gate never leaks existence).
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
import { GlobalExceptionFilter } from "../src/presentation/filters/exception.filter";
import { createSession, destroySession, type TestSession } from "./session.helper";

const TAG = `budget${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const ENV_KEY = "MAX_MONTHLY_COST_USD";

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

describe("Monthly budget enforcement (e2e, C3c)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Tenant;
  let foreign: Tenant;
  let queue: Queue;
  const originalCap = process.env[ENV_KEY];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    // Mirror main.ts: the legacy routes have no controller-level filter, so
    // the global one is what turns BudgetExceededError into the 402 envelope.
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);
    queue = new Queue("content-understanding", { connection: connectionOptions });

    owner = await seedTenant("owner");
    foreign = await seedTenant("foreign");
  });

  afterAll(async () => {
    if (originalCap === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = originalCap;
    try {
      const jobs = [
        ...(await queue.getWaiting()),
        ...(await queue.getDelayed()),
        ...(await queue.getFailed()),
        ...(await queue.getActive()),
      ];
      for (const job of jobs) {
        const data = job.data as { sourceId?: unknown };
        if (data.sourceId === owner?.sourceId) await job.remove().catch(() => undefined);
      }
      await queue.close();
    } catch {
      // Redis cleanup is cosmetic; never fail teardown on it.
    }
    if (prisma !== undefined) {
      const sourceIds = [owner?.sourceId, foreign?.sourceId].filter((id): id is string => typeof id === "string");
      const projectIds = [owner?.projectId, foreign?.projectId].filter((id): id is string => typeof id === "string");
      await prisma.projectSource.deleteMany({ where: { id: { in: sourceIds } } });
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
      for (const tenant of [owner, foreign]) {
        if (tenant?.session) await destroySession(prisma, tenant.session);
      }
    }
    await app?.close();
  });

  async function seedTenant(tag: string): Promise<Tenant> {
    const email = `${TAG}-${tag}@example.test`;
    const session = await createSession(app, prisma, { email, name: `${TAG}-${tag}` });
    const userId = session.user.id;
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
    return { userId, projectId: project.id, sourceId: source.id, cookie: session.cookie, session };
  }

  it("denies with 402 and enqueues nothing at the cap, then recovers the moment it is lifted", async () => {
    process.env[ENV_KEY] = "0"; // zero cap: month-to-date spend (0) >= cap → deny
    try {
      const denied = await request(app.getHttpServer())
        .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
        .set("Cookie", owner.cookie)
        .expect(402);

      expect(denied.body).toMatchObject({ statusCode: 402 });
      expect(denied.body.message).toContain("budget");
      // The cap is an operator setting — never echoed back to a client.
      expect(denied.body.message).not.toContain(ENV_KEY);
      expect(denied.body.path).toBe(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`);

      // Nothing was enqueued for this source while denied.
      const waiting = await queue.getWaiting();
      const ours = waiting.filter((job) => (job.data as { sourceId?: unknown }).sourceId === owner.sourceId);
      expect(ours).toHaveLength(0);
    } finally {
      if (originalCap === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = originalCap;
    }

    // Cap lifted (unset) → the identical request enqueues immediately.
    const allowed = await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
      .set("Cookie", owner.cookie)
      .expect(202);
    expect(allowed.body).toEqual({ jobId: expect.any(String), status: "queued" });
  });

  it("answers cross-tenant requests with 404 before the budget gate runs", async () => {
    process.env[ENV_KEY] = "0";
    try {
      await request(app.getHttpServer())
        .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
        .set("Cookie", foreign.cookie)
        .expect(404);
    } finally {
      if (originalCap === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = originalCap;
    }
  });

  it("answers unauthenticated requests with 401 even at the cap", async () => {
    process.env[ENV_KEY] = "0";
    try {
      await request(app.getHttpServer())
        .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/transcribe`)
        .expect(401);
    } finally {
      if (originalCap === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = originalCap;
    }
  });
});
