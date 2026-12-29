import { type PlanTierValue } from "@spikeclip/shared";

export interface UserResponse {
  id: string;
  email: string;
  name: string;
  plan: PlanTierValue;
  analysesUsed: number;
  analysesLimit: number;
  scenesLimit: number;
  clipsUsed: number;
  clipsLimit: number;
  preferredLocale?: "en" | "ar";
  createdAt: string;
}

export interface CredentialsInput {
  email: string;
  password: string;
}

export interface SignUpInput extends CredentialsInput {
  name?: string;
}

/**
 * Authentication boundary used by the UI.
 *
 * Sign-up / sign-in / sign-out are Better Auth endpoints (served by the API at
 * `/api/auth/*` and reached through the same-origin `/api` proxy). `getProfile`
 * and `updateProfile` are SpikeClip's own `/api/me` endpoint, because Better
 * Auth knows nothing about plan quotas and usage counters (FR-019).
 */
export interface AuthApiPort {
  signUp(data: SignUpInput): Promise<UserResponse>;
  signIn(data: CredentialsInput): Promise<UserResponse>;
  /** Starts the Google OAuth flow; the browser then navigates to the returned URL. */
  getGoogleSignInUrl(callbackUrl: string): Promise<string>;
  logout(): Promise<void>;
  getProfile(signal?: AbortSignal): Promise<UserResponse | null>;
  updateProfile(data: { name?: string; preferredLocale?: "en" | "ar" }): Promise<UserResponse>;
}
