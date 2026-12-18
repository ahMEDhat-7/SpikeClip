/**
 * B5 — organizations presentation module (FR-002).
 *
 * Additive: importing it adds `/api/organizations/**` and `/api/invitations/**`
 * and re-exports `AccessModule` (the single project authorization rule that
 * the project, source, scene, clip, content-map and export services all
 * delegate to).
 */
import { Module } from "@nestjs/common";
import { OrganizationsController } from "./organizations.controller";
import { InvitationsController } from "./invitations.controller";
import { OrganizationService } from "../../application/services/organization.service";
import { AccessModule } from "../../application/services/access.module";
import { AuditModule } from "../../application/services/audit.module";
import { EmailModule } from "../../infrastructure/email/email.module";
import { PrismaOrganizationRepository } from "../../infrastructure/database/repositories/prisma-organization.repository";
import { PrismaOrganizationInvitationRepository } from "../../infrastructure/database/repositories/prisma-organization-invitation.repository";
import { PrismaProjectRepository } from "../../infrastructure/database/repositories/prisma-project.repository";
import { ORGANIZATION_REPOSITORY } from "../../domain/repositories/organization.repository";
import { ORGANIZATION_INVITATION_REPOSITORY } from "../../domain/repositories/organization-invitation.repository";
import { PROJECT_REPOSITORY } from "../../domain/repositories/project.repository";

@Module({
  imports: [AccessModule, AuditModule, EmailModule],
  controllers: [OrganizationsController, InvitationsController],
  providers: [
    OrganizationService,
    { provide: ORGANIZATION_REPOSITORY, useClass: PrismaOrganizationRepository },
    { provide: ORGANIZATION_INVITATION_REPOSITORY, useClass: PrismaOrganizationInvitationRepository },
    { provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository },
  ],
  exports: [OrganizationService, AccessModule],
})
export class OrganizationsModule {}
