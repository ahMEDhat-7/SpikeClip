import { Module } from "@nestjs/common";
import { AuditService } from "./audit.service";
import { PrismaAuditEventRepository } from "../../infrastructure/database/repositories/prisma-audit-event.repository";
import { AUDIT_EVENT_REPOSITORY } from "../../domain/repositories/audit-event.repository";

/**
 * B6 — audit trail as an application-level module so any layer (project,
 * source, export and organization services) can record events without an
 * application → presentation dependency (depcruise rule
 * `api-application-no-presentation`).
 */
@Module({
  providers: [
    AuditService,
    { provide: AUDIT_EVENT_REPOSITORY, useClass: PrismaAuditEventRepository },
  ],
  exports: [AuditService],
})
export class AuditModule {}
