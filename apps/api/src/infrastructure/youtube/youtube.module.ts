import { Module } from "@nestjs/common";
import { YoutubeDirectApiService } from "./youtube-direct-api.service";
import { YouTubeQuotaGuard } from "./youtube-quota-guard.service";
import { YOUTUBE_STUDIO_PROVIDER } from "../../domain/ports/youtube-studio.provider";
import { RedisModule } from "../redis/redis.module";

@Module({
  imports: [RedisModule],
  providers: [
    YouTubeQuotaGuard,
    {
      provide: YOUTUBE_STUDIO_PROVIDER,
      useClass: YoutubeDirectApiService,
    },
  ],
  exports: [YOUTUBE_STUDIO_PROVIDER, YouTubeQuotaGuard],
})
export class YoutubeModule {}
