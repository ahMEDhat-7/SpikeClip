import type { YoutubeChannel, YoutubeVideo, YoutubeChannelAnalytics, YoutubeVideoAnalytics, YoutubeVideoRetentionPoint, ListVideosOptions } from "../../infrastructure/youtube/types";

export const YOUTUBE_STUDIO_PROVIDER = "YOUTUBE_STUDIO_PROVIDER";

export interface YoutubeStudioProvider {
  getChannel(userId: string): Promise<YoutubeChannel>;
  listVideos(userId: string, options?: ListVideosOptions): Promise<{ items: YoutubeVideo[]; nextPageToken?: string }>;
  getVideo(userId: string, videoId: string): Promise<YoutubeVideo>;
  getPublicVideo(videoId: string): Promise<YoutubeVideo>;
  getChannelAnalytics(userId: string, startDate: string, endDate: string): Promise<YoutubeChannelAnalytics>;
  getVideoAnalytics(userId: string, videoId: string, startDate: string, endDate: string): Promise<YoutubeVideoAnalytics[]>;
  getVideoRetention(userId: string, videoId: string, startDate: string, endDate: string): Promise<YoutubeVideoRetentionPoint[]>;
}
