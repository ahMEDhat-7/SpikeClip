/**
 * B6 e2e — usage visibility (FR-019) and the organization audit trail
 * (SECURITY-AUTH.md §12).
 *
 * Real Nest app + real Postgres; sessions via Better Auth sign-up
 * (session.helper). Workers do not run.
 *
 * What these tests prove:
 * - usage is tenant-scoped: a non-member gets 404, never someone else's
 *   numbers, and an unauthenticated caller gets 401;
 * - usage counts derive from persisted rows (seeded transcript segments
 *   produce the exact minutes and cost estimate);
 * - the audit feed is owner/admin only (editor gets 403, outsider 404);
 * - an invitation's token never appears in any audit read — the audit row
 *   carries the email and role, not the credential;
 * - audit rows outlive their subject (project deleted → row survives);
 * - garbage `limit` values degrade to a clamped 200, not a 500.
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

const TAG = `b6${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function api(app: INestApplication) {
  return request(app.getHttpServer());
}

interface Member {
  readonly email: string;
  cookie: string;
}

describe("Usage + Audit (e2e, FR-019 / SECURITY-AUTH §12)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let aliceSession: TestSession;
  let bobSession: TestSession;
  let carolSession: TestSession;

  const alice: Member = { email: `alice-${TAG}@example.test`, cookie: "" };
  const bob: Member = { email: `bob-${TAG}@example.test`, cookie: "" };
  const carol: Member = { email: `carol-${TAG}@example.test`, cookie: "" };

  let projectId: string;
  let orgId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);

    aliceSession = await createSession(app, prisma, { email: alice.email, name: "Alice" });
    bobSession = await createSession(app, prisma, { email: bob.email, name: "Bob" });
    carolSession = await createSession(app, prisma, { email: carol.email, name: "Carol" });
    alice.cookie = aliceSession.cookie;
    bob.cookie = bobSession.cookie;
    carol.cookie = carolSession.cookie;

    // Alice's personal project (empty at first — usage must report zeros).
    const created = await api(app)
      .post("/api/projects")
      .set("Cookie", alice.cookie)
      .send({ name: `B6 Usage ${TAG}` });
    expect(created.status).toBe(201);
    projectId = created.body.id;

    // Alice creates an organization and invites Bob as an editor.
    const org = await api(app)
      .post("/api/organizations")
      .set("Cookie", alice.cookie)
      .send({ name: `B6 Org ${TAG}` });
    expect(org.status).toBe(201);
    orgId = org.body.id;

    const invite = await api(app)
      .post(`/api/organizations/${orgId}/members/invitations`)
      .set("Cookie", alice.cookie)
      .send({ email: bob.email, role: "editor" });
    expect(invite.status).toBe(201);
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(invite.body.inviteUrl)![1];
    const accepted = await api(app)
      .post(`/api/invitations/${token}/accept`)
      .set("Cookie", bob.cookie);
    expect(accepted.status).toBe(200);
  }, 60_000);

  afterAll(async () => {
    if (projectId) {
      await prisma.auditEvent.deleteMany({ where: { projectId } });
      await prisma.contentMap.deleteMany({ where: { projectId } });
      await prisma.projectSource.deleteMany({ where: { projectId } });
      await prisma.project.deleteMany({ where: { id: projectId } });
    }
    if (orgId) {
      await prisma.auditEvent.deleteMany({ where: { organizationId: orgId } });
      await prisma.organizationInvitation.deleteMany({ where: { organizationId: orgId } });
      await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } });
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    await app?.close();
    for (const session of [aliceSession, bobSession, carolSession]) {
      if (session) await destroySession(prisma, session);
    }
  });

  describe("GET /projects/:projectId/usage (FR-019)", () => {
    it("rejects unauthenticated callers with 401", async () => {
      const res = await api(app).get(`/api/projects/${projectId}/usage`);
      expect(res.status).toBe(401);
    });

    it("returns 404 to a non-member so project ids cannot be probed", async () => {
      const res = await api(app)
        .get(`/api/projects/${projectId}/usage`)
        .set("Cookie", carol.cookie);
      expect(res.status).toBe(404);
    });

    it("reports a zeroed, versioned report for an empty project", async () => {
      const res = await api(app)
        .get(`/api/projects/${projectId}/usage`)
        .set("Cookie", alice.cookie);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        projectId,
        transcription: { count: 0, minutes: 0, byProvider: [] },
        renders: { count: 0, succeeded: 0, failed: 0, processingMs: 0, outputMinutes: 0 },
        storage: { totalBytes: "0", byKind: [] },
        exports: { count: 0, completed: 0, bytes: 0 },
      });
      expect(typeof res.body.estimatedCost.version).toBe("string");
      expect(res.body.estimatedCost.totalMicros).toBe(0);
    });

    it("derives minutes and cost from persisted transcript rows", async () => {
      const source = await prisma.projectSource.create({
        data: {
          projectId,
          youtubeVideoId: `b6-${TAG}`,
          youtubeUrl: `https://www.youtube.com/watch?v=b6-${TAG}`,
        },
      });
      await prisma.contentMap.create({
        data: {
          projectId,
          projectSourceId: source.id,
          provider: "e2e-asr",
          model: "e2e-model",
          segments: [
            { start: 0, end: 60, text: "first minute" },
            { start: 60, end: 120, text: "second minute" },
          ],
        },
      });

      const res = await api(app)
        .get(`/api/projects/${projectId}/usage`)
        .set("Cookie", alice.cookie);
      expect(res.status).toBe(200);
      expect(res.body.transcription).toMatchObject({ count: 1, minutes: 2 });
      expect(res.body.transcription.byProvider[0]).toMatchObject({
        provider: "e2e-asr",
        model: "e2e-model",
        count: 1,
        minutes: 2,
      });
      // default table: 60 000 micros/min × 2 min
      expect(res.body.estimatedCost.transcriptionMicros).toBe(120_000);
      expect(res.body.estimatedCost.totalMicros).toBe(120_000);
    });

    it("gives organization members read access to organization project usage", async () => {
      const orgProject = await api(app)
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .send({ name: `B6 Org Project ${TAG}`, organizationId: orgId });
      expect(orgProject.status).toBe(201);

      const asEditor = await api(app)
        .get(`/api/projects/${orgProject.body.id}/usage`)
        .set("Cookie", bob.cookie);
      expect(asEditor.status).toBe(200);

      const asOutsider = await api(app)
        .get(`/api/projects/${orgProject.body.id}/usage`)
        .set("Cookie", carol.cookie);
      expect(asOutsider.status).toBe(404);

      await prisma.auditEvent.deleteMany({ where: { projectId: orgProject.body.id } });
      await prisma.project.deleteMany({ where: { id: orgProject.body.id } });
    });
  });

  describe("GET /organizations/:organizationId/audit (SECURITY-AUTH §12)", () => {
    it("returns 404 for non-members", async () => {
      const res = await api(app)
        .get(`/api/organizations/${orgId}/audit`)
        .set("Cookie", carol.cookie);
      expect(res.status).toBe(404);
    });

    it("returns 403 for a member without manageOrganization (editor)", async () => {
      const res = await api(app)
        .get(`/api/organizations/${orgId}/audit`)
        .set("Cookie", bob.cookie);
      expect(res.status).toBe(403);
    });

    it("returns the owner's activity feed, newest first", async () => {
      const res = await api(app)
        .get(`/api/organizations/${orgId}/audit`)
        .set("Cookie", alice.cookie);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      const actions = res.body.map((e: { action: string }) => e.action);
      expect(actions).toContain("organization.created");
      expect(actions).toContain("organization.invitation_created");
      expect(actions).toContain("organization.invitation_accepted");
      // newest first
      const timestamps = res.body.map((e: { createdAt: string }) => Date.parse(e.createdAt));
      expect([...timestamps].sort((a, b) => b - a)).toEqual(timestamps);
    });

    it("never exposes the invitation token through the audit feed", async () => {
      const invites = await api(app)
        .get(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", alice.cookie);
      // The pending list itself carries no tokens (B5) — the accepted invite's
      // token existed only in the create response; re-create one to compare.
      const fresh = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", alice.cookie)
        .send({ email: `probe-${TAG}@example.test`, role: "viewer" });
      expect(fresh.status).toBe(201);
      const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(fresh.body.inviteUrl)![1];

      const res = await api(app)
        .get(`/api/organizations/${orgId}/audit`)
        .set("Cookie", alice.cookie);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(token);
      const created = res.body.find(
        (e: { action: string; targetId: string }) =>
          e.action === "organization.invitation_created" &&
          e.targetId === fresh.body.invitation.id,
      );
      expect(created).toBeDefined();
      expect(created.metadata).toMatchObject({ email: `probe-${TAG}@example.test`, role: "viewer" });
      expect(created.metadata.token).toBeUndefined();

      // revoke it so no pending invitation lingers after the suite
      const revoke = await api(app)
        .delete(`/api/organizations/${orgId}/members/invitations/${fresh.body.invitation.id}`)
        .set("Cookie", alice.cookie);
      expect(revoke.status).toBe(200);
      expect(invites.status).toBe(200);
    });

    it("clamps garbage limits to a successful default-sized read", async () => {
      for (const limit of ["not-a-number", "99999", "-5"]) {
        const res = await api(app)
          .get(`/api/organizations/${orgId}/audit?limit=${limit}`)
          .set("Cookie", alice.cookie);
        expect(res.status).toBe(200);
        expect(res.body.length).toBeLessThanOrEqual(100);
      }
    });

    it("records project deletion and the audit row outlives the project", async () => {
      const doomed = await api(app)
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .send({ name: `B6 Doomed ${TAG}` });
      expect(doomed.status).toBe(201);

      const del = await api(app)
        .delete(`/api/projects/${doomed.body.id}`)
        .set("Cookie", alice.cookie);
      expect(del.status).toBe(200);

      const row = await prisma.auditEvent.findFirst({
        where: { action: "project.deleted", targetId: doomed.body.id },
      });
      expect(row).not.toBeNull();
      expect(row!.actorUserId).toBeTruthy();
      expect(row!.metadata).toMatchObject({ name: `B6 Doomed ${TAG}` });

      // The project is gone but the trail is not (no FK by design).
      const project = await prisma.project.findUnique({ where: { id: doomed.body.id } });
      expect(project).toBeNull();

      await prisma.auditEvent.deleteMany({ where: { targetId: doomed.body.id } });
      // C3b: deletion snapshots a RetentionRecord; drop the fixture row too.
      await prisma.retentionRecord.deleteMany({ where: { projectId: doomed.body.id } });
    });
  });
});
