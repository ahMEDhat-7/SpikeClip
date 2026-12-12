import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Req,
  Body,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";
import { Request } from "express";
import { SourceService } from "./source.service";

/**
 * Rights assertion body (FR-004). `confirmed` must be a real boolean: a
 * string like `"false"` must never be coerced to a truthy assertion.
 */
class ConfirmRightsDto {
  @IsBoolean()
  confirmed!: boolean;
}

@ApiTags("Sources")
@ApiBearerAuth()
@Controller("projects/:projectId/sources")
export class SourceController {
  constructor(private readonly sourceService: SourceService) {}

  @Get()
  @ApiOperation({ summary: "List sources for a project" })
  async list(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
  ) {
    return this.sourceService.list(req.user.userId, projectId);
  }

  @Post("by-url")
  @ApiOperation({ summary: "Add a YouTube video by URL (uses yt-dlp, no MCP needed)" })
  async addByUrl(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Body() body: { url: string },
  ) {
    return this.sourceService.addByUrl(req.user.userId, projectId, body.url);
  }

  @Post(":videoId")
  @ApiOperation({ summary: "Add a YouTube video as a source" })
  async add(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("videoId") videoId: string,
  ) {
    return this.sourceService.add(req.user.userId, projectId, videoId);
  }

  @Post(":sourceId/confirm-rights")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Confirm rights for a source" })
  async confirmRights(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
    @Body() body: ConfirmRightsDto,
  ) {
    if (!body.confirmed) {
      throw new BadRequestException("Rights confirmation not given");
    }
    return this.sourceService.confirmRights(req.user.userId, projectId, sourceId);
  }

  @Delete(":sourceId")
  @ApiOperation({ summary: "Remove a source" })
  async remove(
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
  ) {
    await this.sourceService.remove(req.user.userId, projectId, sourceId);
    return { message: "Source removed" };
  }
}
