import { z } from "zod";

/**
 * Organization roles and the permission matrix (FR-002, SECURITY-AUTH.md §6).
 *
 * This module is pure and dependency-free so the API can enforce it
 * server-side and the web app can use the exact same rules to decide what to
 * render. The browser is never the authority — a hidden button is UX, the
 * service call behind it is the check.
 *
 * The matrix in SECURITY-AUTH.md marks a few cells "Configurable". Nothing in
 * the product defines a configuration store for them yet, so every such cell
 * resolves to the conservative value (the narrower role), and the table below
 * records that choice explicitly instead of leaving it implicit.
 */
export const ORGANIZATION_ROLES = ["owner", "admin", "editor", "viewer"] as const;

export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Higher number = more authority. Used for "at least this role" checks. */
const ROLE_RANK: Record<OrganizationRole, number> = {
  viewer: 0,
  editor: 1,
  admin: 2,
  owner: 3,
};

/** Capabilities named in the SECURITY-AUTH.md §6 permission matrix. */
export type OrganizationCapability =
  | "viewProjects"
  | "createProjects"
  | "editProjects"
  | "editClips"
  | "exportClips"
  | "manageBrandKits"
  | "manageOrganization"
  | "inviteMembers"
  | "changeRoles"
  | "removeMembers"
  | "deleteOrganization";

/**
 * SECURITY-AUTH.md §6, with the "Configurable" cells resolved as documented
 * above: brand-kit management and member removal are admin+, role changes and
 * organization deletion are owner-only, exporting stays available to every
 * role (the PRD calls it configurable per organization, which is a later
 * policy hook — default allow).
 */
const CAPABILITIES: Record<OrganizationCapability, readonly OrganizationRole[]> = {
  viewProjects: ORGANIZATION_ROLES,
  createProjects: ["owner", "admin", "editor"],
  editProjects: ["owner", "admin", "editor"],
  editClips: ["owner", "admin", "editor"],
  exportClips: ORGANIZATION_ROLES,
  manageBrandKits: ["owner", "admin"],
  // Organization settings (rename, Screen 14) — the matrix has no explicit
  // row for it, so it follows the same admin+ shape as brand kits.
  manageOrganization: ["owner", "admin"],
  inviteMembers: ["owner", "admin"],
  changeRoles: ["owner"],
  removeMembers: ["owner", "admin"],
  deleteOrganization: ["owner"],
};

export function hasCapability(
  role: OrganizationRole,
  capability: OrganizationCapability,
): boolean {
  return CAPABILITIES[capability].includes(role);
}

/**
 * Runtime guard for values that arrive as plain strings (database columns,
 * API bodies). Anything that is not one of the four documented roles is
 * treated as "no role" by callers — authorization fails closed instead of
 * casting garbage into authority.
 */
export function isOrganizationRole(value: unknown): value is OrganizationRole {
  return typeof value === "string" && (ORGANIZATION_ROLES as readonly string[]).includes(value);
}

/** True when `role` is at least as authoritative as `minimum`. */
export function isAtLeastRole(role: OrganizationRole, minimum: OrganizationRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/**
 * Whether `actor` may assign `target` to someone. Mirrors `changeRoles`
 * (owner-only) — kept separate because the service also has to protect the
 * last owner from demotion, which is a data rule, not a permission rule.
 */
export function canAssignRole(actor: OrganizationRole, target: OrganizationRole): boolean {
  return hasCapability(actor, "changeRoles") && isAtLeastRole(actor, target);
}

/** Role schema for validating client input (never trust a browser claim). */
export const OrganizationRoleSchema = z.enum(ORGANIZATION_ROLES);

/** Roles an invitation may grant. Ownership is never invited — it is created with the organization or transferred explicitly. */
export const INVITABLE_ROLES = ["admin", "editor", "viewer"] as const;

export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export const InvitableRoleSchema = z.enum(INVITABLE_ROLES);

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
});

export const UpdateOrganizationSchema = z.object({
  name: CreateOrganizationSchema.shape.name,
});

export const InviteMemberSchema = z.object({
  // RFC 5322 at a glance: local@domain, no display names. Better Auth's own
  // email rule is the source of truth for accounts; this only has to reject
  // obviously malformed addresses before a row is written.
  email: z.string().trim().toLowerCase().email().max(254),
  role: InvitableRoleSchema.default("editor"),
});

export const ChangeMemberRoleSchema = z.object({
  role: OrganizationRoleSchema,
});
