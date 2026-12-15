/**
 * B5 — organizations, membership and invitations API (FR-002).
 *
 *   POST   /organizations                                  create (creator = owner)
 *   GET    /organizations                                  organizations I belong to
 *   GET    /organizations/:organizationId                  detail (members; invites for admins)
 *   PATCH  /organizations/:organizationId                  rename (manageOrganization)
 *   DELETE /organizations/:organizationId                  delete + transfer projects (owner)
 *   POST   /organizations/:orgId/members/invitations       invite -> inviteUrl (inviteMembers)
 *   GET    /organizations/:orgId/members/invitations       pending invites, never tokens
 *   DELETE /organizations/:orgId/members/invitations/:id   revoke (inviteMembers)
 *   PATCH  /organizations/:orgId/members/:userId           change role (owner)
 *   DELETE /organizations/:orgId/members/:userId           remove member / leave
 *   GET    /organizations/:orgId/audit                     activity feed (owner/admin, B6)
 *
 * Every route is session-authenticated (global BetterAuthGuard) and every
 * service call re-resolves membership server-side: non-members get 404
 * (IDs are not probeable), members without the capability get 403.
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { OrganizationService } from "../../application/services/organization.service";

type AuthedRequest = Request & { user: { userId: string; email: string } };

@ApiTags("Organizations")
@ApiBearerAuth()
@Controller("organizations")
export class OrganizationsController {
  constructor(private readonly service: OrganizationService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Create an organization; the creator becomes its owner (FR-002)" })
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.service.create(req.user.userId, body);
  }

  @Get()
  @ApiOperation({ summary: "List the organizations I belong to, with my role" })
  async list(@Req() req: AuthedRequest) {
    return this.service.list(req.user.userId);
  }

  @Get(":organizationId")
  @ApiOperation({ summary: "Organization detail: members, my role, pending invitations" })
  async get(@Req() req: AuthedRequest, @Param("organizationId") organizationId: string) {
    return this.service.get(req.user.userId, organizationId);
  }

  @Patch(":organizationId")
  @ApiOperation({ summary: "Rename an organization (owner/admin)" })
  async update(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Body() body: unknown,
  ) {
    return this.service.update(req.user.userId, organizationId, body);
  }

  @Delete(":organizationId")
  @ApiOperation({
    summary: "Delete an organization (owner); its projects are transferred, not deleted",
  })
  async remove(@Req() req: AuthedRequest, @Param("organizationId") organizationId: string) {
    return this.service.remove(req.user.userId, organizationId);
  }

  @Get(":organizationId/audit")
  @ApiOperation({ summary: "Organization activity feed — owner/admin only (B6, SECURITY-AUTH §12)" })
  async audit(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Query("limit") limit?: string,
  ) {
    // The service clamps the limit; a garbage value degrades to the default
    // rather than a 400 (the feed is a read, not an operation to reject).
    const parsed = limit === undefined ? undefined : Number(limit);
    return this.service.getAudit(
      req.user.userId,
      organizationId,
      Number.isFinite(parsed) ? parsed : undefined,
    );
  }

  @Post(":organizationId/members/invitations")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Invite by email; returns the shareable invite link once" })
  async invite(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Body() body: unknown,
  ) {
    return this.service.invite(req.user.userId, organizationId, body);
  }

  @Get(":organizationId/members/invitations")
  @ApiOperation({ summary: "Pending invitations (never includes tokens)" })
  async listInvitations(@Req() req: AuthedRequest, @Param("organizationId") organizationId: string) {
    return this.service.listInvitations(req.user.userId, organizationId);
  }

  @Delete(":organizationId/members/invitations/:invitationId")
  @ApiOperation({ summary: "Revoke a pending invitation" })
  async revokeInvitation(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Param("invitationId") invitationId: string,
  ) {
    return this.service.revokeInvitation(req.user.userId, organizationId, invitationId);
  }

  @Patch(":organizationId/members/:userId")
  @ApiOperation({ summary: "Change a member's role (owner only)" })
  async changeMemberRole(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Param("userId") userId: string,
    @Body() body: unknown,
  ) {
    return this.service.changeMemberRole(req.user.userId, organizationId, userId, body);
  }

  @Delete(":organizationId/members/:userId")
  @ApiOperation({ summary: "Remove a member — or leave the organization yourself" })
  async removeMember(
    @Req() req: AuthedRequest,
    @Param("organizationId") organizationId: string,
    @Param("userId") userId: string,
  ) {
    return this.service.removeMember(req.user.userId, organizationId, userId);
  }
}
