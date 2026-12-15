import { isOrganizationRole, type OrganizationRole } from "@spikeclip/shared";

/**
 * Organization domain entities (FR-002, DOMAIN-MODEL.md §2).
 *
 * Roles and statuses are stored as strings (this schema uses strings for
 * every closed set), so reads go through `isOrganizationRole` before they are
 * used in an authorization decision: a corrupt or unknown role degrades to
 * "no authority", never to a cast.
 */

export interface OrganizationData {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export class Organization {
  constructor(private readonly data: OrganizationData) {}

  get id(): string { return this.data.id; }
  get name(): string { return this.data.name; }
  get createdAt(): Date { return this.data.createdAt; }
  get updatedAt(): Date { return this.data.updatedAt; }

  toRaw(): OrganizationData { return { ...this.data }; }
}

export function createOrganization(data: OrganizationData): Organization {
  return new Organization(data);
}

export interface OrganizationMemberData {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
}

export class OrganizationMember {
  constructor(private readonly data: OrganizationMemberData) {}

  get id(): string { return this.data.id; }
  get organizationId(): string { return this.data.organizationId; }
  get userId(): string { return this.data.userId; }
  get role(): string { return this.data.role; }
  get createdAt(): Date { return this.data.createdAt; }
  get updatedAt(): Date { return this.data.updatedAt; }

  /** The role only if it is one of the four documented ones; null otherwise. */
  validRole(): OrganizationRole | null {
    return isOrganizationRole(this.data.role) ? this.data.role : null;
  }

  toRaw(): OrganizationMemberData { return { ...this.data }; }
}

export function createOrganizationMember(data: OrganizationMemberData): OrganizationMember {
  return new OrganizationMember(data);
}

export type OrganizationInvitationStatus = "pending" | "accepted" | "rejected" | "revoked";

export interface OrganizationInvitationData {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  token: string;
  status: string;
  invitedByUserId: string;
  expiresAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class OrganizationInvitation {
  constructor(private readonly data: OrganizationInvitationData) {}

  get id(): string { return this.data.id; }
  get organizationId(): string { return this.data.organizationId; }
  get email(): string { return this.data.email; }
  get role(): string { return this.data.role; }
  get token(): string { return this.data.token; }
  get status(): string { return this.data.status; }
  get invitedByUserId(): string { return this.data.invitedByUserId; }
  get expiresAt(): Date { return this.data.expiresAt; }
  get resolvedAt(): Date | null { return this.data.resolvedAt; }
  get createdAt(): Date { return this.data.createdAt; }
  get updatedAt(): Date { return this.data.updatedAt; }

  isPending(): boolean { return this.data.status === "pending"; }

  isExpired(now: Date = new Date()): boolean {
    return this.data.expiresAt.getTime() <= now.getTime();
  }

  validRole(): OrganizationRole | null {
    return isOrganizationRole(this.data.role) ? this.data.role : null;
  }

  /**
   * Everything about the invitation that is safe to show to any authenticated
   * holder of the link — the token itself is the credential and is never part
   * of this projection (the URL carries it, the API response does not echo it
   * back on reads).
   */
  toPublic(): Omit<OrganizationInvitationData, "token"> {
    const { token: _token, ...safe } = this.data;
    return { ...safe };
  }

  toRaw(): OrganizationInvitationData { return { ...this.data }; }
}

export function createOrganizationInvitation(data: OrganizationInvitationData): OrganizationInvitation {
  return new OrganizationInvitation(data);
}
