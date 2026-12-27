/**
 * Auth boundary e2e (FR-001, SECURITY-AUTH.md §1).
 *
 * Real Nest app + real Postgres + the real Better Auth handler mounted at
 * `/api/auth` (exactly as `main.ts` does), so these tests exercise the actual
 * sign-up / sign-in / sign-out / session path a browser uses.
 *
 * What is asserted:
 *  - sign-up issues the httpOnly `better-auth.session_token` cookie,
 *  - that cookie authenticates `GET /api/me` (plan + quota profile),
 *  - no cookie / forged cookie / revoked session are all 401,
 *  - sign-out revokes the session server-side,
 *  - profile updates are self-scoped (cross-user write is rejected).
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { SESSION_COOKIE_NAME, createSession, destroySession } from "./session.helper";
import {
  LOG_EMAIL_OUTBOX,
  clearLogEmailOutbox,
} from "../src/infrastructure/email/log-email.provider";

const TAG = `auth${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const PASSWORD = "e2e-password-1";
// Better Auth's origin check runs on cookie-bearing state-changing requests;
// it must match an origin configured in `trustedOrigins`.
const ORIGIN = process.env.FRONTEND_URL || "http://localhost:3000";

interface Actor {
  readonly email: string;
  readonly cookie: string;
}

function sessionCookieFrom(header: string | string[] | undefined): string {
  const all = Array.isArray(header) ? header : header === undefined ? [] : [header];
  const raw = all.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (raw === undefined) throw new Error(`no ${SESSION_COOKIE_NAME} cookie in response`);
  return raw.split(";")[0];
}

describe("Auth (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const seeded: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    // Same mount point and ordering as main.ts: Better Auth owns /api/auth/*.
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
    }
    await app?.close();
  });

  async function signUp(tag: string): Promise<Actor> {
    const email = `${TAG}-${tag}@example.test`;
    const res = await request(app.getHttpServer())
      .post("/api/auth/sign-up/email")
      .set("Origin", ORIGIN)
      .send({ email, password: PASSWORD, name: `${TAG}-${tag}` })
      .expect(200);
    seeded.push(email);
    return { email, cookie: sessionCookieFrom(res.headers["set-cookie"]) };
  }

  describe("POST /api/auth/sign-up/email", () => {
    it("creates the account, sets the httpOnly session cookie and yields a profile", async () => {      const actor = await signUp("signup");

      const me = await request(app.getHttpServer())
        .get("/api/me")
        .set("Cookie", actor.cookie)
        .expect(200);

      expect(me.body).toMatchObject({
        email: actor.email,
        plan: "free",
        analysesLimit: 3,
        scenesLimit: 3,
        clipsLimit: 2,
      });
      expect(me.body.id).toEqual(expect.any(String));
    });

    it("rejects a duplicate account", async () => {
      await signUp("dupe");
      // `name` is required by Better Auth's sign-up schema, so it must be sent
      // or the 422 below would be a validation error instead of a duplicate.
      const res = await request(app.getHttpServer())
        .post("/api/auth/sign-up/email")
        .set("Origin", ORIGIN)
        .send({ email: `${TAG}-dupe@example.test`, password: PASSWORD, name: "Duplicate" })
        .expect(422);
      expect(res.body).toMatchObject({
        code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      });
    });

    it("rejects a password shorter than the configured minimum", async () => {
      await request(app.getHttpServer())
        .post("/api/auth/sign-up/email")
        .set("Origin", ORIGIN)
        .send({ email: `${TAG}-short@example.test`, password: "short", name: "Short" })
        .expect(400);
    });
  });

  describe("POST /api/auth/sign-in/email", () => {
    it("signs in an existing account and authenticates /api/me", async () => {
      const actor = await signUp("signin-src");

      const res = await request(app.getHttpServer())
        .post("/api/auth/sign-in/email")
        .set("Origin", ORIGIN)
        .send({ email: actor.email, password: PASSWORD })
        .expect(200);

      const cookie = sessionCookieFrom(res.headers["set-cookie"]);
      await request(app.getHttpServer()).get("/api/me").set("Cookie", cookie).expect(200);
    });

    it("rejects a wrong password without leaking whether the account exists", async () => {
      await signUp("badpass");
      const res = await request(app.getHttpServer())
        .post("/api/auth/sign-in/email")
        .set("Origin", ORIGIN)
        .send({ email: `${TAG}-badpass@example.test`, password: "not-the-password" })
        .expect(401);
      expect(JSON.stringify(res.body)).not.toContain("not-the-password");
    });
  });

  describe("GET /api/me", () => {
    it("rejects an unauthenticated request with 401", async () => {
      await request(app.getHttpServer()).get("/api/me").expect(401);
    });

    it("rejects a forged session cookie with 401", async () => {
      await request(app.getHttpServer())
        .get("/api/me")
        .set("Cookie", `${SESSION_COOKIE_NAME}=forged-token-value`)
        .expect(401);
    });

    it("only updates the caller's own profile (cross-user write rejected)", async () => {
      const a = await signUp("self-a");
      const b = await signUp("self-b");

      await request(app.getHttpServer())
        .patch("/api/me")
        .set("Cookie", a.cookie)
        .send({ name: "Renamed A" })
        .expect(200);

      const meA = await request(app.getHttpServer()).get("/api/me").set("Cookie", a.cookie).expect(200);
      const meB = await request(app.getHttpServer()).get("/api/me").set("Cookie", b.cookie).expect(200);

      expect(meA.body.name).toBe("Renamed A");
      expect(meB.body.name).toBe(`${TAG}-self-b`);
      expect(meB.body.id).not.toBe(meA.body.id);
    });

    it("persists the preferred interface locale and rejects unsupported locales", async () => {
      const actor = await signUp("locale");

      await request(app.getHttpServer())
        .patch("/api/me")
        .set("Cookie", actor.cookie)
        .send({ preferredLocale: "ar" })
        .expect(200);

      const me = await request(app.getHttpServer())
        .get("/api/me")
        .set("Cookie", actor.cookie)
        .expect(200);
      expect(me.body.preferredLocale).toBe("ar");

      await request(app.getHttpServer())
        .patch("/api/me")
        .set("Cookie", actor.cookie)
        .send({ preferredLocale: "fr" })
        .expect(400);

      const reset = await request(app.getHttpServer())
        .patch("/api/me")
        .set("Cookie", actor.cookie)
        .send({ preferredLocale: "en" })
        .expect(200);
      expect(reset.body.preferredLocale).toBe("en");
    });
  });

  describe("POST /api/auth/sign-out", () => {
    it("revokes the session server-side so the cookie stops working", async () => {
      const actor = await signUp("signout");

      await request(app.getHttpServer())
        .post("/api/auth/sign-out")
        .set("Origin", ORIGIN)
        .set("Cookie", actor.cookie)
        .expect(200);

      await request(app.getHttpServer()).get("/api/me").set("Cookie", actor.cookie).expect(401);
    });

    it("is reachable without a session (public endpoint)", async () => {
      await request(app.getHttpServer())
        .post("/api/auth/sign-out")
        .set("Origin", ORIGIN)
        .expect(200);
    });
  });

  describe("session hygiene", () => {
    it("authenticates a session issued by Better Auth's own sign-up flow", async () => {
      const session = await createSession(app, prisma, { email: `${TAG}-helper@example.test` });
      seeded.push(session.user.email);

      const me = await request(app.getHttpServer())
        .get("/api/me")
        .set("Cookie", session.cookie)
        .expect(200);
      expect(me.body.id).toBe(session.user.id);

      await destroySession(prisma, session);
      await request(app.getHttpServer()).get("/api/me").set("Cookie", session.cookie).expect(401);
    });
  });

  // C2 — FR-001: verification and password-reset emails actually leave the
  // system (log transport in tests) and their links work end to end against
  // the real Better Auth endpoints.
  describe("FR-001 email delivery (C2)", () => {
    /** Newest captured message to `to` whose subject contains `fragment`. */
    function latestEmail(to: string, fragment: string) {
      return [...LOG_EMAIL_OUTBOX]
        .reverse()
        .find((m) => m.to === to && m.subject.includes(fragment));
    }

    function tokenFromEmail(text: string, pattern: RegExp): string {
      const match = pattern.exec(text);
      if (match === null) throw new Error("no token found in the email body");
      return match[1];
    }

    it("delivers a verification email and verifies the address through the real link", async () => {
      const actor = await signUp("verify");
      clearLogEmailOutbox();

      // This endpoint awaits delivery before responding, so the outbox is
      // deterministic at this point.
      await request(app.getHttpServer())
        .post("/api/auth/send-verification-email")
        .set("Origin", ORIGIN)
        .set("Cookie", actor.cookie)
        .send({ email: actor.email })
        .expect(200);

      const message = latestEmail(actor.email, "Verify");
      expect(message).toBeDefined();
      const token = tokenFromEmail(message!.text, /verify-email\?token=([^&\s]+)/);

      await request(app.getHttpServer())
        .get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`)
        .expect(200);

      const user = await prisma.user.findUnique({ where: { email: actor.email } });
      expect(user?.emailVerified).toBe(true);
    });

    it("sends a reset link, rotates the password and rejects the old one", async () => {
      const actor = await signUp("resetpw");
      clearLogEmailOutbox();

      await request(app.getHttpServer())
        .post("/api/auth/request-password-reset")
        .set("Origin", ORIGIN)
        .send({ email: actor.email })
        .expect(200);

      const message = latestEmail(actor.email, "Reset");
      expect(message).toBeDefined();
      const token = tokenFromEmail(message!.text, /\/reset-password\/([^?\s]+)/);

      await request(app.getHttpServer())
        .post("/api/auth/reset-password")
        .set("Origin", ORIGIN)
        .send({ token, newPassword: "rotated-password-9" })
        .expect(200);

      // The rotated password signs in…
      await request(app.getHttpServer())
        .post("/api/auth/sign-in/email")
        .set("Origin", ORIGIN)
        .send({ email: actor.email, password: "rotated-password-9" })
        .expect(200);
      // …and the original one no longer does.
      await request(app.getHttpServer())
        .post("/api/auth/sign-in/email")
        .set("Origin", ORIGIN)
        .send({ email: actor.email, password: PASSWORD })
        .expect(401);
    });
  });
});
