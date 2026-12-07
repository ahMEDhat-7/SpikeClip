import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma.module";
import { StorageModule } from "../../storage/storage.module";
import {
  ARTIFACT_REPOSITORY,
  EDIT_REVISION_REPOSITORY,
  MEDIA_ASSET_REPOSITORY,
  RENDER_JOB_REPOSITORY,
  USAGE_EVENT_REPOSITORY,
} from "../../../domain/repositories/edit-document.repositories";
import { PrismaMediaAssetRepository } from "./prisma-media-asset.repository";
import { PrismaArtifactRepository } from "./prisma-artifact.repository";
import { PrismaEditRevisionRepository } from "./prisma-edit-revision.repository";
import { PrismaRenderJobRepository } from "./prisma-render-job.repository";
import { PrismaUsageEventRepository } from "./prisma-usage-event.repository";
import { StagedMediaAssetService } from "./staged-media-asset.service";

/**
 * M1-05 — v1 edit-document persistence.
 *
 * Additive DI surface. NO existing module wires these repositories (M1-10
 * owns the routes that consume them, M1-08 the worker), so importing this
 * module changes no existing runtime behavior.
 */
@Module({
  imports: [PrismaModule, StorageModule],
  providers: [
    { provide: MEDIA_ASSET_REPOSITORY, useClass: PrismaMediaAssetRepository },
    { provide: ARTIFACT_REPOSITORY, useClass: PrismaArtifactRepository },
    { provide: EDIT_REVISION_REPOSITORY, useClass: PrismaEditRevisionRepository },
    { provide: RENDER_JOB_REPOSITORY, useClass: PrismaRenderJobRepository },
    { provide: USAGE_EVENT_REPOSITORY, useClass: PrismaUsageEventRepository },
    StagedMediaAssetService,
  ],
  exports: [
    MEDIA_ASSET_REPOSITORY,
    ARTIFACT_REPOSITORY,
    EDIT_REVISION_REPOSITORY,
    RENDER_JOB_REPOSITORY,
    USAGE_EVENT_REPOSITORY,
    StagedMediaAssetService,
  ],
})
export class EditDocumentDataModule {}

export {
  StagedMediaAssetService,
} from "./staged-media-asset.service";
