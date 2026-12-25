/**
 * M1-10 — public signed file-serving target (C-15/TECH-11).
 *
 * `GET /api/v1/renders/:renderId/file?expires=&sig=&name?`
 *
 * No session required: access is granted solely by the HMAC over
 * `renderId:expires` issued by the authorized download route. Signature
 * verification runs before any storage lookup or byte streaming.
 * Filename encoding is a pure function (RFC 5987 + ASCII fallback).
 */
import { Controller, Get, Inject, Logger, Param, Query, Res, UseFilters } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { HttpException, HttpStatus } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "../../infrastructure/auth/public.decorator";
import { STORAGE_SERVICE, type StorageService } from "../../infrastructure/storage/storage.interface";
import { V1Service } from "./v1.service";
import { V1ProblemDetailsFilter } from "./v1-problem-details.filter";
import { V1ApiException } from "./v1-exceptions";
import { encodeContentDisposition, isSafeFilename, toSingleString } from "./v1-filename";

@ApiTags("v1 files")
@Controller("v1/renders")
@UseFilters(V1ProblemDetailsFilter)
export class V1FilesController {
  private readonly logger = new Logger(V1FilesController.name);

  constructor(
    private readonly service: V1Service,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  @Get(":renderId/file")
  @Public()
  @ApiOperation({ summary: "Serve a signed render file (no session required)" })
  @ApiParam({ name: "renderId", description: "Render job id" })
  async serveFile(
    @Param("renderId") renderId: string,
    @Query("expires") expires: string | undefined,
    @Query("sig") sig: string | undefined,
    @Query("name") name: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const signer = this.service.downloadSigner;
    const verdict = signer.verify(renderId, expires, sig);
    if (!verdict.ok) {
      if (verdict.kind === "expired") {
        throw new V1ApiException("DOWNLOAD_URL_EXPIRED", "The signed download URL has expired.");
      }
      throw new HttpException("Invalid download signature", HttpStatus.FORBIDDEN);
    }

    const fileName = toSingleString(name) ?? "download.bin";
    if (!isSafeFilename(fileName)) {
      throw new V1ApiException("INVALID_IDENTIFIER", "Filename contains disallowed characters.");
    }

    const file = await this.service.findRenderForFile(renderId);
    if (file === null) {
      throw new HttpException("Render file not found", HttpStatus.NOT_FOUND);
    }

    res.setHeader("Content-Type", file.contentType || "application/octet-stream");
    res.setHeader("Content-Disposition", encodeContentDisposition(fileName));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");

    const stream = await this.storage.createReadStream(file.storageKey);
    stream.on("error", (e: Error) => {
      this.logger.error(`v1 file stream error renderId=${renderId}: ${e.message}`);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(e);
    });
    stream.pipe(res);
  }
}
