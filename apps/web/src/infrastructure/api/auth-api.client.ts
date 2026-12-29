import { PlanTier, type PlanTierValue } from "@spikeclip/shared";
import {
  AuthApiPort,
  CredentialsInput,
  SignUpInput,
  UserResponse,
} from "../../domain/ports/auth-api.port";
import { getApiBase } from "../../lib/api-base";
import { throwApiError } from "@/lib/api-error";
import { sanitizeCallbackUrl } from "@/lib/callback-url";

const API_BASE = getApiBase();

/** Error body Better Auth returns on a failed auth endpoint. */
interface AuthErrorBody {
  code?: string;
  message?: string;
  status?: boolean;
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUsageCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPlanLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && (value >= 0 || value === -1);
}

/** Validate the profile payload before it enters authenticated application state. */
function parseUserResponse(value: unknown): UserResponse {
  if (!isRecord(value)) throw new Error("The server returned an invalid account profile.");

  const plan = value.plan;
  const validPlan = plan === PlanTier.FREE || plan === PlanTier.PRO || plan === PlanTier.TEAM;
  const validLocale = value.preferredLocale === undefined || value.preferredLocale === "en" || value.preferredLocale === "ar";
  const createdAt = typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt))
    ? value.createdAt
    : null;

  if (
    typeof value.id !== "string" || value.id.length === 0 ||
    typeof value.email !== "string" || value.email.length === 0 ||
    typeof value.name !== "string" ||
    !validPlan ||
    !isUsageCount(value.analysesUsed) ||
    !isPlanLimit(value.analysesLimit) ||
    !isPlanLimit(value.scenesLimit) ||
    !isUsageCount(value.clipsUsed) ||
    !isPlanLimit(value.clipsLimit) ||
    !validLocale ||
    createdAt === null
  ) {
    throw new Error("The server returned an invalid account profile.");
  }

  return {
    id: value.id,
    email: value.email,
    name: value.name,
    plan: plan as PlanTierValue,
    analysesUsed: value.analysesUsed,
    analysesLimit: value.analysesLimit,
    scenesLimit: value.scenesLimit,
    clipsUsed: value.clipsUsed,
    clipsLimit: value.clipsLimit,
    ...(value.preferredLocale === undefined ? {} : { preferredLocale: value.preferredLocale as "en" | "ar" }),
    createdAt,
  };
}

async function parseJson<T>(res: Response): Promise<T> {
  return res.json() as Promise<T>;
}

/**
 * Better Auth returns a provider-controlled redirect target. Only navigate to
 * Google's HTTPS OAuth endpoint; accepting an arbitrary URL here would turn a
 * compromised/malformed auth response into an open redirect.
 */
function requireGoogleAuthorizationUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096) {
    throw new Error("Google sign-in returned an invalid authorization URL.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Google sign-in returned an invalid authorization URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== "accounts.google.com" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !url.pathname.startsWith("/o/oauth2/")
  ) {
    throw new Error("Google sign-in returned an untrusted authorization URL.");
  }

  return url.toString();
}

/** Never leak Better Auth's raw code to the UI; map to a user-readable message. */
async function throwAuthError(res: Response, fallback: string): Promise<never> {
  if (res.status === 502 || res.status === 504) {
    throw new Error(
      "Authentication service is unavailable right now. Start the backend API server and try again."
    );
  }
  const body = await parseJson<AuthErrorBody>(res).catch(() => ({} as AuthErrorBody));
  const message = typeof body.message === "string" && body.message.length > 0
    ? body.message
    : fallback;
  throw new Error(message);
}

/**
 * After a successful sign-up/sign-in Better Auth sets the session cookie on the
 * response; the profile endpoint is what turns that session into the plan/usage
 * object the rest of the app consumes.
 */
async function requireProfile(): Promise<UserResponse> {
  const profile = await authApi.getProfile();
  if (!profile) {
    throw new Error("Signed in, but the profile could not be loaded. Please try again.");
  }
  return profile;
}

export const authApi: AuthApiPort = {
  async signUp(data: SignUpInput): Promise<UserResponse> {
    const res = await fetch(`${API_BASE}/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        email: data.email,
        password: data.password,
        ...(data.name ? { name: data.name } : {}),
      }),
    });

    if (!res.ok) await throwAuthError(res, "Could not create the account.");
    return requireProfile();
  },

  async signIn(data: CredentialsInput): Promise<UserResponse> {
    const res = await fetch(`${API_BASE}/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email: data.email, password: data.password }),
    });

    if (!res.ok) await throwAuthError(res, "Incorrect email or password.");
    return requireProfile();
  },

  async getGoogleSignInUrl(callbackUrl: string): Promise<string> {
    const res = await fetch(`${API_BASE}/auth/sign-in/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ provider: "google", callbackURL: sanitizeCallbackUrl(callbackUrl, "/") }),
    });

    if (!res.ok) await throwAuthError(res, "Could not start Google sign-in.");

    const body = await parseJson<{ url?: string }>(res);
    return requireGoogleAuthorizationUrl(body.url);
  },

  async logout(): Promise<void> {
    const res = await fetch(`${API_BASE}/auth/sign-out`, {
      method: "POST",
      credentials: "include",
    });
    if (!res.ok) await throwAuthError(res, "Could not sign out.");
  },

  async getProfile(signal?: AbortSignal): Promise<UserResponse | null> {
    const res = await fetch(`${API_BASE}/me`, {
      credentials: "include",
      signal,
    });

    if (res.status === 401) return null;
    if (!res.ok) await throwApiError(res, "Could not load your account profile.");
    return parseUserResponse(await parseJson<unknown>(res));
  },

  async updateProfile(data: { name?: string; preferredLocale?: "en" | "ar" }): Promise<UserResponse> {
    const res = await fetch(`${API_BASE}/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(data),
    });

    if (!res.ok) await throwApiError(res, "Could not update your profile.", { redirectOnUnauthorized: true });

    return parseUserResponse(await parseJson<unknown>(res));
  },
};
