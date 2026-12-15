import { Controller, Get, Post, Param, Req, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { Request } from "express";
import { ContentMapService } from "./content-map.service";

@ApiTags("Content Maps")
@ApiBearerAuth()
@Controller("projects/:projectId/sources/:sourceId")
export class ContentMapController {
  constructor(private readonly contentMapService: ContentMapService) {}

  @Post("transcribe")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Queue Stage 04 transcription for a source (202, async)" })
  async requestTranscription(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
  ) {
    return this.contentMapService.requestTranscription(req.user.userId, projectId, sourceId);
  }

  @Get("content-map")
  @ApiOperation({ summary: "Get the latest ContentMap (transcript + provenance) for a source" })
  async getContentMap(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
  ) {
    return this.contentMapService.getContentMap(req.user.userId, projectId, sourceId);
  }
}
