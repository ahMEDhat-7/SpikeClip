import type { OrganizationInvitation, OrganizationMember } from "../entities/organization.entity";

export const ORGANIZATION_INVITATION_REPOSITORY = "ORGANIZATION_INVITATION_REPOSITORY";

export type ResolvableInvitationStatus = "accepted" | "rejected" | "revoked";

export interface AcceptedOrganizationInvitation {
  invitation: OrganizationInvitation;
  member: OrganizationMember;
  wasMember: boolean;
}

export interface OrganizationInvitationRepository {
  create(data: {
    organizationId: string;
    email: string;
    role: string;
    token: string;
    invitedByUserId: string;
    expiresAt: Date;
  }): Promise<OrganizationInvitation>;

  findByToken(token: string): Promise<OrganizationInvitation | null>;
  /** Atomically claim a pending invitation and add the member at most once. */
  accept(id: string, userId: string, fallbackRole: string): Promise<AcceptedOrganizationInvitation | null>;
  findById(id: string): Promise<OrganizationInvitation | null>;
  findPendingByOrganization(organizationId: string): Promise<OrganizationInvitation[]>;
  /** Duplicate guard: one live invitation per (organization, email). */
  findPendingForEmail(organizationId: string, email: string): Promise<OrganizationInvitation | null>;
  resolve(id: string, status: ResolvableInvitationStatus): Promise<OrganizationInvitation | null>;
}
