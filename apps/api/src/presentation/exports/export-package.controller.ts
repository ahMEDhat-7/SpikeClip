/**
 * B4 — export package API (FR-017).
 *
 *   POST   /projects/:projectId/exports                 create + queue (201)
 *   GET    /projects/:projectId/exports                 list (newest first)
 *   GET    /projects/:projectId/exports/:exportId       detail (incl. manifest)
 *   POST   /projects/:projectId/exports/:exportId/download   short-lived signed URL
 *   GET    /projects/:projectId/exports/:exportId/file?expires=&sig=&name=  stream
 *
 * Every session route resolves the owning project and checks `project.userId`
 * (404, no cross-tenant probing). The file route is the only unauthenticated
 * one: access is granted solely by the HMAC over `export:<id>:expires`, which
 * is verified before any storage lookup or byte streaming. Packaging itself
 * runs in the export-package worker — never in the request lifecycle.
 */
import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Req,
  Res,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { STORAGE_SERVICE, type StorageService } from "../../infrastructure/storage/storage.interface";
import { Public } from "../../infrastructure/auth/public.decorator";
import { encodeContentDisposition, isSafeFilename, toSingleString } from "../v1/v1-filename";
import { ExportPackageService } from "../../application/services/export-package.service";

type AuthedRequest = Request & { user: { userId: string } };

@ApiTags("Export Packages")
@ApiBearerAuth()
@Controller("projects/:projectId/exports")
export class ExportPackageController {
  private readonly logger = new Logger(ExportPackageController.name);

  constructor(
    private readonly service: ExportPackageService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Create an export package of QA-validated renders (FR-017)" })
  async create(@Req() req: AuthedRequest, @Param("projectId") projectId: string) {
    return this.service.create(req.user.userId, projectId);
  }

  @Get()
  @ApiOperation({ summary: "List export packages for a project (newest first)" })
  async list(@Req() req: AuthedRequest, @Param("projectId") projectId: string) {
    return this.service.list(req.user.userId, projectId);
  }

  @Get(":exportId")
  @ApiOperation({ summary: "Get one export package, including its manifest" })
  async getOne(@Req() req: AuthedRequest, @Param("exportId") exportId: string) {
    return this.service.get(req.user.userId, exportId);
  }

  @Post(":exportId/download")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Issue a short-lived signed download URL for a finished package" })
  async download(@Req() req: AuthedRequest, @Param("exportId") exportId: string) {
    return this.service.issueDownload(req.user.userId, exportId);
  }

  @Public()
  @Get(":exportId/file")
  @ApiOperation({ summary: "Stream a package by signature (no session; expires + sig required)" })
  async file(
    @Param("projectId") projectId: string,
    @Param("exportId") exportId: string,
    @Query("expires") expires: string | undefined,
    @Query("sig") sig: string | undefined,
    @Query("name") name: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const target = await this.service.resolveFile(projectId, exportId, expires, sig);

    const fileName = toSingleString(name) ?? target.filename;
    if (!isSafeFilename(fileName)) {
      res.status(HttpStatus.BAD_REQUEST).end();
      return;
    }

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", encodeContentDisposition(fileName));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");

    const stream = await this.storage.createReadStream(target.storageKey);
    stream.on("error", (e: Error) => {
      this.logger.error(`export file stream error exportId=${exportId}: ${e.message}`);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(e);
    });
    stream.pipe(res);
  }
}
