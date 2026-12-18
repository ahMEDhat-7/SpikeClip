import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { HealthModule } from "./health/health.module";
import { PrismaModule } from "./infrastructure/database/prisma.module";
import { AppConfigModule } from "./infrastructure/config/config.module";
import { JobsModule } from "./presentation/jobs/jobs.module";
import { ClipsModule } from "./presentation/clips/clips.module";
import { StorageModule } from "./infrastructure/storage/storage.module";
import { AuthModule } from "./infrastructure/auth/auth.module";
import { MusicModule } from "./presentation/music/music.module";
import { ExternalModule } from "./infrastructure/external/external.module";
import { SentryModule } from "./infrastructure/sentry/sentry.module";
import { PaymentsModule } from "./presentation/payments/payments.module";
import { StudioModule } from "./presentation/studio/studio.module";
import { RedisModule } from "./infrastructure/redis/redis.module";
import { YoutubePresentationModule } from "./presentation/youtube/youtube.module";
import { ProjectsModule } from "./presentation/projects/projects.module";
import { OrganizationsModule } from "./presentation/organizations/organizations.module";
import { EmailModule } from "./infrastructure/email/email.module";
import { ExportsModule } from "./presentation/exports/exports.module";
import { V1Module } from "./presentation/v1/v1.module";
import { MetricsModule } from "./metrics/metrics.module";
import { BetterAuthGuard } from "./infrastructure/auth/better-auth.guard";
import { RolesGuard } from "./infrastructure/auth/roles.guard";
import { ThrottlerGuard } from "@nestjs/throttler";

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    HealthModule,
    AuthModule,
    JobsModule,
    ClipsModule,
    StorageModule,
    MusicModule,
    ExternalModule,
    PaymentsModule,
    StudioModule,
    YoutubePresentationModule,
    ProjectsModule,
    OrganizationsModule,
    EmailModule,
    ExportsModule,
    V1Module,
    MetricsModule,
    RedisModule,
    SentryModule.forRoot({
      dsn: process.env.SENTRY_DSN || "",
      environment: process.env.NODE_ENV || "development",
      tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,
    }),
    ThrottlerModule.forRoot([
      // C7 (audit S-8): exactly ONE tier, and its name MUST be "default" —
      // @Throttle({ default: … }) overrides and @SkipThrottle() throughout
      // this codebase key off the entry name, which the guard matches
      // literally (throttler v6: every forRoot entry is enforced on every
      // route; decorators only bind when the name matches). The previous
      // [{name:"global",limit:100},{name:"auth",limit:20}] pair therefore
      // applied BOTH tiers to every route — an effective 20 req/min cap on
      // everything — while every per-route override (studio, jobs) and the
      // Stripe webhook's @SkipThrottle were silently inert. /api/auth/* is
      // Express middleware and never passed through this guard anyway:
      // Better Auth's built-in limiter protects it in production (3/10 s on
      // sign-in/sign-up, 100/10 s general).
      {
        name: "default",
        ttl: 60_000,
        limit: 100,
      },
    ]),
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: BetterAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
