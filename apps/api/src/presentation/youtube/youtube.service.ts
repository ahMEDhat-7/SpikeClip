import { Injectable, Inject, Logger, NotFoundException, BadRequestException, ConflictException } from "@nestjs/common";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { YOUTUBE_CONNECTION_REPOSITORY, type YoutubeConnectionRepository } from "../../domain/repositories/youtube-connection.repository";
import type { YoutubeChannel, YoutubeVideo, ListVideosOptions } from "../../infrastructure/youtube/types";

@Injectable()
export class YoutubeService {
  private readonly logger = new Logger(YoutubeService.name);

  constructor(
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtubeProvider: YoutubeStudioProvider,
    @Inject(YOUTUBE_CONNECTION_REPOSITORY) private readonly connectionRepo: YoutubeConnectionRepository,
  ) {}

  async getStatus(userId: string) {
    const connections = await this.connectionRepo.findByUserId(userId);
    return {
      connected: connections.some(connection => connection.isActive()),
      connections: connections.map(connection => ({
        id: connection.id, channelId: connection.channelId, channelTitle: connection.channelTitle,
        status: connection.status, lastSyncedAt: connection.lastSyncedAt,
      })),
    };
  }

  async connect(userId: string): Promise<{ connectionId: string; channel: YoutubeChannel }> {
    const channel = await this.youtubeProvider.getChannel(userId);
    const existing = await this.connectionRepo.findByUserIdAndChannelId(userId, channel.id);
    if (existing) {
      const updated = existing.isActive() ? existing : await this.connectionRepo.update(existing.id, {
        status: "active", channelTitle: channel.title, channelThumbnail: channel.thumbnailUrl,
        lastSyncedAt: new Date(),
      });
      return { connectionId: updated.id, channel };
    }
    const connection = await this.connectionRepo.create({
      userId, channelId: channel.id, channelTitle: channel.title, channelThumbnail: channel.thumbnailUrl,
    });
    return { connectionId: connection.id, channel };
  }

  async getChannel(userId: string, connectionId?: string): Promise<YoutubeChannel> {
    const connection = await this.resolveConnection(userId, connectionId);
    const channel = await this.youtubeProvider.getChannel(userId);
    if (channel.id !== connection.channelId) {
      throw new ConflictException("The linked Google account no longer matches this YouTube channel. Reconnect the intended channel.");
    }
    return channel;
  }

  async listVideos(userId: string, options?: ListVideosOptions, connectionId?: string): Promise<{ items: YoutubeVideo[]; nextPageToken?: string }> {
    const connection = await this.resolveConnection(userId, connectionId);
    const channel = await this.youtubeProvider.getChannel(userId);
    if (channel.id !== connection.channelId) throw new ConflictException("The connected YouTube channel changed. Reconnect it before browsing uploads.");
    return this.youtubeProvider.listVideos(userId, options);
  }

  async getVideo(userId: string, videoId: string, connectionId?: string): Promise<YoutubeVideo> {
    await this.resolveConnection(userId, connectionId);
    return this.youtubeProvider.getVideo(userId, videoId);
  }

  async sync(userId: string, connectionId: string): Promise<{ synced: boolean }> {
    const connection = await this.connectionRepo.findById(connectionId);
    if (!connection || connection.userId !== userId) throw new NotFoundException("Connection not found");
    const channel = await this.youtubeProvider.getChannel(userId);
    if (channel.id !== connection.channelId) throw new ConflictException("The Google account is linked to a different YouTube channel.");
    await this.connectionRepo.update(connectionId, {
      channelTitle: channel.title, channelThumbnail: channel.thumbnailUrl, lastSyncedAt: new Date(),
    });
    return { synced: true };
  }

  async disconnect(userId: string, connectionId: string): Promise<void> {
    const connection = await this.connectionRepo.findById(connectionId);
    if (!connection || connection.userId !== userId) throw new NotFoundException("Connection not found");
    await this.connectionRepo.update(connectionId, { status: "revoked" });
  }

  private async resolveConnection(userId: string, connectionId?: string) {
    if (connectionId) {
      const connection = await this.connectionRepo.findById(connectionId);
      if (!connection || connection.userId !== userId || !connection.isActive()) throw new NotFoundException("Active YouTube connection not found");
      return connection;
    }
    const connections = await this.connectionRepo.findByUserId(userId);
    const active = connections.find(connection => connection.isActive());
    if (!active) throw new NotFoundException("No active YouTube connection. Connect your channel first.");
    return active;
  }
}
