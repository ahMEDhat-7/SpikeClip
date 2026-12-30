import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";
import { YouTubeQuotaGuard } from "./youtube-quota-guard.service";
import { auth } from "../auth/better-auth.config";
import type { YoutubeChannel, YoutubeVideo, YoutubeChannelAnalytics, YoutubeVideoAnalytics, YoutubeVideoRetentionPoint, ListVideosOptions } from "./types";
import type { YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";

const DATA_API = "https://www.googleapis.com/youtube/v3";
const ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2";
const MAX_RESULTS = 50;
const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const YOUTUBE_ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly";

type DataResponse = {
  items?: Array<{
    id?: string | { videoId?: string };
    snippet?: { title?: string; description?: string; thumbnails?: { default?: { url?: string }; medium?: { url?: string } }; publishedAt?: string; channelTitle?: string; tags?: string[]; categoryId?: string; defaultLanguage?: string; resourceId?: { videoId?: string } };
    statistics?: { viewCount?: string; likeCount?: string; commentCount?: string; subscriberCount?: string; videoCount?: string };
    contentDetails?: { duration?: string; relatedPlaylists?: { uploads?: string }; resourceId?: { videoId?: string } };
    status?: { privacyStatus?: string };
  }>;
  nextPageToken?: string;
};
type AnalyticsResponse = { rows?: Array<(string | number)[]> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateYouTubePayload(value: unknown, analytics: boolean): asserts value is DataResponse | AnalyticsResponse {
  if (!isRecord(value)) {
    throw new ServiceUnavailableException("YouTube returned an unreadable response. Please retry later.");
  }
  const collection = analytics ? value.rows : value.items;
  if (collection !== undefined && !Array.isArray(collection)) {
    throw new ServiceUnavailableException("YouTube returned an unexpected response. Please retry later.");
  }
  if (Array.isArray(collection)) {
    const validRows = analytics
      ? collection.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string" || typeof cell === "number"))
      : collection.every((item) => isRecord(item));
    if (!validRows) {
      throw new ServiceUnavailableException("YouTube returned an unexpected response. Please retry later.");
    }
  }
}

function parseMetric(value: string | number | undefined): number {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) {
    throw new ServiceUnavailableException("YouTube returned invalid analytics data. Please retry later.");
  }
  return parsed;
}

@Injectable()
export class YoutubeDirectApiService implements YoutubeStudioProvider {
  private readonly logger = new Logger(YoutubeDirectApiService.name);

  constructor(private readonly prisma: PrismaService, private readonly quota: YouTubeQuotaGuard) {}

  private async getAccount(userId: string, requiredScope = YOUTUBE_SCOPE) {
    const account = await this.prisma.account.findFirst({
      where: { userId, providerId: "google" },
      orderBy: { updatedAt: "desc" },
    });
    if (!account) throw new UnauthorizedException("Connect your Google account with YouTube access to continue.");
    const scopes = (account.scope ?? "").split(/[ ,]+/).filter(Boolean);
    if (!scopes.includes(YOUTUBE_SCOPE) || !scopes.includes(requiredScope)) {
      throw new ForbiddenException(
        requiredScope === YOUTUBE_ANALYTICS_SCOPE
          ? "YouTube Analytics permission is missing. Reconnect your Google account and approve YouTube Analytics read access."
          : "YouTube permission is missing. Reconnect your Google account and approve YouTube read access.",
      );
    }
    return account;
  }

  private async getValidToken(
    userId: string,
    forceRefresh = false,
    requiredScope = YOUTUBE_SCOPE,
  ): Promise<string> {
    const account = await this.getAccount(userId, requiredScope);
    try {
      const result = forceRefresh
        ? await auth.api.refreshToken({ body: { accountId: account.id, userId } })
        : await auth.api.getAccessToken({ body: { accountId: account.id, userId } });
      if (!result?.accessToken) throw new UnauthorizedException("Google did not return an access token. Reconnect YouTube.");
      return result.accessToken;
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException) throw error;
      this.logger.error(`Google token retrieval failed for user ${userId}: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException("Google authorization is temporarily unavailable. Please retry shortly.");
    }
  }

  private async fetchProviderResponse(url: string, accessToken?: string): Promise<Response> {
    try {
      return await fetch(url, {
        ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      this.logger.warn("YouTube request failed before a response was received.");
      throw new ServiceUnavailableException("YouTube is temporarily unavailable. Please retry shortly.");
    }
  }
  private async fetchWithRetry(url: string, method: string, token?: string, userId?: string, requiredScope = YOUTUBE_SCOPE): Promise<Response> {
    let refreshed = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.quota.reserveCall(method);
      let response: Response;
      try {
        response = await this.fetchProviderResponse(url, token);
      } catch (error) {
        if (attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
        continue;
      }
      if (response.status === 401 && userId && !refreshed) {
        token = await this.getValidToken(userId, true, requiredScope);
        refreshed = true;
        continue;
      }
      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
        const retryAfter = response.headers?.get("retry-after");
        const seconds = retryAfter === null || retryAfter === undefined ? NaN : Number(retryAfter);
        const delayMs = Number.isFinite(seconds) && seconds >= 0 ? Math.min(2_000, seconds * 1_000) : 150 * (attempt + 1) + Math.floor(Math.random() * 100);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      return response;
    }
    throw new ServiceUnavailableException("YouTube is temporarily unavailable. Please retry shortly.");
  }
  private async apiGet<T>(userId: string, url: string, method: string): Promise<T> {
    const requiredScope = method.startsWith("youtubeAnalytics.") ? YOUTUBE_ANALYTICS_SCOPE : YOUTUBE_SCOPE;
    const token = await this.getValidToken(userId, false, requiredScope);
    const response = await this.fetchWithRetry(url, method, token, userId, requiredScope);
    if (!response.ok) {
      const body = await response.text();
      let reason = "";
      try { reason = JSON.parse(body)?.error?.errors?.[0]?.reason ?? ""; } catch { /* non-JSON provider response */ }
      if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
        throw new ServiceUnavailableException("YouTube API quota has been reached. Please retry after Google's quota reset.");
      }
      if (response.status === 401 || response.status === 403) {
        throw new ForbiddenException("Google denied this YouTube request. Check the granted permissions and channel access.");
      }
      throw new ServiceUnavailableException(`YouTube API request failed (${response.status}). Please retry shortly.`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ServiceUnavailableException("YouTube returned an unreadable response. Please retry later.");
    }
    const isAnalyticsResponse = method.startsWith("youtubeAnalytics.");
    validateYouTubePayload(payload, isAnalyticsResponse);
    return payload as T;
  }

  async getChannel(userId: string): Promise<YoutubeChannel> {
    const data = await this.apiGet<DataResponse>(userId,
      `${DATA_API}/channels?part=snippet,statistics,contentDetails&mine=true`, "youtube.channels.list");
    const channel = data.items?.[0];
    if (!channel || typeof channel.id !== "string") throw new UnauthorizedException("No YouTube channel is available for this Google account.");
    return {
      id: channel.id, title: channel.snippet?.title ?? "", description: channel.snippet?.description ?? "",
      thumbnailUrl: channel.snippet?.thumbnails?.default?.url ?? "", viewCount: channel.statistics?.viewCount ?? "0",
      subscriberCount: channel.statistics?.subscriberCount ?? "0", videoCount: channel.statistics?.videoCount ?? "0",
    };
  }

  async listVideos(userId: string, options?: ListVideosOptions): Promise<{ items: YoutubeVideo[]; nextPageToken?: string }> {
    const requested = Number(options?.maxResults ?? 10);
    const maxResults = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), MAX_RESULTS) : 10;
    const channelData = await this.apiGet<DataResponse>(userId,
      `${DATA_API}/channels?part=contentDetails&mine=true`, "youtube.channels.list");
    const uploads = channelData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) throw new UnauthorizedException("The connected YouTube channel has no accessible uploads playlist.");
    const params = new URLSearchParams({ part: "snippet,contentDetails,status", playlistId: uploads, maxResults: String(maxResults) });
    if (options?.pageToken) params.set("pageToken", options.pageToken);
    const page = await this.apiGet<DataResponse>(userId, `${DATA_API}/playlistItems?${params}`, "youtube.playlistItems.list");
    const ids = (page.items ?? []).map(item => item.contentDetails?.resourceId?.videoId ?? item.snippet?.resourceId?.videoId).filter((id): id is string => Boolean(id));
    if (!ids.length) return { items: [], nextPageToken: page.nextPageToken };
    const details = await this.apiGet<DataResponse>(userId,
      `${DATA_API}/videos?part=snippet,statistics,contentDetails,status&id=${encodeURIComponent(ids.join(","))}`, "youtube.videos.list");
    const byId = new Map<string, NonNullable<DataResponse["items"]>[number]>((details.items ?? []).map(item => [typeof item.id === "string" ? item.id : item.id?.videoId ?? "", item] as const));
    const items = ids.flatMap(id => {
      const item = byId.get(id);
      return item ? [this.toVideo(item, id)] : [];
    });
    return { items, nextPageToken: page.nextPageToken };
  }

  /** Public metadata lookup for creator-owned and third-party videos. Requires a server-side API key. */
  async getPublicVideo(videoId: string): Promise<YoutubeVideo> {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new BadRequestException("Invalid YouTube video ID.");
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) throw new ServiceUnavailableException("YouTube metadata lookup is not configured. Set YOUTUBE_API_KEY on the API service.");
    const params = new URLSearchParams({ part: "snippet,statistics,contentDetails,status", id: videoId, key: apiKey });
    const response = await this.fetchWithRetry(`${DATA_API}/videos?${params}`, "youtube.videos.list");
    if (!response.ok) {
      const body = await response.text(); let reason = "";
      try { reason = JSON.parse(body)?.error?.errors?.[0]?.reason ?? ""; } catch { /* ignore provider body */ }
      if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") throw new ServiceUnavailableException("YouTube API quota has been reached. Please retry after Google's quota reset.");
      if (response.status === 403) throw new ServiceUnavailableException("YouTube denied public metadata access. Check the API key and YouTube Data API v3 configuration.");
      throw new ServiceUnavailableException(`YouTube metadata request failed (${response.status}). Please retry shortly.`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ServiceUnavailableException("YouTube returned an unreadable response. Please retry later.");
    }
    validateYouTubePayload(payload, false);
    const data = payload as DataResponse;
    const item = data.items?.[0];
    if (!item) throw new NotFoundException("YouTube video not found or unavailable.");
    return this.toVideo(item, videoId);
  }

  async getVideo(userId: string, videoId: string): Promise<YoutubeVideo> {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new BadRequestException("Invalid YouTube video ID.");
    const params = new URLSearchParams({ part: "snippet,statistics,contentDetails,status", id: videoId });
    const data = await this.apiGet<DataResponse>(userId, `${DATA_API}/videos?${params}`, "youtube.videos.list");
    const item = data.items?.[0];
    if (!item) throw new NotFoundException("YouTube video not found or unavailable.");
    return this.toVideo(item, videoId);
  }

  async getChannelAnalytics(userId: string, startDate: string, endDate: string): Promise<YoutubeChannelAnalytics> {
    this.validateDates(startDate, endDate);
    const params = new URLSearchParams({
      ids: "channel==MINE", startDate, endDate,
      metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,subscribersLost",
    });
    const data = await this.apiGet<AnalyticsResponse>(userId, `${ANALYTICS_API}/reports?${params}`, "youtubeAnalytics.reports.query");
    const row = data.rows?.[0];
    return {
      views: parseMetric(row?.[0]), estimatedMinutesWatched: parseMetric(row?.[1]), averageViewDuration: parseMetric(row?.[2]),
      averageViewPercentage: parseMetric(row?.[3]), likes: parseMetric(row?.[4]), comments: parseMetric(row?.[5]),
      shares: parseMetric(row?.[6]), subscribersGained: parseMetric(row?.[7]), subscribersLost: parseMetric(row?.[8]),
    };
  }

  async getVideoAnalytics(userId: string, videoId: string, startDate: string, endDate: string): Promise<YoutubeVideoAnalytics[]> {
    this.validateDates(startDate, endDate);
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new BadRequestException("Invalid YouTube video ID.");
    const params = new URLSearchParams({
      ids: "channel==MINE", startDate, endDate, dimensions: "day",
      metrics: "views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained",
      filters: `video==${videoId}`,
    });
    const data = await this.apiGet<AnalyticsResponse>(userId, `${ANALYTICS_API}/reports?${params}`, "youtubeAnalytics.reports.query");
    return (data.rows ?? []).map(row => ({
      date: String(row[0] ?? ""), views: parseMetric(row[1]), estimatedMinutesWatched: parseMetric(row[2]),
      averageViewDuration: parseMetric(row[3]), likes: parseMetric(row[4]), comments: parseMetric(row[5]),
      shares: parseMetric(row[6]), subscribersGained: parseMetric(row[7]),
    }));
  }

  /** Returns official creator-authorized retention rows when available. Empty rows mean unavailable, not a zero-retention heatmap. */
  async getVideoRetention(userId: string, videoId: string, startDate: string, endDate: string): Promise<YoutubeVideoRetentionPoint[]> {
    this.validateDates(startDate, endDate);
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new BadRequestException("Invalid YouTube video ID.");
    const params = new URLSearchParams({
      ids: "channel==MINE", startDate, endDate,
      dimensions: "elapsedVideoTimeRatio",
      metrics: "audienceWatchRatio,relativeRetentionPerformance",
      filters: `video==${videoId}`,
    });
    const data = await this.apiGet<AnalyticsResponse>(userId, `${ANALYTICS_API}/reports?${params}`, "youtubeAnalytics.reports.query");
    return (data.rows ?? []).map(row => ({
      elapsedVideoTimeRatio: parseMetric(row[0]),
      audienceWatchRatio: parseMetric(row[1]),
      relativeRetentionPerformance: parseMetric(row[2]),
    })).filter(point => Number.isFinite(point.elapsedVideoTimeRatio)
      && Number.isFinite(point.audienceWatchRatio)
      && Number.isFinite(point.relativeRetentionPerformance));
  }

  private validateDates(start: string, end: string): void {
    const valid = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!valid(start) || !valid(end) || start > end) throw new BadRequestException("Analytics dates must be valid YYYY-MM-DD dates with startDate no later than endDate.");
  }

  private toVideo(item: NonNullable<DataResponse["items"]>[number], fallbackId: string): YoutubeVideo {
    return {
      id: typeof item.id === "string" ? item.id : item.id?.videoId ?? fallbackId,
      title: item.snippet?.title ?? "", description: item.snippet?.description ?? "",
      thumbnailUrl: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? "",
      duration: item.contentDetails?.duration ?? "", publishedAt: item.snippet?.publishedAt ?? "", channelTitle: item.snippet?.channelTitle,
      viewCount: item.statistics?.viewCount ?? "0", likeCount: item.statistics?.likeCount ?? "0",
      commentCount: item.statistics?.commentCount ?? "0", privacyStatus: item.status?.privacyStatus ?? "unknown",
      tags: item.snippet?.tags, categoryId: item.snippet?.categoryId, defaultLanguage: item.snippet?.defaultLanguage,
    };
  }
}
