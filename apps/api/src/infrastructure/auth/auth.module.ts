import { Module } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { MeController } from "./me.controller";
import { PrismaModule } from "../database/prisma.module";

/**
 * Authentication boundary (SECURITY-AUTH.md §1).
 *
 * Better Auth itself is NOT a Nest module here: it is a plain module-level
 * instance (`better-auth.config.ts`) whose Node handler is mounted directly on
 * the Express instance in `main.ts`, before Nest's body parser, and whose
 * session is resolved by the global `BetterAuthGuard`. Nest must not wrap it in
 * its own body parser or router.
 *
 * This module only owns the business profile rules (`AuthService`) and the
 * `/api/me` endpoints.
 */
@Module({
  imports: [PrismaModule],
  controllers: [MeController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
