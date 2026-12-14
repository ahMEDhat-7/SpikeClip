import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { PrismaClient } from "@prisma/client";

/**
 * Better Auth server instance (SECURITY-AUTH.md §1 / FR-001).
 *
 * This replaces the hand-rolled passport-jwt + Google OAuth boundary. It owns
 * sign-up / sign-in / sign-out / session / email-verification / password-reset
 * under `/api/auth/*` and issues an httpOnly `better-auth.session_token` cookie.
 *
 * Design notes:
 * - Merged onto the EXISTING `User` table (see schema.prisma) so user IDs and
 *   the Job / Project / YoutubeConnection foreign keys stay intact.
 * - Email/password is P0 (FR-001). Google OAuth is configured only when
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are present.
 * - A dedicated PrismaClient is used because this config is module-level (it
 *   cannot receive the Nest-injected PrismaService). Prisma pools connections
 *   per client; two clients is acceptable and keeps this boundary decoupled.
 */

const prisma = new PrismaClient();

// Reuse JWT_SECRET as the Better Auth secret unless a dedicated one is set, so
// a single env var carries the auth signing key in dev and prod.
const secret = process.env.BETTER_AUTH_SECRET || process.env.JWT_SECRET;
if (!secret) {
  throw new Error("BETTER_AUTH_SECRET or JWT_SECRET environment variable is required");
}

// Public origins allowed to receive the session cookie / CORS (FR-001).
const trustedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

// The OAuth redirect must land on the ORIGIN THE BROWSER USES, which is the
// web app (the browser reaches the API through the same-origin `/api` proxy).
// It therefore follows baseURL, not the internal API host. The legacy
// `GOOGLE_CALLBACK_URL` (http://localhost:3001/api/auth/google/callback) belonged
// to the deleted passport flow and must not be reused — the Google Cloud
// console needs `<FRONTEND_URL>/api/auth/callback/google` registered instead.
const baseURL = process.env.FRONTEND_URL || "http://localhost:3000";
const googleCallbackURL = `${baseURL.replace(/\/$/, "")}/api/auth/callback/google`;

const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  secret,
  // In the browser the web app calls auth through the same-origin `/api` proxy,
  // so Better Auth's public origin is the FRONTEND origin (not the internal API
  // host). This drives redirect building and the Origin check on state-changing
  // requests.
  baseURL,
  basePath: "/api/auth",
  trustedOrigins,
  // Keep the session cookie name pinned so the web app's `SESSION_COOKIE_NAME`
  // constant (apps/web/src/lib/session-cookie.ts) can never drift from what the
  // API actually issues. Result: `better-auth.session_token`.
  advanced: {
    cookiePrefix: "better-auth",
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false, // P0: verification email provider is an open decision (PRD §16)
    minPasswordLength: 8,
  },
  socialProviders: {
    ...(googleClientId && googleClientSecret
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            redirectURI: googleCallbackURL,
          },
        }
      : {}),
  },
  // Keep session lifetime aligned with the legacy 7-day JWT (COOKIE_MAX_AGE in
  // auth.controller.ts) so existing expectations about session length hold.
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: true, maxAge: 60 * 5 },
  },
});

export type Session = typeof auth.$Infer.Session;
