import { Controller, Get, Post, Param, Query, Req, HttpCode, HttpStatus, BadRequestException } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from "@nestjs/swagger";
import { Request } from "express";
import { OBJECTIVE_PROFILES, type ObjectiveProfileName } from "@spikeclip/shared";
import { ContentMapService } from "./content-map.service";
import { SemanticMomentsService } from "../../application/services/semantic-moments.service";

@ApiTags("Content Maps")
@ApiBearerAuth()
@Controller("projects/:projectId/sources/:sourceId")
export class ContentMapController {
  constructor(
    private readonly contentMapService: ContentMapService,
    private readonly semanticMomentsService: SemanticMomentsService,
  ) {}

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

  @Get("moments")
  @ApiOperation({
    summary: "Discover and rank candidate moments from the transcript (FR-008/FR-009)",
    description:
      "Read-only: returns evidence-backed candidates without persisting them. Returns an empty list when the source has not been transcribed.",
  })
  @ApiQuery({ name: "objective", required: false, enum: Object.keys(OBJECTIVE_PROFILES) })
  async getMoments(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
    @Query("objective") objective?: string,
  ) {
    if (objective !== undefined && !(objective in OBJECTIVE_PROFILES)) {
      throw new BadRequestException(
        `Unknown objective "${objective}"; expected one of ${Object.keys(OBJECTIVE_PROFILES).join(", ")}`,
      );
    }
    // Ownership is enforced first (404, no cross-tenant probing) before any
    // transcript-derived data is read.
    await this.contentMapService.assertAccess(req.user.userId, projectId, sourceId);
    return this.semanticMomentsService.discover(
      sourceId,
      (objective ?? "general") as ObjectiveProfileName,
    );
  }
}
