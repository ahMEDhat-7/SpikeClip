import { Logger } from "@nestjs/common";
import type { EmailMessage, EmailProvider } from "./email-provider.interface";

/**
 * Dev/test transport: records every message into a bounded in-process outbox
 * and logs it. This is what makes FR-001 e2e-verifiable without a paid
 * provider — specs import `LOG_EMAIL_OUTBOX`, read the auth link the server
 * actually sent, and drive it back through the real Better Auth endpoints.
 *
 * The outbox is process-local and bounded, so a dev server never leaks memory;
 * production selects `ResendEmailProvider` instead (see the factory) and this
 * transport never runs there.
 */

export interface CapturedEmail extends EmailMessage {
  readonly sentAt: Date;
}

const OUTBOX_LIMIT = 100;

export const LOG_EMAIL_OUTBOX: CapturedEmail[] = [];

/** Test helper — drop captured messages between cases. */
export function clearLogEmailOutbox(): void {
  LOG_EMAIL_OUTBOX.length = 0;
}

export class LogEmailProvider implements EmailProvider {
  private readonly logger = new Logger(LogEmailProvider.name);

  async send(message: EmailMessage): Promise<void> {
    LOG_EMAIL_OUTBOX.push({ ...message, sentAt: new Date() });
    while (LOG_EMAIL_OUTBOX.length > OUTBOX_LIMIT) LOG_EMAIL_OUTBOX.shift();
    // The body carries the auth link; logging it is the point of this
    // transport and is safe because it only exists in dev/test.
    this.logger.log(`[email:log] to=${message.to} subject="${message.subject}"`);
  }
}
