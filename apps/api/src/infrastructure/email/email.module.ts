import { EMAIL_PROVIDER, type EmailProvider } from "./email-provider.interface";
import { createEmailProvider } from "./create-email-provider";
import { Global, Module } from "@nestjs/common";

/**
 * Email delivery wiring (ARCHITECTURE §9 `EmailProvider` port, C2).
 * Global so any feature module can inject `EMAIL_PROVIDER`; the transport is
 * selected once per process from `RESEND_API_KEY`.
 */
@Global()
@Module({
  providers: [{ provide: EMAIL_PROVIDER, useFactory: (): EmailProvider => createEmailProvider() }],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
