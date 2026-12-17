/**
 * M1-10 — v1 API module. Additive: importing it adds the `/api/v1/**`
 * surface and does not alter any legacy route, guard or filter.
 */
import { Module } from "@nestjs/common";
import { EditDocumentDataModule } from "../../infrastructure/database/edit-document/edit-document-data.module";
import { AccessModule } from "../../application/services/access.module";
import { BudgetModule } from "../../application/services/budget.module";
import { StorageModule } from "../../infrastructure/storage/storage.module";
import { V1Service } from "./v1.service";
import { V1ClipsController } from "./v1-clips.controller";
import { V1FilesController } from "./v1-files.controller";
import {
  V1RenderDownloadSigner,
} from "./v1-render-download-signer";
import {
  V1_RENDER_JOB_PUBLISHER,
  BullMqRenderJobPublisher,
} from "./v1-render-publisher";

@Module({
  imports: [EditDocumentDataModule, StorageModule, AccessModule, BudgetModule],
  controllers: [V1ClipsController, V1FilesController],
  providers: [
    V1Service,
    {
      provide: V1_RENDER_JOB_PUBLISHER,
      useClass: BullMqRenderJobPublisher,
    },
    {
      provide: V1RenderDownloadSigner,
      useFactory: () =>
        new V1RenderDownloadSigner(() => {
          const secret = process.env.CLIP_SIGNING_SECRET;
          if (secret === undefined || secret === "") {
            throw new Error("CLIP_SIGNING_SECRET is required for v1 downloads");
          }
          return secret;
        }),
    },
  ],
  exports: [V1Service],
})
export class V1Module {}
