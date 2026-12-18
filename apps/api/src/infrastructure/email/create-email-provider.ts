import type { EmailProvider } from "./email-provider.interface";
import { LogEmailProvider } from "./log-email.provider";
import { ResendEmailProvider } from "./resend-email.provider";

/**
 * Transport selection (PRD §16 decision record, C2): Resend when
 * `RESEND_API_KEY` is configured, otherwise the log transport.
 *
 * Production therefore fails *toward* delivery — an operator who forgets the
 * key gets logged emails (visible, alertable) rather than silent drops — and
 * `isEmailEnforced` (the same signal) tells Better Auth whether to enforce
 * email verification (`requireEmailVerification`), so enforcement and a real
 * transport can never disagree.
 *
 * The env object is a parameter so tests exercise both branches without
 * mutating `process.env`; both the module-level Better Auth config and
 * `EmailModule` call this with the real env.
 */

export interface EmailEnv {
  readonly RESEND_API_KEY?: string;
  readonly EMAIL_FROM?: string;
  readonly EMAIL_TIMEOUT_MS?: string;
}

export const EMAIL_DEFAULTS = {
  from: "SpikeClip <onboarding@resend.dev>",
  timeoutMs: 10_000,
} as const;

function parseTimeoutMs(raw: string | undefined): number {
  if (raw === undefined) return EMAIL_DEFAULTS.timeoutMs;
  const parsed = Number(raw);
  // Fail toward the bounded default rather than an unbounded fetch.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : EMAIL_DEFAULTS.timeoutMs;
}

export function createEmailProvider(env: EmailEnv = process.env): EmailProvider {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (apiKey !== undefined && apiKey.length > 0) {
    return new ResendEmailProvider({
      apiKey,
      from: env.EMAIL_FROM?.trim() || EMAIL_DEFAULTS.from,
      timeoutMs: parseTimeoutMs(env.EMAIL_TIMEOUT_MS),
    });
  }
  return new LogEmailProvider();
}

/** True when a real transport exists — gates email-verification enforcement. */
export function isEmailEnforced(env: EmailEnv = process.env): boolean {
  return (env.RESEND_API_KEY?.trim().length ?? 0) > 0;
}
