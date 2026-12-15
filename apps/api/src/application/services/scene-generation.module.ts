import { Module } from "@nestjs/common";
import { SceneGenerationService } from "./scene-generation.service";
import { SemanticMomentsService } from "./semantic-moments.service";
import { ExternalModule } from "../../infrastructure/external/external.module";
import { PrismaProjectSourceRepository } from "../../infrastructure/database/repositories/prisma-project-source.repository";
import { PrismaProjectSceneRepository } from "../../infrastructure/database/repositories/prisma-project-scene.repository";
import { PrismaContentMapRepository } from "../../infrastructure/database/repositories/prisma-content-map.repository";
import { PROJECT_SOURCE_REPOSITORY } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY } from "../../domain/repositories/project-scene.repository";
import { CONTENT_MAP_REPOSITORY } from "../../domain/repositories/content-map.repository";

@Module({
  imports: [ExternalModule],
  providers: [
    SceneGenerationService,
    SemanticMomentsService,
    {
      provide: PROJECT_SOURCE_REPOSITORY,
      useClass: PrismaProjectSourceRepository,
    },
    {
      provide: PROJECT_SCENE_REPOSITORY,
      useClass: PrismaProjectSceneRepository,
    },
    {
      provide: CONTENT_MAP_REPOSITORY,
      useClass: PrismaContentMapRepository,
    },
  ],
  exports: [SceneGenerationService, SemanticMomentsService],
})
export class SceneGenerationModule {}
