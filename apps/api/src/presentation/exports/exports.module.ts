/**
 * B4 — export package presentation module (FR-017).
 *
 * Additive: importing it adds `/api/projects/:projectId/exports/**` and does
 * not alter any legacy route, guard or filter.
 */
import { Module } from "@nestjs/common";
import { ExportPackageController } from "./export-package.controller";
import { ExportPackageService } from "../../application/services/export-package.service";
import { ExportDownloadSigner } from "../../infrastructure/auth/export-download-signer";
import { PrismaExportPackageRepository } from "../../infrastructure/database/repositories/prisma-export-package.repository";
import { PrismaProjectRepository } from "../../infrastructure/database/repositories/prisma-project.repository";
import { EXPORT_PACKAGE_REPOSITORY } from "../../domain/repositories/export-package.repository";
import { PROJECT_REPOSITORY } from "../../domain/repositories/project.repository";
import { ExternalModule } from "../../infrastructure/external/external.module";
import { StorageModule } from "../../infrastructure/storage/storage.module";
import { AccessModule } from "../../application/services/access.module";
import { AuditModule } from "../../application/services/audit.module";

@Module({
  imports: [ExternalModule, StorageModule, AccessModule, AuditModule],
  controllers: [ExportPackageController],
  providers: [
    ExportPackageService,
    {
      provide: ExportDownloadSigner,
      useFactory: () =>
        new ExportDownloadSigner(() => {
          const secret = process.env.CLIP_SIGNING_SECRET;
          if (secret === undefined || secret === "") {
            throw new Error("CLIP_SIGNING_SECRET is required for export downloads");
          }
          return secret;
        }),
    },
    { provide: EXPORT_PACKAGE_REPOSITORY, useClass: PrismaExportPackageRepository },
    { provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository },
  ],
  exports: [ExportPackageService],
})
export class ExportsModule {}
