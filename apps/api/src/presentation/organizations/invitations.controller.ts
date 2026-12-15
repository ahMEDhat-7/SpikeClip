/**
 * B5 — invitation link endpoints (FR-002).
 *
 *   GET  /invitations/:token            what this link is (no token echoed)
 *   POST /invitations/:token/accept     join the organization
 *   POST /invitations/:token/reject     decline
 *
 * The token in the path IS the credential: there is no email delivery
 * provider yet (PRD §16), so the inviter shares `inviteUrl` out of band.
 * All three routes require a session (global guard) — an anonymous visitor
 * cannot even resolve a link, let alone redeem it.
 */
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { OrganizationService } from "../../application/services/organization.service";

type AuthedRequest = Request & { user: { userId: string; email: string } };

@ApiTags("Organization Invitations")
@ApiBearerAuth()
@Controller("invitations")
export class InvitationsController {
  constructor(private readonly service: OrganizationService) {}

  @Get(":token")
  @ApiOperation({ summary: "Resolve an invitation link (organization, role, state)" })
  async resolve(@Req() req: AuthedRequest, @Param("token") token: string) {
    if (typeof token !== "string" || token.length < 16 || token.length > 64) {
      throw new NotFoundException("Invitation not found");
    }
    return this.service.resolveInvitation(req.user.userId, token);
  }

  @Post(":token/accept")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Accept an invitation and join the organization" })
  async accept(@Req() req: AuthedRequest, @Param("token") token: string) {
    if (typeof token !== "string" || token.length < 16 || token.length > 64) {
      throw new NotFoundException("Invitation not found");
    }
    return this.service.acceptInvitation(req.user.userId, token);
  }

  @Post(":token/reject")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject an invitation" })
  async reject(@Req() req: AuthedRequest, @Param("token") token: string) {
    if (typeof token !== "string" || token.length < 16 || token.length > 64) {
      throw new NotFoundException("Invitation not found");
    }
    return this.service.rejectInvitation(req.user.userId, token);
  }
}
