import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { PrismaClient } from "@prisma/client";
import { Logger } from "@nestjs/common";
import { createEmailProvider } from "../email/create-email-provider";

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

function assertProductionConfiguration(): void {
  if (process.env.NODE_ENV?.toLowerCase() !== "production") return;

  const requireStrongSecret = (name: string, value: string | undefined, minLength = 32): void => {
    if (
      !value ||
      value.length < minLength ||
      /change[-_ ]?me|dev[-_ ]?secret|spikeclips-dev|password|example/i.test(value)
    ) {
      throw new Error(`${name} must be a unique, randomly generated secret of at least ${minLength} characters in production`);
    }
  };

  // JWT_SECRET is still consumed by the legacy JWT boundary; validate it
  // independently even when Better Auth has its own signing secret.
  requireStrongSecret("JWT_SECRET", process.env.JWT_SECRET);
  if (process.env.BETTER_AUTH_SECRET) {
    requireStrongSecret("BETTER_AUTH_SECRET", process.env.BETTER_AUTH_SECRET);
  }
  requireStrongSecret("CLIP_SIGNING_SECRET", process.env.CLIP_SIGNING_SECRET);
  const previousClipSecrets = (process.env.CLIP_SIGNING_SECRET_PREVIOUS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  previousClipSecrets.forEach((value, index) => {
    requireStrongSecret(`CLIP_SIGNING_SECRET_PREVIOUS[${index}]`, value);
  });
  const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
  if (!encryptionKey || !/^[a-fA-F0-9]{64}$/.test(encryptionKey)) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be a unique 32-byte key encoded as 64 hexadecimal characters");
  }

  const databaseUrl = process.env.DATABASE_URL;
  let databasePassword = "";
  try {
    databasePassword = databaseUrl ? new URL(databaseUrl).password : "";
  } catch {
    // The normal database configuration reports malformed URLs separately.
  }
  requireStrongSecret("DATABASE_URL password", databasePassword, 24);

  let redisPassword = process.env.REDIS_PASSWORD;
  if (process.env.REDIS_URL) {
    try {
      // Some deployments keep credentials in REDIS_PASSWORD while REDIS_URL
      // contains only the host. Prefer an embedded URL password when present.
      redisPassword = new URL(process.env.REDIS_URL).password || redisPassword;
    } catch {
      redisPassword = undefined;
    }
  }
  requireStrongSecret("Redis password", redisPassword, 24);

  if ((process.env.STORAGE_DRIVER || "local").toLowerCase() === "minio") {
    requireStrongSecret("MINIO_SECRET_KEY", process.env.MINIO_SECRET_KEY, 24);
  }

  const frontendUrl = process.env.FRONTEND_URL;
  let frontend: URL;
  try {
    frontend = new URL(frontendUrl || "");
  } catch {
    throw new Error("FRONTEND_URL must be a valid HTTPS origin in production");
  }
  if (frontend.protocol !== "https:") {
    throw new Error("FRONTEND_URL must use HTTPS in production");
  }

  const origins = (process.env.ALLOWED_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean);
  if (origins.length === 0 || origins.some((origin) => {
    try { return new URL(origin).protocol !== "https:"; } catch { return true; }
  })) {
    throw new Error("ALLOWED_ORIGINS must contain only valid HTTPS origins in production");
  }
}

assertProductionConfiguration();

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

// ── Email delivery (FR-001, Tier C C2) ───────────────────────────────────────
// One transport for every product email: Resend in production, the log
// transport in dev/tests (PRD §16 decision record). Handlers never throw —
// Better Auth already treats delivery as best-effort in its background hooks,
// and a provider outage must not fail sign-up or password reset. Failures are
// logged at error level so monitoring can alert on them (runbook: DEPLOY).
const emailLogger = new Logger("BetterAuthEmail");
const emailProvider = createEmailProvider();

const deliverOrLog = async (kind: string, to: string, send: () => Promise<void>): Promise<void> => {
  try {
    await send();
  } catch (err: unknown) {
    emailLogger.error(
      `${kind} email delivery failed to=${to} err=${err instanceof Error ? err.message : String(err)}`,
    );
  }
};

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
  // API actually issues. On HTTPS baseURL Better Auth prepends `__Secure-`
  // (`__Secure-better-auth.session_token`); the web app accepts both forms.
  advanced: {
    cookiePrefix: "better-auth",
  },
  emailAndPassword: {
    enabled: true,
    // Enforced only when a real delivery transport exists: with RESEND_API_KEY
    // set (production) sign-in is blocked until the address is verified; in
    // dev/tests the log transport keeps sign-up frictionless. FR-001.
    requireEmailVerification: Boolean(process.env.RESEND_API_KEY?.trim()),
    minPasswordLength: 8,
    sendResetPassword: async ({ user, url }) =>
      deliverOrLog("reset-password", user.email, () =>
        emailProvider.send({
          to: user.email,
          subject: "Reset your SpikeClip password",
          text: [
            "Someone asked to reset the password for your SpikeClip account.",
            "",
            `Open this link to choose a new password: ${url}`,
            "",
            "The link expires shortly. If you did not request this, you can safely ignore this email — your password stays unchanged.",
          ].join("\n"),
        }),
      ),
  },
  emailVerification: {
    // Send on every sign-up so the flow works whether or not verification is
    // enforced (see requireEmailVerification above).
    sendOnSignUp: true,
    sendVerificationEmail: async ({ user, url }) =>
      deliverOrLog("verification", user.email, () =>
        emailProvider.send({
          to: user.email,
          subject: "Verify your SpikeClip email",
          text: [
            "Welcome to SpikeClip — confirm this address to secure your account.",
            "",
            `Verify your email: ${url}`,
            "",
            "If you did not create a SpikeClip account, ignore this email.",
          ].join("\n"),
        }),
      ),
  },
  account: {
    // YouTube creator tokens are used by background/API requests; never persist them in plaintext.
    encryptOAuthTokens: true,
  },
  socialProviders: {
    ...(googleClientId && googleClientSecret
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            redirectURI: googleCallbackURL,
            scope: [
              "openid",
              "email",
              "profile",
              "https://www.googleapis.com/auth/youtube.readonly",
              "https://www.googleapis.com/auth/yt-analytics.readonly",
            ],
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

/** Release the module-scoped Prisma pool owned by Better Auth. */
export async function closeBetterAuthPrisma(): Promise<void> {
  await prisma.$disconnect();
}
