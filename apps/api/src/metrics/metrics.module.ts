import { Module } from "@nestjs/common";
import { ExternalModule } from "../infrastructure/external/external.module";
import { MetricsController } from "./metrics.controller";
import { MetricsService } from "./metrics.service";
import { PrismaModule } from "../infrastructure/database/prisma.module";

/**
 * C5 — Prometheus metrics (audit S-5). Exports MetricsService so `main.ts`
 * can resolve it for the HTTP recording middleware; imports ExternalModule
 * for the QUEUE_SERVICE used by scrape-time queue-depth gauges.
 */
@Module({
  imports: [ExternalModule, PrismaModule],
  controllers: [MetricsController],
  providers: [MetricsService],
  exports: [MetricsService],
})
export class MetricsModule {}
