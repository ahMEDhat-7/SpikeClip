/**
 * B5 organizations e2e (FR-002).
 *
 * Real Nest app + real Postgres. Sessions are created through the real
 * Better Auth sign-up endpoint (session.helper). Workers do not run.
 *
 * What these tests prove:
 * - cross-tenant isolation: an outsider gets 404 (never 403) on every
 *   organization route, so IDs cannot be probed;
 * - the role matrix from SECURITY-AUTH.md §6 is enforced server-side
 *   (editor cannot invite/rename, only owner changes roles/deletes);
 * - invitation tokens exist exactly once (create response) and are never
 *   returned by any read;
 * - accept / reject / revoke / expiry / single-use semantics;
 * - last-owner protection;
 * - deleting an organization transfers its projects instead of destroying
 *   them, and org projects are visible to org members but not to outsiders.
 */
import { createHash } from "node:crypto";
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession, destroySession, type TestSession } from "./session.helper";
import { LOG_EMAIL_OUTBOX } from "../src/infrastructure/email/log-email.provider";

const TAG = `org${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const ORIGIN = process.env.FRONTEND_URL || "http://localhost:3000";

function api(app: INestApplication) {
  return request(app.getHttpServer());
}

interface Member {
  readonly email: string;
  cookie: string;
}

describe("Organizations (e2e, FR-002)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerSession: TestSession;
  let memberSession: TestSession;
  let outsiderSession: TestSession;
  let orgId: string;
  let inviteToken: string;
  let inviteId: string;

  const owner: Member = { email: `owner-${TAG}@example.test`, cookie: "" };
  const member: Member = { email: `member-${TAG}@example.test`, cookie: "" };
  const outsider: Member = { email: `outsider-${TAG}@example.test`, cookie: "" };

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

    ownerSession = await createSession(app, prisma, { email: owner.email, name: "Org Owner" });
    memberSession = await createSession(app, prisma, { email: member.email, name: "Org Member" });
    outsiderSession = await createSession(app, prisma, { email: outsider.email, name: "Outsider" });
    owner.cookie = ownerSession.cookie;
    member.cookie = memberSession.cookie;
    outsider.cookie = outsiderSession.cookie;
  }, 60_000);

  afterAll(async () => {
    // The org is deleted inside the suite; this is belt-and-braces cleanup.
    if (orgId) {
      await prisma.organizationInvitation.deleteMany({ where: { organizationId: orgId } });
      await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } });
      await prisma.project.deleteMany({ where: { organizationId: orgId } });
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    await app?.close();
    for (const session of [ownerSession, memberSession, outsiderSession]) {
      if (session) await destroySession(prisma, session);
    }
  });

  describe("creation and listing", () => {
    it("creates an organization with the creator as owner (201)", async () => {
      const res = await api(app)
        .post("/api/organizations")
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ name: `Acme ${TAG}` });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: `Acme ${TAG}`, myRole: "owner", memberCount: 1 });
      orgId = res.body.id;
      expect(typeof orgId).toBe("string");
    });

    it("rejects an empty name with 400", async () => {
      const res = await api(app)
        .post("/api/organizations")
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ name: "" });
      expect(res.status).toBe(400);
    });

    it("lists my organizations and none for a non-member", async () => {
      const mine = await api(app).get("/api/organizations").set("Cookie", owner.cookie);
      expect(mine.status).toBe(200);
      expect(mine.body.some((o: { id: string }) => o.id === orgId)).toBe(true);
      expect(mine.body.find((o: { id: string }) => o.id === orgId)).toMatchObject({
        myRole: "owner",
      });

      const theirs = await api(app).get("/api/organizations").set("Cookie", outsider.cookie);
      expect(theirs.status).toBe(200);
      expect(theirs.body.some((o: { id: string }) => o.id === orgId)).toBe(false);
    });
  });

  describe("cross-tenant isolation (404, never 403)", () => {
    it("an outsider cannot read, mutate or probe the organization", async () => {
      const outsiderCalls = [
        api(app).get(`/api/organizations/${orgId}`).set("Cookie", outsider.cookie),
        api(app)
          .patch(`/api/organizations/${orgId}`)
          .set("Cookie", outsider.cookie)
          .set("Origin", ORIGIN)
          .send({ name: "Hijacked" }),
        api(app).delete(`/api/organizations/${orgId}`).set("Cookie", outsider.cookie).set("Origin", ORIGIN),
        api(app)
          .post(`/api/organizations/${orgId}/members/invitations`)
          .set("Cookie", outsider.cookie)
          .set("Origin", ORIGIN)
          .send({ email: "x@example.test" }),
        api(app)
          .patch(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
          .set("Cookie", outsider.cookie)
          .set("Origin", ORIGIN)
          .send({ role: "viewer" }),
        api(app)
          .delete(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
          .set("Cookie", outsider.cookie)
          .set("Origin", ORIGIN),
      ];
      for (const call of outsiderCalls) {
        const res = await call;
        expect(res.status).toBe(404);
      }
    });

    it("an unknown organization ID is also 404", async () => {
      const res = await api(app)
        .get("/api/organizations/org_does_not_exist")
        .set("Cookie", owner.cookie);
      expect(res.status).toBe(404);
    });

    it("unauthenticated requests are rejected", async () => {
      const res = await api(app).get("/api/organizations");
      expect(res.status).toBe(401);
    });
  });

  describe("invitations", () => {
    it("issues the invite link once and never exposes the token on reads", async () => {
      const res = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: member.email, role: "editor" });

      expect(res.status).toBe(201);
      expect(res.body.inviteUrl).toContain(`/invite/`);
      expect(res.body.invitation).toBeDefined();
      expect(res.body.invitation.token).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/"token"/);
      inviteId = res.body.invitation.id;

      const tokenMatch = /\/invite\/([A-Za-z0-9_-]+)/.exec(res.body.inviteUrl);
      expect(tokenMatch).not.toBeNull();
      inviteToken = tokenMatch![1];
      expect(inviteToken.length).toBeGreaterThanOrEqual(16);

      // C2 (FR-002): the invitee is emailed the exact same link the inviter
      // receives — delivery is part of the invitation contract now.
      const delivered = LOG_EMAIL_OUTBOX.find(
        (m) => m.to === member.email && m.text.includes(res.body.inviteUrl),
      );
      expect(delivered).toBeDefined();
      expect(delivered!.subject).toContain("invited");
    });

    it("lists pending invitations for inviter-capable roles without tokens", async () => {
      const asOwner = await api(app)
        .get(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie);
      expect(asOwner.status).toBe(200);
      expect(asOwner.body).toHaveLength(1);
      expect(asOwner.body[0].id).toBe(inviteId);
      expect(JSON.stringify(asOwner.body)).not.toContain(inviteToken);
    });

    it("refuses invitations from someone who is not yet a member (404)", async () => {
      const invite = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN)
        .send({ email: "someone-else@example.test" });
      // The member is not a member yet (has not accepted) → 404 here.
      expect(invite.status).toBe(404);
    });

    it("rejects duplicate pending invitations with 409", async () => {
      const res = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: member.email, role: "editor" });
      expect(res.status).toBe(409);
    });

    it("lets a signed-in invitee resolve and accept the link", async () => {
      const resolved = await api(app)
        .get(`/api/invitations/${inviteToken}`)
        .set("Cookie", member.cookie);
      expect(resolved.status).toBe(200);
      expect(resolved.body).toMatchObject({
        status: "pending",
        organizationName: `Acme ${TAG}`,
        email: member.email,
        role: "editor",
        isMember: false,
      });
      expect(resolved.body.token).toBeUndefined();

      const accepted = await api(app)
        .post(`/api/invitations/${inviteToken}/accept`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ role: "editor" });
      expect(accepted.body.organization.id).toBe(orgId);
    });

    it("makes the accepted invitation single-use (409 on replay)", async () => {
      const res = await api(app)
        .post(`/api/invitations/${inviteToken}/accept`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN);
      expect(res.status).toBe(409);
    });

    it("shows the member list to members, but never invitations to editors", async () => {
      const asOwner = await api(app)
        .get(`/api/organizations/${orgId}`)
        .set("Cookie", owner.cookie);
      expect(asOwner.status).toBe(200);
      expect(asOwner.body.members).toHaveLength(2);
      expect(asOwner.body.invitations).toBeDefined();

      const asEditor = await api(app)
        .get(`/api/organizations/${orgId}`)
        .set("Cookie", member.cookie);
      expect(asEditor.status).toBe(200);
      expect(asEditor.body.myRole).toBe("editor");
      expect(asEditor.body.members).toHaveLength(2);
      expect(asEditor.body.invitations).toBeUndefined();
      expect(JSON.stringify(asEditor.body)).not.toContain(inviteToken);
    });

    it("refuses editor invitations (403) and allows revoke by the owner", async () => {
      const create = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: `revocable-${TAG}@example.test` });
      expect(create.status).toBe(201);
      const id = create.body.invitation.id;

      const editorInvite = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN)
        .send({ email: `nope-${TAG}@example.test` });
      expect(editorInvite.status).toBe(403);

      const editorList = await api(app)
        .get(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", member.cookie);
      expect(editorList.status).toBe(403);

      const revoked = await api(app)
        .delete(`/api/organizations/${orgId}/members/invitations/${id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN);
      expect(revoked.status).toBe(200);
      expect(revoked.body.status).toBe("revoked");

      const replay = await api(app)
        .delete(`/api/organizations/${orgId}/members/invitations/${id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN);
      expect(replay.status).toBe(409);
    });

    it("rejects an invitation and blocks later acceptance (409)", async () => {
      const create = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: `decline-${TAG}@example.test` });
      expect(create.status).toBe(201);
      const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(create.body.inviteUrl)![1];

      const rejected = await api(app)
        .post(`/api/invitations/${token}/reject`)
        .set("Cookie", outsider.cookie)
        .set("Origin", ORIGIN);
      expect(rejected.status).toBe(200);
      expect(rejected.body.status).toBe("rejected");

      const accept = await api(app)
        .post(`/api/invitations/${token}/accept`)
        .set("Cookie", outsider.cookie)
        .set("Origin", ORIGIN);
      expect(accept.status).toBe(409);
      // Rejecting does not create membership.
      const detail = await api(app)
        .get(`/api/organizations/${orgId}`)
        .set("Cookie", outsider.cookie);
      expect(detail.status).toBe(404);
    });

    it("returns 410 for an expired invitation and 404 for garbage tokens", async () => {
      const create = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: `stale-${TAG}@example.test` });
      const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(create.body.inviteUrl)![1];
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const storedInvitation = await prisma.organizationInvitation.findUniqueOrThrow({
        where: { token: tokenHash },
      });
      expect(storedInvitation.token).toBe(tokenHash);
      expect(storedInvitation.token).not.toBe(token);
      await prisma.organizationInvitation.update({
        where: { token: tokenHash },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const expired = await api(app)
        .post(`/api/invitations/${token}/accept`)
        .set("Cookie", outsider.cookie)
        .set("Origin", ORIGIN);
      expect(expired.status).toBe(410);

      const garbage = await api(app)
        .get("/api/invitations/not-a-real-token")
        .set("Cookie", outsider.cookie);
      expect(garbage.status).toBe(404);
    });
  });

  describe("role matrix enforcement", () => {
    it("renames for the owner, 403 for an editor, 404 for an outsider", async () => {
      const byOwner = await api(app)
        .patch(`/api/organizations/${orgId}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ name: `Renamed ${TAG}` });
      expect(byOwner.status).toBe(200);
      expect(byOwner.body.name).toBe(`Renamed ${TAG}`);

      const byEditor = await api(app)
        .patch(`/api/organizations/${orgId}`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN)
        .send({ name: "Editor rename" });
      expect(byEditor.status).toBe(403);

      const byOutsider = await api(app)
        .patch(`/api/organizations/${orgId}`)
        .set("Cookie", outsider.cookie)
        .set("Origin", ORIGIN)
        .send({ name: "Outsider rename" });
      expect(byOutsider.status).toBe(404);
    });

    it("changes roles owner-only, with last-owner protection", async () => {
      const byEditor = await api(app)
        .patch(`/api/organizations/${orgId}/members/${ownerSession.user.id}`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "viewer" });
      expect(byEditor.status).toBe(403);

      const demoteSelf = await api(app)
        .patch(`/api/organizations/${orgId}/members/${ownerSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "viewer" });
      expect(demoteSelf.status).toBe(409); // single owner

      const promote = await api(app)
        .patch(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "admin" });
      expect(promote.status).toBe(200);
      expect(promote.body.role).toBe("admin");

      const demoteBack = await api(app)
        .patch(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "editor" });
      expect(demoteBack.status).toBe(200);
      expect(demoteBack.body.role).toBe("editor");
    });

    it("admin cannot remove an owner; the last owner cannot leave", async () => {
      // Promote member to admin to test the admin boundary.
      await api(app)
        .patch(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "admin" });

      const removeOwner = await api(app)
        .delete(`/api/organizations/${orgId}/members/${ownerSession.user.id}`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN);
      expect(removeOwner.status).toBe(403);

      const lastOwnerLeaves = await api(app)
        .delete(`/api/organizations/${orgId}/members/${ownerSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN);
      expect(lastOwnerLeaves.status).toBe(409);

      // Admin can leave (self-removal), then rejoin by invite for later tests.
      const adminLeaves = await api(app)
        .delete(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN);
      expect(adminLeaves.status).toBe(200);

      const reinvite = await api(app)
        .post(`/api/organizations/${orgId}/members/invitations`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ email: member.email, role: "editor" });
      expect(reinvite.status).toBe(201);
      const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(reinvite.body.inviteUrl)![1];
      const rejoined = await api(app)
        .post(`/api/invitations/${token}/accept`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN);
      expect(rejoined.status).toBe(200);
      expect(rejoined.body.role).toBe("editor");
    });
  });

  describe("organization projects (visibility + retention)", () => {
    let orgProjectId: string;

    it("creates a project inside the organization", async () => {
      const res = await api(app)
        .post("/api/projects")
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ name: `Org Project ${TAG}`, organizationId: orgId });
      expect(res.status).toBe(201);
      expect(res.body.organizationId).toBe(orgId);
      orgProjectId = res.body.id;
    });

    it("is visible to org members and hidden from outsiders", async () => {
      const ownerList = await api(app).get("/api/projects").set("Cookie", owner.cookie);
      expect(ownerList.body.some((p: { id: string }) => p.id === orgProjectId)).toBe(true);

      const memberList = await api(app).get("/api/projects").set("Cookie", member.cookie);
      expect(memberList.status).toBe(200);
      expect(memberList.body.some((p: { id: string }) => p.id === orgProjectId)).toBe(true);

      const outsiderList = await api(app).get("/api/projects").set("Cookie", outsider.cookie);
      expect(outsiderList.body.some((p: { id: string }) => p.id === orgProjectId)).toBe(false);

      const outsiderGet = await api(app)
        .get(`/api/projects/${orgProjectId}`)
        .set("Cookie", outsider.cookie);
      expect(outsiderGet.status).toBe(404);
    });

    it("an org member without edit rights cannot mutate the project", async () => {
      // member is `editor` (edit rights) — demote to viewer first.
      await api(app)
        .patch(`/api/organizations/${orgId}/members/${memberSession.user.id}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN)
        .send({ role: "viewer" });

      const rename = await api(app)
        .put(`/api/projects/${orgProjectId}`)
        .set("Cookie", member.cookie)
        .set("Origin", ORIGIN)
        .send({ name: "Viewer rename" });
      expect(rename.status).toBe(403);

      // Reading is still allowed for viewers.
      const read = await api(app)
        .get(`/api/projects/${orgProjectId}`)
        .set("Cookie", member.cookie);
      expect(read.status).toBe(200);
    });

    it("deleting the organization transfers its projects to the owner", async () => {
      const res = await api(app)
        .delete(`/api/organizations/${orgId}`)
        .set("Cookie", owner.cookie)
        .set("Origin", ORIGIN);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ deleted: true, transferredProjects: 1 });

      const project = await prisma.project.findUniqueOrThrow({ where: { id: orgProjectId } });
      expect(project.organizationId).toBeNull();
      expect(project.userId).toBe(ownerSession.user.id);

      // The organization and its memberships are gone.
      expect(await prisma.organization.findUnique({ where: { id: orgId } })).toBeNull();
      expect(
        await prisma.organizationMember.count({ where: { organizationId: orgId } }),
      ).toBe(0);

      // Members lose access to the transferred project (it is personal now).
      const memberGet = await api(app)
        .get(`/api/projects/${orgProjectId}`)
        .set("Cookie", member.cookie);
      expect(memberGet.status).toBe(404);

      // Cleanup: the owner removes their personal project.
      await prisma.project.delete({ where: { id: orgProjectId } });
      orgId = ""; // afterAll skips org cleanup — already deleted
    });
  });
});
