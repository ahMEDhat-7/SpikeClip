import { Module } from "@nestjs/common";
import { ProjectController } from "./project.controller";
import { SourceController } from "./source.controller";
import { SceneController } from "./scene.controller";
import { ClipController } from "./clip.controller";
import { ContentMapController } from "./content-map.controller";
import { ProjectService } from "./project.service";
import { SourceService } from "./source.service";
import { SceneService } from "./scene.service";
import { ClipService } from "./clip.service";
import { ContentMapService } from "./content-map.service";
import { UsageController } from "./usage.controller";
import { UsageService } from "../../application/services/usage.service";
import { PipelineRunController } from "./pipeline-run.controller";
import { PipelineRunService } from "./pipeline-run.service";
import { PrismaProjectRepository } from "../../infrastructure/database/repositories/prisma-project.repository";
import { PrismaProjectSourceRepository } from "../../infrastructure/database/repositories/prisma-project-source.repository";
import { PrismaProjectSceneRepository } from "../../infrastructure/database/repositories/prisma-project-scene.repository";
import { PrismaGeneratedClipRepository } from "../../infrastructure/database/repositories/prisma-generated-clip.repository";
import { PrismaYoutubeConnectionRepository } from "../../infrastructure/database/repositories/prisma-youtube-connection.repository";
import { PROJECT_REPOSITORY } from "../../domain/repositories/project.repository";
import { PROJECT_SOURCE_REPOSITORY } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY } from "../../domain/repositories/project-scene.repository";
import { GENERATED_CLIP_REPOSITORY } from "../../domain/repositories/generated-clip.repository";
import { YOUTUBE_CONNECTION_REPOSITORY } from "../../domain/repositories/youtube-connection.repository";
import { YoutubeModule } from "../../infrastructure/youtube/youtube.module";
import { ExternalModule } from "../../infrastructure/external/external.module";
import { StorageModule } from "../../infrastructure/storage/storage.module";
import { SceneGenerationModule } from "../../application/services/scene-generation.module";
import { ProjectExportModule } from "../../application/services/project-export.module";
import { AccessModule } from "../../application/services/access.module";
import { AuditModule } from "../../application/services/audit.module";
import { BudgetModule } from "../../application/services/budget.module";

@Module({
  imports: [
    YoutubeModule,
    SceneGenerationModule,
    ProjectExportModule,
    ExternalModule,
    StorageModule,
    // Provides ProjectAccessService — the one project authorization rule.
    AccessModule,
    // Provides AuditService (rights-confirmation + project-deletion events).
    AuditModule,
    // Provides BudgetService — the PRD §16 fail-closed monthly cost cap.
    BudgetModule,
  ],
  controllers: [
    ProjectController,
    SourceController,
    SceneController,
    ClipController,
    ContentMapController,
    UsageController,
    PipelineRunController,
  ],
  providers: [
    ProjectService,
    SourceService,
    SceneService,
    ClipService,
    ContentMapService,
    UsageService,
    PipelineRunService,
    { provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository },
    { provide: PROJECT_SOURCE_REPOSITORY, useClass: PrismaProjectSourceRepository },
    { provide: PROJECT_SCENE_REPOSITORY, useClass: PrismaProjectSceneRepository },
    { provide: GENERATED_CLIP_REPOSITORY, useClass: PrismaGeneratedClipRepository },
    { provide: YOUTUBE_CONNECTION_REPOSITORY, useClass: PrismaYoutubeConnectionRepository },
  ],
  exports: [ProjectService, SourceService, SceneService, ClipService],
})
export class ProjectsModule {}
