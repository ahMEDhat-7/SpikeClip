import { Module } from "@nestjs/common";
import { BudgetService } from "./budget.service";

/**
 * C3c (PRD §16) — the fail-closed monthly cost cap as an application-level
 * module, mirroring `AccessModule`: importable from any layer without an
 * application → presentation dependency (depcruise rule
 * `api-application-no-presentation`). `PrismaService` is global, so this
 * module only needs to provide and export the service.
 */
@Module({
  providers: [BudgetService],
  exports: [BudgetService],
})
export class BudgetModule {}
