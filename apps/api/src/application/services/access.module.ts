import { Module } from "@nestjs/common";
import { ProjectAccessService } from "./project-access.service";
import { PrismaOrganizationRepository } from "../../infrastructure/database/repositories/prisma-organization.repository";
import { PrismaProjectRepository } from "../../infrastructure/database/repositories/prisma-project.repository";
import { ORGANIZATION_REPOSITORY } from "../../domain/repositories/organization.repository";
import { PROJECT_REPOSITORY } from "../../domain/repositories/project.repository";

/**
 * B5 — the project authorization rule as an application-level module.
 *
 * Lives in `application` (not `presentation`) so every layer that needs it —
 * project/export services here and the organizations controllers above —
 * can import it without an application → presentation dependency
 * (enforced by the `api-application-no-presentation` depcruise rule).
 */
@Module({
  providers: [
    ProjectAccessService,
    { provide: ORGANIZATION_REPOSITORY, useClass: PrismaOrganizationRepository },
    { provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository },
  ],
  exports: [ProjectAccessService],
})
export class AccessModule {}
