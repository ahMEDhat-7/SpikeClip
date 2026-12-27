import { Module } from "@nestjs/common";
import { SceneGenerationService } from "./scene-generation.service";
import { SemanticMomentsService } from "./semantic-moments.service";
import { YoutubeModule } from "../../infrastructure/youtube/youtube.module";
import { YoutubeDirectApiService } from "../../infrastructure/youtube/youtube-direct-api.service";
import { YouTubeQuotaGuard } from "../../infrastructure/youtube/youtube-quota-guard.service";
import { YOUTUBE_STUDIO_PROVIDER } from "../../domain/ports/youtube-studio.provider";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { RedisService } from "../../infrastructure/redis/redis.service";
import { PrismaProjectSourceRepository } from "../../infrastructure/database/repositories/prisma-project-source.repository";
import { PrismaProjectSceneRepository } from "../../infrastructure/database/repositories/prisma-project-scene.repository";
import { PrismaContentMapRepository } from "../../infrastructure/database/repositories/prisma-content-map.repository";
import { PROJECT_SOURCE_REPOSITORY } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY } from "../../domain/repositories/project-scene.repository";
import { CONTENT_MAP_REPOSITORY } from "../../domain/repositories/content-map.repository";

@Module({
  imports: [YoutubeModule],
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

/**
 * B4 — worker-context composition factory.
 *
 * The BullMQ scene-generation worker (and the pipeline's scene-generation
 * stage) run OUTSIDE the Nest DI container, so they build the exact same
 * service graph using the official YouTube Data API for metadata and the
 * duration/transcript discovery fallback. Public metadata is not retention data.
 */
export function createSceneGenerationServiceForWorker(
  prisma: PrismaService,
  redis: RedisService,
): SceneGenerationService {
  return new SceneGenerationService(
    new PrismaProjectSourceRepository(prisma),
    new PrismaProjectSceneRepository(prisma),
    new YoutubeDirectApiService(prisma, new YouTubeQuotaGuard(redis)),
    new SemanticMomentsService(new PrismaContentMapRepository(prisma)),
  );
}
