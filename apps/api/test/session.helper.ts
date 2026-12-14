/**
 * e2e session helper — creates a real, browser-equivalent session for tests.
 *
 * Contract with the app: `BetterAuthGuard` resolves the caller by handing the
 * raw `Cookie` header to `auth.api.getSession(...)`. Better Auth **signs** the
 * session cookie value (HMAC-SHA256 over the stored token), so a hand-written
 * `Session` row is not enough — the token in the cookie must carry a valid
 * signature. The only supported way to get one is to let Better Auth issue it,
 * which is exactly what this helper does: it performs a real sign-up over HTTP
 * against the running test app and returns the `better-auth.session_token`
 * cookie from the response.
 *
 * That keeps the tests honest: they authenticate the same way a browser does,
 * and no test reimplements Better Auth's signing scheme.
 */
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import type { PrismaClient, User } from "@prisma/client";

/** Keep in sync with `SESSION_COOKIE_NAME` in apps/web/src/lib/session-cookie.ts. */
export const SESSION_COOKIE_NAME = "better-auth.session_token";

/** Better Auth's origin check applies to cookie-bearing state-changing calls. */
export const TEST_ORIGIN = process.env.FRONTEND_URL || "http://localhost:3000";

/** Must satisfy `emailAndPassword.minPasswordLength` (8) in better-auth.config.ts. */
const TEST_PASSWORD = "e2e-password-1";

export interface TestSession {
  readonly user: User;
  /** Ready-to-send `Cookie` header value. */
  readonly cookie: string;
}

function sessionCookieFrom(header: string | string[] | undefined): string {
  const all = Array.isArray(header) ? header : header === undefined ? [] : [header];
  const raw = all.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (raw === undefined) throw new Error(`no ${SESSION_COOKIE_NAME} cookie in response`);
  // First pair only: keeps the `Path=/; HttpOnly; ...` attributes out.
  return raw.split(";")[0];
}

export async function createSession(
  app: INestApplication,
  prisma: PrismaClient,
  options: { email: string; name?: string },
): Promise<TestSession> {
  const res = await request(app.getHttpServer())
    .post("/api/auth/sign-up/email")
    .set("Origin", TEST_ORIGIN)
    .send({
      email: options.email,
      password: TEST_PASSWORD,
      name: options.name ?? options.email,
    });

  if (res.status !== 200) {
    throw new Error(`sign-up failed (${res.status}): ${res.text.slice(0, 200)}`);
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { email: options.email } });
  return { user, cookie: sessionCookieFrom(res.headers["set-cookie"]) };
}

/** Remove a test user together with everything the helper created. */
export async function destroySession(prisma: PrismaClient, session: TestSession): Promise<void> {
  await prisma.session.deleteMany({ where: { userId: session.user.id } });
  await prisma.account.deleteMany({ where: { userId: session.user.id } });
  await prisma.user.deleteMany({ where: { id: session.user.id } });
}
