import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { RedisService } from "../redis/redis.service";

const DEFAULT_DAILY_QUOTA_LIMIT = 10_000;
const QUOTA_COSTS: Record<string, number> = {
  "youtube.channels.list": 1,
  "youtube.search.list": 100,
  "youtube.videos.list": 1,
  "youtube.playlistItems.list": 1,
  "youtubeAnalytics.reports.query": 1,
};

function pacificQuotaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

@Injectable()
export class YouTubeQuotaGuard {
  private readonly logger = new Logger(YouTubeQuotaGuard.name);
  private readonly dailyLimit: number;

  constructor(private readonly redis: RedisService) {
    const configured = Number.parseInt(process.env.YOUTUBE_DAILY_QUOTA_LIMIT || String(DEFAULT_DAILY_QUOTA_LIMIT), 10);
    this.dailyLimit = Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULT_DAILY_QUOTA_LIMIT;
  }

  private key(): string {
    // YouTube's daily quota resets at midnight US Pacific time, not UTC.
    return `spikeclip:youtube:quota:${pacificQuotaDate()}`;
  }

  async reserveCall(apiMethod: string): Promise<void> {
    const cost = QUOTA_COSTS[apiMethod] ?? 1;
    let reservation: { allowed: boolean; used: number };
    try {
      // 48h TTL safely spans DST changes and makes stale date buckets self-cleaning.
      reservation = await this.redis.reserveCounter(this.key(), cost, this.dailyLimit, 48 * 60 * 60);
    } catch (error) {
      this.logger.error(`Shared YouTube quota store unavailable: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException("YouTube requests are temporarily unavailable because shared quota protection is offline. Please retry shortly.");
    }
    if (!reservation.allowed) {
      throw new ServiceUnavailableException(
        `YouTube API daily quota is exhausted (${reservation.used}/${this.dailyLimit} units). Please retry after midnight US Pacific time.`,
      );
    }
    if (reservation.used >= this.dailyLimit * 0.9) {
      this.logger.warn(`YouTube quota at ${Math.round((reservation.used / this.dailyLimit) * 100)}% (${reservation.used}/${this.dailyLimit})`);
    }
  }

  async getUsage(): Promise<{ used: number; limit: number; remaining: number; date: string }> {
    try {
      const used = await this.redis.getCounter(this.key());
      return { used, limit: this.dailyLimit, remaining: Math.max(0, this.dailyLimit - used), date: pacificQuotaDate() };
    } catch (error) {
      this.logger.error(`Could not read shared YouTube quota: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException("YouTube quota status is temporarily unavailable.");
    }
  }
}
