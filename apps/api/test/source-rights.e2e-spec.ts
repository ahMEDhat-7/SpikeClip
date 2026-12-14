/**
 * Rights-confirmation e2e (FR-004).
 *
 * Real Nest app + real Postgres. Verifies that a source rights assertion is
 * persisted with actor/timestamp and that cross-tenant confirmation is
 * rejected server-side (404, never a leak of the other tenant's source).
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession, destroySession, type TestSession } from "./session.helper";

const TAG = `rights${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

interface Tenant {
  readonly userId: string;
  readonly projectId: string;
  readonly sourceId: string;
  readonly cookie: string;
  readonly session: TestSession;
}

describe("Source rights confirmation (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Tenant;
  let foreign: Tenant;
  let pending: Tenant;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    // Same auth mount as main.ts: sessions for seeded tenants are issued by the
    // real Better Auth handler (see test/session.helper.ts).
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);

    owner = await seedTenant("owner");
    foreign = await seedTenant("foreign");
    pending = await seedTenant("pending");
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      const ids = [owner?.projectId, foreign?.projectId, pending?.projectId].filter(
        (id): id is string => typeof id === "string",
      );
      const users = [owner?.userId, foreign?.userId, pending?.userId].filter(
        (id): id is string => typeof id === "string",
      );
      await prisma.projectSource.deleteMany({ where: { projectId: { in: ids } } });
      await prisma.project.deleteMany({ where: { id: { in: ids } } });
      await Promise.all(
        [owner?.session, foreign?.session, pending?.session]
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
    const project = await prisma.project.create({ data: { userId: session.user.id, name: `${TAG}-${tag}` } });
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

  it("persists a rights assertion with actor and timestamp", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/confirm-rights`)
      .set("Cookie", owner.cookie)
      .send({ confirmed: true })
      .expect(200);

    const source = await prisma.projectSource.findUniqueOrThrow({ where: { id: owner.sourceId } });
    expect(source.rightsConfirmed).toBe(true);
    expect(source.rightsConfirmedBy).toBe(owner.userId);
    expect(source.rightsConfirmedAt).toBeInstanceOf(Date);
  });

  it("rejects confirmed=false with 400 and does not assert rights", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${foreign.projectId}/sources/${foreign.sourceId}/confirm-rights`)
      .set("Cookie", foreign.cookie)
      .send({ confirmed: false })
      .expect(400);

    const source = await prisma.projectSource.findUniqueOrThrow({ where: { id: foreign.sourceId } });
    expect(source.rightsConfirmed).toBe(false);
    expect(source.rightsConfirmedAt).toBeNull();
  });

  it("rejects a non-boolean confirmation body with 400", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${foreign.projectId}/sources/${foreign.sourceId}/confirm-rights`)
      .set("Cookie", foreign.cookie)
      .send({ confirmed: "true" })
      .expect(400);

    const source = await prisma.projectSource.findUniqueOrThrow({ where: { id: foreign.sourceId } });
    expect(source.rightsConfirmed).toBe(false);
    expect(source.rightsConfirmedAt).toBeNull();
  });

  it("refuses media acquisition before rights confirmation", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${pending.projectId}/clips/editor-source`)
      .set("Cookie", pending.cookie)
      .send({ sourceId: pending.sourceId, startTime: 0, endTime: 5 })
      .expect(403);
  });

  it("rejects cross-tenant confirmation with 404", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/confirm-rights`)
      .set("Cookie", foreign.cookie)
      .send({ confirmed: true })
      .expect(404);

    const source = await prisma.projectSource.findUniqueOrThrow({ where: { id: owner.sourceId } });
    expect(source.rightsConfirmedBy).toBe(owner.userId);
  });

  it("rejects an unauthenticated confirmation with 401", async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${owner.projectId}/sources/${owner.sourceId}/confirm-rights`)
      .send({ confirmed: true })
      .expect(401);
  });
});
