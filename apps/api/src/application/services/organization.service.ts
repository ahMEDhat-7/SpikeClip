import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Inject,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  ChangeMemberRoleSchema,
  CreateOrganizationSchema,
  InviteMemberSchema,
  UpdateOrganizationSchema,
  hasCapability,
  type OrganizationRole,
} from "@spikeclip/shared";
import { parseInput } from "../dto/zod-input";
import {
  ORGANIZATION_REPOSITORY,
  type OrganizationRepository,
} from "../../domain/repositories/organization.repository";
import {
  ORGANIZATION_INVITATION_REPOSITORY,
  type OrganizationInvitationRepository,
} from "../../domain/repositories/organization-invitation.repository";
import { PROJECT_REPOSITORY, type ProjectRepository } from "../../domain/repositories/project.repository";
import { USER_REPOSITORY, type UserRepository } from "../../domain/repositories/user.repository";
import { EMAIL_PROVIDER, type EmailProvider } from "../../infrastructure/email/email-provider.interface";
import type {
  Organization,
  OrganizationMember,
} from "../../domain/entities/organization.entity";
import { AuditService } from "./audit.service";

/**
 * Organizations, membership and invitations (FR-002).
 *
 * Invariants this service is responsible for:
 * - Every mutating call resolves membership server-side first; a non-member
 *   gets 404 (organization IDs are not probeable), a member without the
 *   capability gets 403.
 * - There is always at least one owner (role changes and removals both check).
 * - Deleting an organization transfers its projects to the actor's personal
 *   workspace first — deletion removes the workspace, never the work
 *   (explicit retention behavior required by FR-002).
 * - The invitation token is a credential: it is returned by the create call
 *   (so the inviter can share the link) and by nothing else, ever.
 */

/** Invite links are valid for 7 days (FR-002; no email provider exists yet). */
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface MembershipGrant {
  organization: Organization;
  role: OrganizationRole;
  member: OrganizationMember;
}

@Injectable()
export class OrganizationService {
  private readonly logger = new Logger(OrganizationService.name);

  constructor(
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    @Inject(ORGANIZATION_INVITATION_REPOSITORY)
    private readonly invitationRepo: OrganizationInvitationRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    private readonly audit: AuditService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  // ---------------------------------------------------------------- org CRUD

  async create(userId: string, body: unknown) {
    const { name } = parseInput(CreateOrganizationSchema, body);
    const organization = await this.orgRepo.create({ name });
    await this.orgRepo.addMember({ organizationId: organization.id, userId, role: "owner" });
    this.logger.log(`organization created id=${organization.id} owner=${userId}`);
    await this.audit.record({
      actorUserId: userId,
      organizationId: organization.id,
      action: "organization.created",
      targetType: "organization",
      targetId: organization.id,
      metadata: { name },
    });
    return { ...organization.toRaw(), myRole: "owner" satisfies OrganizationRole, memberCount: 1 };
  }

  async list(userId: string) {
    const memberships = await this.orgRepo.listMembershipsForUser(userId);
    return memberships.map((m) => ({
      ...m.organization.toRaw(),
      myRole: m.role,
      memberCount: m.memberCount,
    }));
  }

  async get(userId: string, organizationId: string) {
    const { organization, role } = await this.requireMembership(organizationId, userId);

    const members = await this.orgRepo.findMembers(organizationId);
    const enriched = await Promise.all(
      members.map(async (m) => {
        const user = await this.userRepo.findById(m.userId);
        return {
          userId: m.userId,
          role: m.role,
          email: user?.email ?? null,
          name: user?.name ?? null,
          joinedAt: m.createdAt,
        };
      }),
    );

    const detail: Record<string, unknown> = {
      ...organization.toRaw(),
      myRole: role,
      members: enriched,
    };

    // Only an inviter-capable member sees the pending invitations, and even
    // they never receive tokens on read — tokens exist exactly once, in the
    // create response.
    if (hasCapability(role, "inviteMembers")) {
      const pending = await this.invitationRepo.findPendingByOrganization(organizationId);
      detail.invitations = pending.map((i) => i.toPublic());
    }
    return detail;
  }

  async update(userId: string, organizationId: string, body: unknown) {
    const { organization, role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "manageOrganization")) {
      throw new ForbiddenException("Your role does not allow managing this organization");
    }
    const { name } = parseInput(UpdateOrganizationSchema, body);
    const updated = await this.orgRepo.updateName(organization.id, name);
    await this.audit.record({
      actorUserId: userId,
      organizationId: organization.id,
      action: "organization.renamed",
      targetType: "organization",
      targetId: organization.id,
      metadata: { name },
    });
    return { ...updated.toRaw(), myRole: role };
  }

