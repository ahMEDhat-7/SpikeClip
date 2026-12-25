/**
 * B5 organizations API helpers (FR-002).
 *
 * Thin typed fetch wrappers over the proxied `/api` surface. Every call sends
 * the session cookie (`credentials: "include"`); the server is the authority
 * for every authorization decision — these types only describe what comes
 * back so the UI can render and react.
 */

import { getApiBase } from "./api-base";

const API_BASE = getApiBase();

export type OrganizationRole = "owner" | "admin" | "editor" | "viewer";
export type InvitableRole = "admin" | "editor" | "viewer";

export interface OrganizationSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  myRole: OrganizationRole;
  memberCount: number;
}

export interface OrganizationMemberView {
  userId: string;
  role: OrganizationRole;
  email: string | null;
  name: string | null;
  joinedAt: string;
}

export interface OrganizationInvitationView {
  id: string;
  organizationId: string;
  email: string;
  role: InvitableRole;
  status: "pending" | "accepted" | "rejected" | "revoked";
  invitedByUserId: string;
  expiresAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationDetail extends OrganizationSummary {
  members: OrganizationMemberView[];
  /** Present only for inviter-capable roles (owner/admin). */
  invitations?: OrganizationInvitationView[];
}

export interface InvitationResolveView {
  status: "pending" | "accepted" | "rejected" | "revoked" | "expired";
  organizationName: string;
  email: string;
  role: OrganizationRole;
  expiresAt: string;
  isMember: boolean;
}

export interface InviteResult {
  invitation: OrganizationInvitationView;
  /** Shown exactly once, at creation — copy it and share it out of band. */
  inviteUrl: string;
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string | string[] };
      if (Array.isArray(body.message)) message = body.message.join(", ");
      else if (typeof body.message === "string" && body.message.length > 0) message = body.message;
    } catch {
      // Non-JSON error body — keep the HTTP status fallback.
    }
    throw new ApiError(message, res.status);
  }
  return res.json() as Promise<T>;
}

function json(body: unknown): RequestInit {
  return { method: "POST", body: JSON.stringify(body) };
}

// ------------------------------------------------------------- organizations

export function listOrganizations(): Promise<OrganizationSummary[]> {
  return request<OrganizationSummary[]>("/organizations");
}

export function createOrganization(name: string): Promise<OrganizationSummary> {
  return request<OrganizationSummary>("/organizations", json({ name }));
}

export function getOrganization(organizationId: string): Promise<OrganizationDetail> {
  return request<OrganizationDetail>(`/organizations/${organizationId}`);
}

export function renameOrganization(
  organizationId: string,
  name: string,
): Promise<OrganizationSummary> {
  return request<OrganizationSummary>(`/organizations/${organizationId}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export interface DeleteOrganizationResult {
  deleted: boolean;
  transferredProjects: number;
}

export function deleteOrganization(
  organizationId: string,
): Promise<DeleteOrganizationResult> {
  return request<DeleteOrganizationResult>(`/organizations/${organizationId}`, {
    method: "DELETE",
  });
}

// ------------------------------------------------------------------ members

export function changeMemberRole(
  organizationId: string,
  userId: string,
  role: OrganizationRole,
): Promise<{ userId: string; role: OrganizationRole }> {
  return request(`/organizations/${organizationId}/members/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export function removeMember(
  organizationId: string,
  userId: string,
): Promise<{ removed: boolean; userId: string }> {
  return request(`/organizations/${organizationId}/members/${userId}`, {
    method: "DELETE",
  });
}

// -------------------------------------------------------------- invitations

export function inviteMember(
  organizationId: string,
  email: string,
  role: InvitableRole,
): Promise<InviteResult> {
  return request<InviteResult>(`/organizations/${organizationId}/members/invitations`, {
    ...json({ email, role }),
    method: "POST",
  });
}

export function listInvitations(
  organizationId: string,
): Promise<OrganizationInvitationView[]> {
  return request(`/organizations/${organizationId}/members/invitations`);
}

export function revokeInvitation(
  organizationId: string,
  invitationId: string,
): Promise<OrganizationInvitationView> {
  return request(
    `/organizations/${organizationId}/members/invitations/${invitationId}`,
    { method: "DELETE" },
  );
}

export function resolveInvitation(token: string): Promise<InvitationResolveView> {
  return request(`/invitations/${encodeURIComponent(token)}`);
}

export function acceptInvitation(
  token: string,
): Promise<{ organization: { id: string; name: string }; role: OrganizationRole; memberCount: number }> {
  return request(`/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" });
}

export function rejectInvitation(
  token: string,
): Promise<OrganizationInvitationView> {
  return request(`/invitations/${encodeURIComponent(token)}/reject`, { method: "POST" });
}

/** One row of the organization activity feed (B6, SECURITY-AUTH §12). */
export interface AuditEventView {
  id: string;
  actorUserId: string | null;
  organizationId: string | null;
  projectId: string | null;
  /** Closed vocabulary from the API (`AUDIT_ACTIONS`), rendered humanized. */
  action: string;
  targetType: string;
  targetId: string;
  /** Never contains credentials — invitation tokens are deliberately excluded. */
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/** Owner/admin only (manageOrganization); others get 403 from the server. */
export function getOrganizationAudit(
  organizationId: string,
  limit?: number,
): Promise<AuditEventView[]> {
  const query = limit === undefined ? "" : `?limit=${encodeURIComponent(String(limit))}`;
  return request(`/organizations/${organizationId}/audit${query}`);
}

export { ApiError };
