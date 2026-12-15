/**
 * B6 — per-project usage and cost visibility (FR-019).
 *
 *   GET /projects/:projectId/usage   counts, minutes, bytes, estimated cost
 *
 * Session-authenticated (global guard); the service resolves project access
 * first (404 for non-members, view capability). Read-only: usage is
 * informational, never a quota gate — quotas only exist once a billing
 * policy does (PRD FR-019).
 */
import { Controller, Get, Param, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { UsageService } from "../../application/services/usage.service";

type AuthedRequest = Request & { user: { userId: string; email: string } };

@ApiTags("Usage")
@ApiBearerAuth()
@Controller("projects")
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get(":projectId/usage")
  @ApiOperation({ summary: "Usage and estimated cost for one project (FR-019)" })
  async projectUsage(@Req() req: AuthedRequest, @Param("projectId") projectId: string) {
    return this.usage.getProjectUsage(req.user.userId, projectId);
  }
}
