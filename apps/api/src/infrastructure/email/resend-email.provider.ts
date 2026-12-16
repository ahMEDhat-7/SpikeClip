import { Logger } from "@nestjs/common";
import { z } from "zod";
import type { EmailMessage, EmailProvider } from "./email-provider.interface";

/**
 * Production transport — Resend HTTP API (PRD §16 decision record, C2).
 *
 * Rules honoured here:
 *  - the provider response is zod-validated at the boundary (non-negotiable
 *    engineering rule: validate all provider output at runtime);
 *  - errors carry the HTTP status and the provider's message, never the API
 *    key (not even truncated);
 *  - a bounded timeout keeps a hung provider from stalling auth callbacks.
 */

const RESEND_API_URL = "https://api.resend.com/emails";
/** Provider error bodies are user-invisible; cap what we echo into logs. */
const MAX_ERROR_DETAIL_CHARS = 300;

const ResendResponseSchema = z.object({ id: z.string().min(1) });

export interface ResendEmailOptions {
  readonly apiKey: string;
  readonly from: string;
  readonly timeoutMs: number;
}

export class ResendEmailProvider implements EmailProvider {
  private readonly logger = new Logger(ResendEmailProvider.name);

  constructor(private readonly options: ResendEmailOptions) {}

  async send(message: EmailMessage): Promise<void> {
    let response: Response;
    try {
      response = await fetch(RESEND_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: this.options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (err: unknown) {
      // Network/timeout layer: message text only, no headers (the key lives
      // in the Authorization header and must never surface).
      const detail = err instanceof Error ? err.message : "network error";
      throw new Error(`Email delivery failed: ${detail}`);
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Email delivery failed (resend ${response.status}): ${detail.slice(0, MAX_ERROR_DETAIL_CHARS)}`,
      );
    }

    const body: unknown = await response.json().catch(() => null);
    const parsed = ResendResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new Error("Email delivery failed: unexpected provider response shape");
    }
    this.logger.log(`email sent id=${parsed.data.id} to=${message.to}`);
  }
}

/** Factory defaults exported for tests and docs. */
export const RESEND_DEFAULTS = {
  url: RESEND_API_URL,
  timeoutMs: 10_000,
} as const;
