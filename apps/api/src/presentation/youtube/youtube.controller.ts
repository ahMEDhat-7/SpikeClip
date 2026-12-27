import { BadRequestException, Controller, Get, Post, Delete, Param, Req, Res } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { Request, Response } from "express";
import { YoutubeService } from "./youtube.service";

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

  @Get("connect/complete")
  @ApiOperation({ summary: "Complete YouTube connection after Google consent" })
  async completeConnect(
    @Req() req: Request & { user: { userId: string } },
    @Res() res: Response,
  ) {
    const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
    try {
      await this.youtubeService.connect(req.user.userId);
      return res.redirect(302, `${frontend.replace(/\/$/, "")}/projects?youtube=connected`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Google did not grant the required YouTube permissions.";
      const target = new URL("/projects", frontend);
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
