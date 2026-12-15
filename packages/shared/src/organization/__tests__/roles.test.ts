import {
  ORGANIZATION_ROLES,
  INVITABLE_ROLES,
  hasCapability,
  isAtLeastRole,
  isOrganizationRole,
  canAssignRole,
  OrganizationRoleSchema,
  InvitableRoleSchema,
  CreateOrganizationSchema,
  InviteMemberSchema,
  ChangeMemberRoleSchema,
  type OrganizationRole,
} from "..";

/**
 * The permission matrix is the authorization contract (SECURITY-AUTH.md §6).
 * These tests pin every cell so a future "just allow admins too" edit has to
 * change a test, not just the table.
 */

describe("organization role matrix", () => {
  it("exposes exactly the four documented roles", () => {
    expect([...ORGANIZATION_ROLES]).toEqual(["owner", "admin", "editor", "viewer"]);
    // Ownership is never invited, only granted at creation/transfer.
    expect([...INVITABLE_ROLES]).toEqual(["admin", "editor", "viewer"]);
    expect(INVITABLE_ROLES).not.toContain("owner");
  });

  it("lets every role view projects", () => {
    for (const role of ORGANIZATION_ROLES) {
      expect(hasCapability(role, "viewProjects")).toBe(true);
    }
  });

  it("allows owner, admin and editor to create and edit projects and clips", () => {
    for (const capability of ["createProjects", "editProjects", "editClips"] as const) {
      expect(hasCapability("owner", capability)).toBe(true);
      expect(hasCapability("admin", capability)).toBe(true);
      expect(hasCapability("editor", capability)).toBe(true);
      expect(hasCapability("viewer", capability)).toBe(false);
    }
  });

  it("allows every role to export", () => {
    for (const role of ORGANIZATION_ROLES) {
      expect(hasCapability(role, "exportClips")).toBe(true);
    }
  });

  it("reserves brand-kit and organization settings for owner and admin", () => {
    expect(hasCapability("owner", "manageBrandKits")).toBe(true);
    expect(hasCapability("admin", "manageBrandKits")).toBe(true);
    expect(hasCapability("editor", "manageBrandKits")).toBe(false);
    expect(hasCapability("viewer", "manageBrandKits")).toBe(false);

    expect(hasCapability("owner", "manageOrganization")).toBe(true);
    expect(hasCapability("admin", "manageOrganization")).toBe(true);
    expect(hasCapability("editor", "manageOrganization")).toBe(false);
    expect(hasCapability("viewer", "manageOrganization")).toBe(false);
  });

  it("lets owner and admin invite, but only the owner changes roles", () => {
    expect(hasCapability("owner", "inviteMembers")).toBe(true);
    expect(hasCapability("admin", "inviteMembers")).toBe(true);
    expect(hasCapability("editor", "inviteMembers")).toBe(false);
    expect(hasCapability("viewer", "inviteMembers")).toBe(false);

    expect(hasCapability("owner", "changeRoles")).toBe(true);
    expect(hasCapability("admin", "changeRoles")).toBe(false);
  });

  it("lets owner and admin remove members but only the owner delete the org", () => {
    expect(hasCapability("owner", "removeMembers")).toBe(true);
    expect(hasCapability("admin", "removeMembers")).toBe(true);
    expect(hasCapability("editor", "removeMembers")).toBe(false);

    expect(hasCapability("owner", "deleteOrganization")).toBe(true);
    expect(hasCapability("admin", "deleteOrganization")).toBe(false);
  });

  it("fails closed on values that are not one of the four roles", () => {
    for (const role of ORGANIZATION_ROLES) {
      expect(isOrganizationRole(role)).toBe(true);
    }
    expect(isOrganizationRole("member")).toBe(false);
    expect(isOrganizationRole("OWNER")).toBe(false);
    expect(isOrganizationRole(undefined)).toBe(false);
    expect(isOrganizationRole(42)).toBe(false);
  });

  it("ranks roles strictly and reflects it in isAtLeastRole", () => {
    expect(isAtLeastRole("owner", "admin")).toBe(true);
    expect(isAtLeastRole("admin", "admin")).toBe(true);
    expect(isAtLeastRole("editor", "admin")).toBe(false);
    expect(isAtLeastRole("viewer", "editor")).toBe(false);
    // Every role is at least a viewer.
    for (const role of ORGANIZATION_ROLES) {
      expect(isAtLeastRole(role, "viewer")).toBe(true);
    }
  });

  it("only lets the owner assign roles, and never above their own rank", () => {
    expect(canAssignRole("owner", "owner")).toBe(true);
    expect(canAssignRole("owner", "viewer")).toBe(true);
    expect(canAssignRole("admin", "editor")).toBe(false); // not a role-changer
    expect(canAssignRole("editor", "viewer")).toBe(false);
    expect(canAssignRole("viewer", "viewer")).toBe(false);
  });
});

describe("organization input schemas", () => {
  it("trims and bounds organization names", () => {
    expect(CreateOrganizationSchema.parse({ name: "  Acme  " }).name).toBe("Acme");
    expect(CreateOrganizationSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(CreateOrganizationSchema.safeParse({ name: "a".repeat(81) }).success).toBe(false);
    expect(CreateOrganizationSchema.safeParse({ name: "" }).success).toBe(false);
  });

  it("lowercases and validates invitation emails and defaults the role", () => {
    const parsed = InviteMemberSchema.parse({ email: "  Person@Example.COM " });
    expect(parsed.email).toBe("person@example.com");
    expect(parsed.role).toBe("editor");
    expect(InviteMemberSchema.safeParse({ email: "not-an-email", role: "editor" }).success).toBe(false);
    expect(InviteMemberSchema.safeParse({ email: "a@b.co", role: "owner" }).success).toBe(false);
    expect(InviteMemberSchema.safeParse({ email: "a@b.co", role: "member" }).success).toBe(false);
  });

  it("rejects unknown roles everywhere a role is accepted", () => {
    const bogus = "superadmin" as unknown as OrganizationRole;
    expect(OrganizationRoleSchema.safeParse(bogus).success).toBe(false);
    expect(InvitableRoleSchema.safeParse(bogus).success).toBe(false);
    expect(ChangeMemberRoleSchema.safeParse({ role: bogus }).success).toBe(false);
    expect(ChangeMemberRoleSchema.safeParse({ role: "owner" }).success).toBe(true);
  });
});
