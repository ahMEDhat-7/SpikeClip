/**
 * EmailProvider port (ARCHITECTURE §9, FR-001, PRD §16 decision "Resend").
 *
 * The domain decides WHAT must be delivered; transports decide HOW. Two
 * transports ship:
 *
 *  - `ResendEmailProvider` — production (selected when `RESEND_API_KEY` is set);
 *  - `LogEmailProvider`    — dev/tests: captures into a bounded outbox and
 *                            logs, so flows are testable without a provider.
 *
 * Selection lives in `create-email-provider.ts`; Nest consumes the port through
 * `EmailModule`, and the Better Auth config (module-level, outside DI) calls
 * the factory directly.
 */

/** DI token for the port. */
export const EMAIL_PROVIDER = "EMAIL_PROVIDER";

export interface EmailMessage {
  /** Single recipient — every product email today is 1:1. */
  readonly to: string;
  readonly subject: string;
  /** Plain-text body. Auth links are embedded here (never in the subject). */
  readonly text: string;
}

export interface EmailProvider {
  /**
   * Deliver one message. Implementations must never include credentials
   * (API keys) in thrown errors or logs.
   */
  send(message: EmailMessage): Promise<void>;
}
