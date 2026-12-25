/**
 * M1-10 — authorized v1 HTTP surface (C-08/C-09/C-15/C-16).
 *
 * Six routes under the global `api` prefix → `/api/v1/...`.
 * Errors are problem+json via the controller-scoped filter (legacy routes
 * keep their existing shape). SSE uses the raw Express response so header
 * control (`no-store`, heartbeat, reconnect) is exact.
 */
import {
  Body,
  Controller,
  Get,
  Headers,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { V1Service } from "./v1.service";
import { CreateEditRequestDto, CreateRenderRequestDto, SeedCaptionsRequestDto } from "./v1-dto";
import { V1ProblemDetailsFilter } from "./v1-problem-details.filter";
import { V1ApiException } from "./v1-exceptions";
import { encodeContentDisposition, isSafeFilename, toSingleString } from "./v1-filename";
import type { RenderJobDto } from "../../domain/repositories/edit-document-records";

const SSE_POLL_MS = 1000;
/** Deployment/test knob; default 15 s, clamped to a conservative floor. */
function sseHeartbeatMs(): number {
  const raw = Number(process.env.V1_SSE_HEARTBEAT_MS);
  return Number.isFinite(raw) && raw >= 100 ? Math.min(raw, 60_000) : 15_000;
}

interface AuthedUser {
  readonly userId: string;
}

function userOf(req: Request): AuthedUser {
  const u = (req as Request & { user?: { userId?: string } }).user;
  if (u === undefined || typeof u.userId !== "string" || u.userId === "") {
    throw new V1ApiException("INTERNAL", "Authenticated user is missing.");
  }
  return { userId: u.userId };
}

@ApiTags("v1 edits & renders")
@ApiBearerAuth()
@Controller("v1/clips")
@UseFilters(V1ProblemDetailsFilter)
export class V1ClipsController {
  private readonly logger = new Logger(V1ClipsController.name);

  constructor(private readonly service: V1Service) {}

  @Post(":clipId/edits")
  @ApiOperation({ summary: "Apply a typed command batch and persist a new edit revision" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiResponse({ status: 201, description: "Revision created" })
  @ApiResponse({ status: 200, description: "Idempotent replay / no-op batch" })
  async createEdits(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Body() body: CreateEditRequestDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.service.createRevision(
      userOf(req),
      clipId,
      body.baseRevision,
      body.commands,
      idempotencyKey ?? null,
    );
    res.status(result.reused ? 200 : 201).json({
      id: result.id,
      revision: result.revision,
      hash: result.hash,
      document: result.document,
    });
  }

  @Post(":clipId/captions/seed")
  @ApiOperation({
    summary: "Generate caption cues from the source transcript and seed them into revision 0",
  })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiResponse({ status: 201, description: "Caption seed revision created" })
  @ApiResponse({ status: 200, description: "Nothing to seed (all cues already present)" })
  async seedCaptions(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Body() body: SeedCaptionsRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.service.seedCaptions(
      userOf(req),
      clipId,
      body.mode ?? "append",
    );
    res.status(result.added > 0 ? 201 : 200).json({
      revision: result.revision,
      added: result.added,
      skipped: result.skipped,
      total: result.total,
      language: result.language,
      document: result.document,
    });
  }

  @Get(":clipId/edits")
  @ApiOperation({ summary: "List stored edit revisions for a clip (newest first)" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiResponse({ status: 200, description: "Revision summaries without documents" })
  async listRevisions(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Res() res: Response,
  ): Promise<void> {
    const rows = await this.service.listRevisions(clipId, userOf(req));
    res.json(
      [...rows]
        .sort((a, b) => b.revision - a.revision)
        .map((row) => ({
          id: row.id,
          revision: row.revision,
          hash: row.hash,
          createdBy: row.createdBy,
          createdAt: row.createdAt,
        })),
    );
  }

  @Get(":clipId/edits/:revision")
  @ApiOperation({ summary: "Read a stored edit revision" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiParam({ name: "revision", description: "Revision number" })
  @ApiResponse({ status: 200, description: "Edit revision" })
  async getEdit(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Param("revision") revision: string,
  ): Promise<Record<string, unknown>> {
    const record = await this.service.getRevision(clipId, Number(revision), userOf(req));
    return { id: record.id, revision: record.revision, hash: record.hash, document: record.document };
  }

  @Post(":clipId/renders")
  @ApiOperation({ summary: "Create (or dedupe to) a render job for a revision" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiResponse({ status: 201, description: "Render job created" })
  @ApiResponse({ status: 200, description: "Deduped render job" })
  async createRender(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Body() body: CreateRenderRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.service.createRenderJob(userOf(req), clipId, body.revision, body.profileId);
    res.status(result.created ? 201 : 200).json(result.dto);
  }

  @Get(":clipId/renders")
  @ApiOperation({ summary: "List render jobs for a clip" })
  @ApiResponse({ status: 200, description: "Render jobs", type: [Object] })
  async listRenders(@Req() req: Request, @Param("clipId") clipId: string): Promise<RenderJobDto[]> {
    return this.service.listRenderJobs(clipId, userOf(req));
  }

  @Get(":clipId/renders/:renderId")
  @ApiOperation({ summary: "Read a render job by id" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiParam({ name: "renderId", description: "Render job id" })
  @ApiResponse({ status: 200, description: "Render job" })
  async getRender(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Param("renderId") renderId: string,
  ): Promise<RenderJobDto> {
    return this.service.getRenderJob(clipId, userOf(req), renderId);
  }

  @Get(":clipId/renders/:renderId/events")
  @ApiOperation({ summary: "Stream render progress (SSE)" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiParam({ name: "renderId", description: "Render job id" })
  @ApiResponse({ status: 200, description: "Event stream" })
  async streamEvents(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Param("renderId") renderId: string,
    @Headers("last-event-id") lastEventId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // Authorize BEFORE opening the stream: a cross-tenant/404 never emits
    // SSE headers (TEST-API-SSE).
    const user = userOf(req);
    const initial = await this.service.renderEventState(clipId, user, renderId);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const send = (event: string, data: unknown): void => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (lastEventId !== undefined) {
      // Reconnect: re-send current state so the client resyncs immediately.
      this.logger.debug(`SSE reconnect renderId=${renderId} lastEventId=${lastEventId}`);
    }
    send("state", initial);

    let lastKey = this.stateKey(initial);
    const poll = setInterval(() => {
      void this.service
        .renderEventState(clipId, user, renderId)
        .then((state) => {
          const key = this.stateKey(state);
          if (key !== lastKey) {
            lastKey = key;
            send("state", state);
          }
        })
        .catch((e: unknown) => {
          this.logger.warn(`SSE poll failed renderId=${renderId}: ${String(e)}`);
        });
    }, SSE_POLL_MS);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, sseHeartbeatMs());

    const cleanup = (): void => {
      clearInterval(poll);
      clearInterval(heartbeat);
    };
    res.on("close", cleanup);
    res.on("error", cleanup);
  }

  @Get(":clipId/renders/:renderId/download")
  @ApiOperation({ summary: "Issue a short-lived signed download URL (302)" })
  @ApiParam({ name: "clipId", description: "Generated clip id" })
  @ApiParam({ name: "renderId", description: "Render job id" })
  @ApiResponse({ status: 302, description: "Redirect to signed file URL" })
  async download(
    @Req() req: Request,
    @Param("clipId") clipId: string,
    @Param("renderId") renderId: string,
    @Query("name") name: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const resolved = await this.service.resolveDownload(clipId, userOf(req), renderId);
    const fileName = toSingleString(name) ?? resolved.displayName;
    if (!isSafeFilename(fileName)) {
      throw new V1ApiException("INVALID_IDENTIFIER", "Filename contains disallowed characters.");
    }
    const signed = this.service.downloadSigner.issue(resolved.renderId, fileName);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Disposition", encodeContentDisposition(fileName));
    res.redirect(302, signed.url);
  }

  private stateKey(s: {
    status: string;
    progress: number | null;
    qaOutcome: string | null;
    errorCode: string | null;
  }): string {
    return `${s.status}:${s.progress ?? "-"}:${s.qaOutcome ?? "-"}:${s.errorCode ?? "-"}`;
  }
}
