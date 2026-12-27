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
  UseInterceptors,
  UploadedFile,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { IsBoolean } from "class-validator";
import { Request } from "express";
import { SourceService } from "./source.service";

interface UploadedVideoFile {
  path: string;
  size: number;
  mimetype: string;
  originalname: string;
}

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
  @ApiOperation({ summary: "Add a YouTube video by URL using official YouTube metadata APIs" })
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


  @Post(":sourceId/media")
  @ApiConsumes("multipart/form-data")
  @ApiOperation({
    summary: "Upload authorized source media",
    description: "Upload the original video file after confirming processing rights. YouTube APIs provide metadata and creator analytics, not downloadable video streams. Maximum file size: 2 GiB.",
  })
  @UseInterceptors(FileInterceptor("file", {
    dest: "/tmp/spikeclip-source-uploads",
    limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 1 },
  }))
  async uploadMedia(
    @UploadedFile() file: UploadedVideoFile | undefined,
    @Req() req: Request & { user: { userId: string } },
    @Param("projectId") projectId: string,
    @Param("sourceId") sourceId: string,
  ) {
    if (!file) throw new BadRequestException("Upload a video file in the 'file' field.");
    return this.sourceService.uploadAuthorizedMedia(req.user.userId, projectId, sourceId, file);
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