  /**
   * FR-002 retention behavior: projects are transferred to the deleting
   * owner's personal workspace BEFORE the row is removed, so nothing is
   * destroyed with the workspace. Members and invitations cascade away.
   */
  async remove(userId: string, organizationId: string) {
    const { organization, role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "deleteOrganization")) {
      throw new ForbiddenException("Only the organization owner can delete it");
    }
    const transferred = await this.projectRepo.transferFromOrganization(organization.id, userId);
    await this.orgRepo.delete(organization.id);
    this.logger.log(
      `organization deleted id=${organization.id} actor=${userId} transferredProjects=${transferred}`,
    );
    // Recorded after the delete succeeded — the row has no FK and outlives
    // the organization it describes.
    await this.audit.record({
      actorUserId: userId,
      organizationId: organization.id,
      action: "organization.deleted",
      targetType: "organization",
      targetId: organization.id,
      metadata: { transferredProjects: transferred },
    });
    return { deleted: true, transferredProjects: transferred };
  }

  // --------------------------------------------------------------- members

  async changeMemberRole(
    userId: string,
    organizationId: string,
    targetUserId: string,
    body: unknown,
  ) {
    const { role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "changeRoles")) {
      throw new ForbiddenException("Only the organization owner can change roles");
    }
    const { role: nextRole } = parseInput(ChangeMemberRoleSchema, body);

    const target = await this.orgRepo.findMember(organizationId, targetUserId);
    if (target === null) throw new NotFoundException("Member not found");

    await this.guardLastOwner(organizationId, target, nextRole);

    const updated = await this.orgRepo.updateMemberRolePreservingOwner(organizationId, target.id, nextRole);
    if (updated === null) {
      throw new ConflictException("An organization must keep at least one owner — promote someone else first");
    }
    this.logger.log(
      `member role changed org=${organizationId} actor=${userId} target=${targetUserId} role=${nextRole}`,
    );
    await this.audit.record({
      actorUserId: userId,
      organizationId,
      action: "organization.member_role_changed",
      targetType: "member",
      targetId: targetUserId,
      metadata: { role: nextRole },
    });
    return { userId: targetUserId, role: updated.role };
  }

  /**
   * Remove a member, or leave the organization yourself. Leaving is open to
   * every role (the last owner cannot leave — transfer or delete first);
   * removing someone else needs `removeMembers`, and an admin may only remove
   * editors and viewers (never another owner or admin).
   */
  async removeMember(userId: string, organizationId: string, targetUserId: string) {
    const { role } = await this.requireMembership(organizationId, userId);
    const target = await this.orgRepo.findMember(organizationId, targetUserId);
    if (target === null) throw new NotFoundException("Member not found");

    const isSelf = targetUserId === userId;
    if (!isSelf) {
      if (!hasCapability(role, "removeMembers")) {
        throw new ForbiddenException("Your role does not allow removing members");
      }
      const targetRole = target.validRole();
      if (role === "admin" && targetRole !== null && targetRole !== "viewer" && targetRole !== "editor") {
        throw new ForbiddenException("An admin cannot remove an owner or another admin");
      }
    }

    await this.guardLastOwner(organizationId, target, null);
    const removed = await this.orgRepo.removeMemberPreservingOwner(organizationId, target.id);
    if (!removed) {
      throw new ConflictException("An organization must keep at least one owner — promote someone else first");
    }
    this.logger.log(
      `member ${isSelf ? "left" : "removed"} org=${organizationId} actor=${userId} target=${targetUserId}`,
    );
    await this.audit.record({
      actorUserId: userId,
      organizationId,
      action: isSelf ? "organization.member_left" : "organization.member_removed",
      targetType: "member",
      targetId: targetUserId,
      metadata: { role: target.role },
    });
    return { removed: true, userId: targetUserId };
  }

  // ----------------------------------------------------------- invitations

  async invite(userId: string, organizationId: string, body: unknown) {
    const { role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "inviteMembers")) {
      throw new ForbiddenException("Your role does not allow inviting members");
    }
    const input = parseInput(InviteMemberSchema, body);

    // Already a member? Say so instead of minting a link that changes nothing.
    const existingUser = await this.userRepo.findByEmail(input.email);
    if (existingUser !== null) {
      const existingMember = await this.orgRepo.findMember(organizationId, existingUser.id);
      if (existingMember !== null) {
        throw new ConflictException("That person is already a member of this organization");
      }
    }

    const duplicate = await this.invitationRepo.findPendingForEmail(organizationId, input.email);
    if (duplicate !== null) {
      throw new ConflictException("A pending invitation already exists for that email");
    }

    const token = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await this.invitationRepo.create({
      organizationId,
      email: input.email,
      role: input.role,
      token,
      invitedByUserId: userId,
      expiresAt,
    });

    const inviteUrl = `${(process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "")}/invite/${token}`;
    this.logger.log(`invitation created org=${organizationId} actor=${userId} email=${input.email}`);
    await this.audit.record({
      actorUserId: userId,
      organizationId,
      action: "organization.invitation_created",
      targetType: "invitation",
      targetId: invitation.id,
      // Deliberately NOT the token: an audit row is readable by admins and
      // must never carry the credential itself.
      metadata: { email: input.email, role: input.role },
    });
    // The token exists in exactly two places: this response and the URL the
    // inviter shares. Reads never return it.
    //
    // Deliver the same URL to the invitee (FR-002). Best-effort by design: the
    // invitation row already exists and the inviter holds the link in this
    // response, so an email outage must never roll the invitation back — the
    // failure is logged for monitoring instead.
    try {
      const org = await this.orgRepo.findById(organizationId);
      const orgName = org?.name ?? "a SpikeClip organization";
      await this.email.send({
        to: input.email,
        subject: `You've been invited to join ${orgName}`,
        text: [
          `You have been invited to join ${orgName} on SpikeClip as ${input.role}.`,
          "",
          `Accept the invitation: ${inviteUrl}`,
          "",
          `The link expires ${expiresAt.toUTCString()}. If you were not expecting this, ignore this email.`,
        ].join("\n"),
      });
    } catch (err: unknown) {
      this.logger.warn(
        `invitation email failed org=${organizationId} email=${input.email} err=${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { invitation: invitation.toPublic(), inviteUrl };
  }

  async listInvitations(userId: string, organizationId: string) {
    const { role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "inviteMembers")) {
      throw new ForbiddenException("Your role does not allow viewing invitations");
    }
    const pending = await this.invitationRepo.findPendingByOrganization(organizationId);
    return pending.map((i) => i.toPublic());
  }

  async revokeInvitation(userId: string, organizationId: string, invitationId: string) {
    const { role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "inviteMembers")) {
      throw new ForbiddenException("Your role does not allow managing invitations");
    }
    const invitation = await this.loadOrgInvitation(organizationId, invitationId);
    if (!invitation.isPending()) {
      throw new ConflictException(`Invitation is already ${invitation.status}`);
    }
    const revoked = await this.invitationRepo.resolve(invitation.id, "revoked");
    await this.audit.record({
      actorUserId: userId,
      organizationId,
      action: "organization.invitation_revoked",
      targetType: "invitation",
      targetId: invitation.id,
      metadata: { email: invitation.email },
    });
    return revoked.toPublic();
  }

  /** Render data for the invite page: what the link is for, and its state. */
  async resolveInvitation(userId: string, token: string) {
    const invitation = await this.loadTokenInvitation(token);
    const organization = await this.orgRepo.findById(invitation.organizationId);
    if (organization === null) throw new NotFoundException("Invitation not found");

    const state = !invitation.isPending()
      ? invitation.status
      : invitation.isExpired()
        ? "expired"
        : "pending";
    return {
      status: state,
      organizationName: organization.name,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      // True when this signed-in user already belongs to the organization.
      isMember: (await this.orgRepo.findMember(organization.id, userId)) !== null,
    };
  }

  /**
   * The token is the credential (there is no email delivery provider, PRD
   * §16): whoever presents it while signed in joins the organization. The
   * row records who that was, so an org owner can audit it.
   */
  async acceptInvitation(userId: string, token: string) {
    const invitation = await this.loadTokenInvitation(token);
    if (!invitation.isPending()) {
      throw new ConflictException(`Invitation is already ${invitation.status}`);
    }
    if (invitation.isExpired()) {
      await this.invitationRepo.resolve(invitation.id, "revoked");
      throw new GoneException("This invitation has expired");
    }

    const organization = await this.orgRepo.findById(invitation.organizationId);
    if (organization === null) throw new NotFoundException("Invitation not found");

    const existing = await this.orgRepo.findMember(organization.id, userId);
    const role: OrganizationRole = existing?.validRole() ?? invitation.validRole() ?? "viewer";
    const member =
      existing ?? (await this.orgRepo.addMember({ organizationId: organization.id, userId, role }));

    // Close the invitation either way. If they were already a member the
    // invitation must not silently change the role they hold — membership is
    // only ever added, never re-roled, by accepting an invite.
    await this.invitationRepo.resolve(invitation.id, "accepted");
    if (existing === null) {
      this.logger.log(`invitation accepted org=${organization.id} user=${userId} role=${role}`);
    }
    await this.audit.record({
      actorUserId: userId,
      organizationId: organization.id,
      action: "organization.invitation_accepted",
      targetType: "invitation",
      targetId: invitation.id,
      metadata: { email: invitation.email, role: member.role, wasMember: existing !== null },
    });

    return { organization: organization.toRaw(), role: member.role, memberCount: await this.countMembers(organization.id) };
  }

  async rejectInvitation(userId: string, token: string) {
    const invitation = await this.loadTokenInvitation(token);
    if (!invitation.isPending()) {
      throw new ConflictException(`Invitation is already ${invitation.status}`);
    }
    const rejected = await this.invitationRepo.resolve(invitation.id, "rejected");
    this.logger.log(`invitation rejected org=${invitation.organizationId} user=${userId}`);
    await this.audit.record({
      actorUserId: userId,
      organizationId: invitation.organizationId,
      action: "organization.invitation_rejected",
      targetType: "invitation",
      targetId: invitation.id,
      metadata: { email: invitation.email },
    });
    return rejected.toPublic();
  }

  /**
   * Organization activity feed (SECURITY-AUTH.md §12). Owner/admin only —
   * `manageOrganization` is the same capability as rename, and members
   * without it get 403 (they already know the organization exists).
   */
  async getAudit(userId: string, organizationId: string, limit?: number) {
    const { role } = await this.requireMembership(organizationId, userId);
    if (!hasCapability(role, "manageOrganization")) {
      throw new ForbiddenException("Your role does not allow viewing organization activity");
    }
    return this.audit.listForOrganization(organizationId, limit);
  }

  // -------------------------------------------------------------- internals

  private async requireMembership(
    organizationId: string,
    userId: string,
  ): Promise<MembershipGrant> {
    const organization = await this.orgRepo.findById(organizationId);
    const member = organization === null ? null : await this.orgRepo.findMember(organizationId, userId);
    const role = member?.validRole() ?? null;
    if (organization === null || member === null || role === null) {
      // 404, not 403: an organization you do not belong to must be
      // indistinguishable from one that does not exist.
      throw new NotFoundException("Organization not found");
    }
    return { organization, role, member };
  }

  /** An organization-scoped invitation must belong to that organization. */
  private async loadOrgInvitation(organizationId: string, invitationId: string) {
    const invitation = await this.invitationRepo.findById(invitationId);
    if (invitation === null || invitation.organizationId !== organizationId) {
      throw new NotFoundException("Invitation not found");
    }
    return invitation;
  }

  private async loadTokenInvitation(token: string) {
    if (typeof token !== "string" || token.length < 16 || token.length > 64) {
      throw new NotFoundException("Invitation not found");
    }
    const invitation = await this.invitationRepo.findByToken(token);
    if (invitation === null) throw new NotFoundException("Invitation not found");
    return invitation;
  }

  /** Demoting or removing the final owner would orphan the organization. */
  private async guardLastOwner(
    organizationId: string,
    target: OrganizationMember,
    nextRole: OrganizationRole | null,
  ): Promise<void> {
    if (target.role !== "owner") return;
    if (nextRole === "owner") return;
    const owners = await this.orgRepo.countOwners(organizationId);
    if (owners <= 1) {
      throw new ConflictException(
        "An organization must keep at least one owner — promote someone else first",
      );
    }
  }

  private async countMembers(organizationId: string): Promise<number> {
    const members = await this.orgRepo.findMembers(organizationId);
    return members.length;
  }
}
