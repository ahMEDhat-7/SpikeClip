/**
 * Rights-confirmation e2e (FR-004).
 *
 * Real Nest app + real Postgres. Verifies that a source rights assertion is
 * persisted with actor/timestamp and that cross-tenant confirmation is
 * rejected server-side (404, never a leak of the other tenant's source).
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { createHmac } from "node:crypto";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";

const TAG = `rights${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function mintJwt(sub: string, email: string): string {
  const secret = process.env.JWT_SECRET;
  if (secret === undefined || secret === "") throw new Error("JWT_SECRET is required for e2e");
  const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString("base64url");
  const header = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const payload = b64({ sub, email, iat: now, exp: now + 3600 });
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

interface Tenant {
  readonly userId: string;
  readonly projectId: string;
  readonly sourceId: string;
  readonly cookie: string;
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
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await app?.close();
  });

  async function seedTenant(tag: string): Promise<Tenant> {
    const email = `${TAG}-${tag}@example.test`;
    const user = await prisma.user.create({
      data: { email, name: `${TAG}-${tag}`, oauthProvider: "google", oauthProviderId: `${TAG}-${tag}` },
    });
    const project = await prisma.project.create({ data: { userId: user.id, name: `${TAG}-${tag}` } });
    const source = await prisma.projectSource.create({
      data: {
        projectId: project.id,
        youtubeVideoId: `${TAG}-${tag}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${TAG}-${tag}`,
      },
    });
    return {
      userId: user.id,
      projectId: project.id,
      sourceId: source.id,
      cookie: `access_token=${mintJwt(user.id, email)}`,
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
