import { Module } from "@nestjs/common";
import { JobsController } from "./jobs.controller";
import { CreateJobUseCase } from "../../application/use-cases/create-job.use-case";
import { ExportClipsUseCase } from "../../application/use-cases/export-clips.use-case";
import { JOB_REPOSITORY } from "../../domain/repositories/job.repository";
import { PrismaJobRepository } from "../../infrastructure/database/repositories/prisma-job.repository";
import { YoutubeModule } from "../../infrastructure/youtube/youtube.module";
import { YOUTUBE_STUDIO_PROVIDER } from "../../domain/ports/youtube-studio.provider";
import { QUEUE_SERVICE } from "../../domain/services/queue";
import { BullMQQueueService } from "../../infrastructure/external/queue.service";
import { StorageModule } from "../../infrastructure/storage/storage.module";
import { PrismaModule } from "../../infrastructure/database/prisma.module";
import { AuthModule } from "../../infrastructure/auth/auth.module";
import { ClipsModule } from "../clips/clips.module";

@Module({
  imports: [StorageModule, PrismaModule, AuthModule, ClipsModule, YoutubeModule],
  controllers: [JobsController],
  providers: [
    CreateJobUseCase,
    ExportClipsUseCase,
    { provide: YOUTUBE_STUDIO_PROVIDER, useExisting: YOUTUBE_STUDIO_PROVIDER },
    {
      provide: JOB_REPOSITORY,
      useClass: PrismaJobRepository,
    },
    {
      provide: QUEUE_SERVICE,
      useClass: BullMQQueueService,
    },
  ],
  exports: [CreateJobUseCase, ExportClipsUseCase],
})
export class JobsModule {}
