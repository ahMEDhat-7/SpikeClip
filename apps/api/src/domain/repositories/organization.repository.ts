import type { Organization, OrganizationMember } from "../entities/organization.entity";

export const ORGANIZATION_REPOSITORY = "ORGANIZATION_REPOSITORY";

/** An organization as seen by one member: the row plus that member's role. */
export interface OrganizationMembership {
  organization: Organization;
  role: string;
  memberCount: number;
}

export interface OrganizationRepository {
  create(data: { name: string }): Promise<Organization>;
  /** Create the workspace and its first owner in one database transaction. */
  createWithOwner(data: { name: string; userId: string }): Promise<Organization>;
  findById(id: string): Promise<Organization | null>;
  updateName(id: string, name: string): Promise<Organization>;
  /** Cascades to members, invitations and (via SET NULL) detaches projects. */
  delete(id: string): Promise<void>;
  /** Atomically transfer every project and delete its organization. */
  deleteAndTransferProjects(id: string, newOwnerUserId: string): Promise<number>;

  findMembers(organizationId: string): Promise<OrganizationMember[]>;
  findMember(organizationId: string, userId: string): Promise<OrganizationMember | null>;
  addMember(data: { organizationId: string; userId: string; role: string }): Promise<OrganizationMember>;
  updateMemberRole(memberId: string, role: string): Promise<OrganizationMember>;
  /** Lock the organization row and preserve its last-owner invariant atomically. */
  updateMemberRolePreservingOwner(organizationId: string, memberId: string, role: string): Promise<OrganizationMember | null>;
  removeMember(memberId: string): Promise<void>;
  /** Lock the organization row and preserve its last-owner invariant atomically. */
  removeMemberPreservingOwner(organizationId: string, memberId: string): Promise<boolean>;
  countOwners(organizationId: string): Promise<number>;

  /** Every organization the user belongs to, with their role in each. */
  listMembershipsForUser(userId: string): Promise<OrganizationMembership[]>;
  /** Just the IDs — the input to "which projects may this user see". */
  findOrganizationIdsForUser(userId: string): Promise<string[]>;
}
