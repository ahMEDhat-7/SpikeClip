import { BadRequestException, Controller, Get, Post, Delete, Param, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../../infrastructure/auth/better-auth.config";
import { YoutubeService } from "./youtube.service";

const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

@ApiTags("YouTube")
@ApiBearerAuth()
@Controller("youtube")
export class YoutubeController {
  constructor(private readonly youtubeService: YoutubeService) {}

  @Get("status")
  @ApiOperation({ summary: "Get YouTube connection status" })
  getStatus(@Req() req: Request & { user: { userId: string } }) {
    return this.youtubeService.getStatus(req.user.userId);
  }

  @Post("connect")
  @ApiOperation({ summary: "Start incremental Google OAuth consent for YouTube" })
  async connect(@Req() req: Request & { user: { userId: string } }) {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      throw new ServiceUnavailableException("YouTube connection is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
    }
    const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
    const callbackURL = `${frontend.replace(/\/$/, "")}/api/youtube/connect/complete`;
    const result = await auth.api.linkSocialAccount({
      body: {
        provider: "google",
        scopes: YOUTUBE_SCOPES,
        callbackURL,
        errorCallbackURL: `${frontend.replace(/\/$/, "")}/settings/integrations?youtube=error`,
        additionalParams: { access_type: "offline", prompt: "consent" },
      },
      headers: fromNodeHeaders(req.headers),
    });
    if (!result?.url) throw new ServiceUnavailableException("Google did not return an authorization URL. Please retry.");
    return { url: result.url };
  }

  @Get("connect/complete")
  @ApiOperation({ summary: "Complete YouTube connection after Google consent" })
  async completeConnect(
    @Req() req: Request & { user: { userId: string } },
    @Res() res: Response,
  ) {
    const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
    try {
      await this.youtubeService.connect(req.user.userId);
      return res.redirect(302, `${frontend.replace(/\/$/, "")}/settings/integrations?youtube=connected`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Google did not grant the required YouTube permissions.";
      const target = new URL("/settings/integrations", frontend);
      target.searchParams.set("youtube", "error");
      target.searchParams.set("reason", reason.slice(0, 180));
      return res.redirect(302, target.toString());
    }
  }

  @Get("channel")
  @ApiOperation({ summary: "Get YouTube channel overview" })
  getChannel(@Req() req: Request & { user: { userId: string } }) {
    return this.youtubeService.getChannel(req.user.userId);
  }

  @Get("videos")
  @ApiOperation({ summary: "List uploads from the connected YouTube channel" })
  listVideos(@Req() req: Request & { user: { userId: string }; query: { max_results?: string; page_token?: string } }) {
    const maxResults = req.query.max_results ? Number(req.query.max_results) : undefined;
    if (maxResults !== undefined && (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50)) {
      throw new BadRequestException("max_results must be an integer between 1 and 50.");
    }
    return this.youtubeService.listVideos(req.user.userId, {
      maxResults, pageToken: req.query.page_token,
    });
  }

  @Get("videos/:videoId")
  @ApiOperation({ summary: "Get YouTube video details" })
  getVideo(@Req() req: Request & { user: { userId: string } }, @Param("videoId") videoId: string) {
    return this.youtubeService.getVideo(req.user.userId, videoId);
  }

  @Post("sync/:connectionId")
  @ApiOperation({ summary: "Sync YouTube channel data" })
  sync(@Req() req: Request & { user: { userId: string } }, @Param("connectionId") connectionId: string) {
    return this.youtubeService.sync(req.user.userId, connectionId);
  }

  @Delete("disconnect/:connectionId")
  @ApiOperation({ summary: "Disconnect YouTube account" })
  async disconnect(@Req() req: Request & { user: { userId: string } }, @Param("connectionId") connectionId: string) {
    await this.youtubeService.disconnect(req.user.userId, connectionId);
    return { message: "Disconnected successfully" };
  }
}
