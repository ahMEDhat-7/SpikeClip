import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from "@nestjs/common";
import { OrganizationService } from "../organization.service";
import type { AuditService } from "../audit.service";
import type { EmailProvider } from "../../../infrastructure/email/email-provider.interface";
import {
  createOrganization,
  createOrganizationInvitation,
  createOrganizationMember,
} from "../../../domain/entities/organization.entity";
import { createProject } from "../../../domain/entities/project.entity";
import type { OrganizationRepository } from "../../../domain/repositories/organization.repository";
import type { OrganizationInvitationRepository } from "../../../domain/repositories/organization-invitation.repository";
import type { ProjectRepository } from "../../../domain/repositories/project.repository";
import type { UserRepository } from "../../../domain/repositories/user.repository";

const OWNER = "user-owner";
const ADMIN = "user-admin";
const EDITOR = "user-editor";
const OUTSIDER = "user-outsider";
const ORG = "org-1";

function iso(offsetMs = 0): Date {
  return new Date(Date.parse("2026-12-15T10:00:00.000Z") + offsetMs);
}

interface FakeOrgState {
  orgs: Map<string, ReturnType<typeof createOrganization>>;
  members: Array<ReturnType<typeof createOrganizationMember>>;
  invitations: Array<ReturnType<typeof createOrganizationInvitation>>;
  projects: Map<string, ReturnType<typeof createProject>>;
}

function makeState(): FakeOrgState {
  const orgs = new Map<string, ReturnType<typeof createOrganization>>();
  orgs.set(
    ORG,
    createOrganization({ id: ORG, name: "Acme", createdAt: iso(), updatedAt: iso() }),
  );
  const members = [
    createOrganizationMember({ id: "m1", organizationId: ORG, userId: OWNER, role: "owner", createdAt: iso(), updatedAt: iso() }),
    createOrganizationMember({ id: "m2", organizationId: ORG, userId: ADMIN, role: "admin", createdAt: iso(), updatedAt: iso() }),
    createOrganizationMember({ id: "m3", organizationId: ORG, userId: EDITOR, role: "editor", createdAt: iso(), updatedAt: iso() }),
  ];
  const invitations: ReturnType<typeof createOrganizationInvitation>[] = [];
  const projects = new Map<string, ReturnType<typeof createProject>>();
  return { orgs, members, invitations, projects };
}

function makeService(state: FakeOrgState) {
  let seq = 0;
  const orgRepo: OrganizationRepository = {
    create: async (data) => {
      seq += 1;
      const org = createOrganization({ id: `org-new-${seq}`, name: data.name, createdAt: iso(), updatedAt: iso() });
      state.orgs.set(org.id, org);
      return org;
    },
    createWithOwner: async (data) => {
      seq += 1;
      const org = createOrganization({ id: `org-new-${seq}`, name: data.name, createdAt: iso(), updatedAt: iso() });
      state.orgs.set(org.id, org);
      state.members.push(createOrganizationMember({ id: `m-owner-${seq}`, organizationId: org.id, userId: data.userId, role: "owner", createdAt: iso(), updatedAt: iso() }));
      return org;
    },
    findById: async (id) => state.orgs.get(id) ?? null,
    updateName: async (id, name) => {
      const org = state.orgs.get(id);
      if (org === undefined) throw new Error("update on missing org");
      const updated = createOrganization({ ...org.toRaw(), name, updatedAt: iso(1000) });
      state.orgs.set(id, updated);
      return updated;
    },
    delete: async (id) => {
      state.orgs.delete(id);
      state.members = state.members.filter((m) => m.organizationId !== id);
      state.invitations = state.invitations.filter((i) => i.organizationId !== id);
    },
    deleteAndTransferProjects: async (id, newOwnerUserId) => {
      let transferred = 0;
      for (const [projectId, project] of state.projects) {
        if (project.organizationId === id) {
          state.projects.set(projectId, createProject({ ...project.toRaw(), organizationId: null, userId: newOwnerUserId, updatedAt: iso(1000) }));
          transferred += 1;
        }
      }
      state.orgs.delete(id);
      state.members = state.members.filter((m) => m.organizationId !== id);
      state.invitations = state.invitations.filter((i) => i.organizationId !== id);
      return transferred;
    },
    findMembers: async (orgId) => state.members.filter((m) => m.organizationId === orgId),
    findMember: async (orgId, userId) =>
      state.members.find((m) => m.organizationId === orgId && m.userId === userId) ?? null,
    addMember: async (data) => {
      seq += 1;
      const member = createOrganizationMember({ id: `m-${seq}`, ...data, createdAt: iso(), updatedAt: iso() });
      state.members.push(member);
      return member;
    },
    updateMemberRole: async (memberId, role) => {
      const idx = state.members.findIndex((m) => m.id === memberId);
      if (idx < 0) throw new Error("update on missing member");
      const updated = createOrganizationMember({ ...state.members[idx].toRaw(), role, updatedAt: iso(1000) });
      state.members[idx] = updated;
      return updated;
    },
    updateMemberRolePreservingOwner: async (orgId, memberId, role) => {
      const member = state.members.find((m) => m.id === memberId && m.organizationId === orgId);
      if (!member) return null;
      if (member.role === "owner" && role !== "owner" && state.members.filter((m) => m.organizationId === orgId && m.role === "owner").length <= 1) return null;
      const idx = state.members.findIndex((m) => m.id === memberId);
      const updated = createOrganizationMember({ ...member.toRaw(), role, updatedAt: iso(1000) });
      state.members[idx] = updated;
      return updated;
    },
    removeMember: async (memberId) => {
      state.members = state.members.filter((m) => m.id !== memberId);
    },
    removeMemberPreservingOwner: async (orgId, memberId) => {
      const member = state.members.find((m) => m.id === memberId && m.organizationId === orgId);
      if (!member) return false;
      if (member.role === "owner" && state.members.filter((m) => m.organizationId === orgId && m.role === "owner").length <= 1) return false;
      state.members = state.members.filter((m) => m.id !== memberId);
      return true;
    },
    countOwners: async (orgId) =>
      state.members.filter((m) => m.organizationId === orgId && m.role === "owner").length,
    listMembershipsForUser: async (userId) =>
      state.members
        .filter((m) => m.userId === userId)
        .map((m) => ({
          organization: state.orgs.get(m.organizationId)!,
          role: m.role,
          memberCount: state.members.filter((x) => x.organizationId === m.organizationId).length,
        })),
    findOrganizationIdsForUser: async (userId) =>
      state.members.filter((m) => m.userId === userId).map((m) => m.organizationId),
  };

  const invitationRepo: OrganizationInvitationRepository = {
    create: async (data) => {
      seq += 1;
      const invitation = createOrganizationInvitation({
        id: `inv-${seq}`,
        status: "pending",
        resolvedAt: null,
        createdAt: iso(),
        updatedAt: iso(),
        ...data,
      });
      state.invitations.push(invitation);
      return invitation;
    },
    findByToken: async (token) => state.invitations.find((i) => i.token === token) ?? null,
    findById: async (id) => state.invitations.find((i) => i.id === id) ?? null,
    findPendingByOrganization: async (orgId) =>
      state.invitations.filter((i) => i.organizationId === orgId && i.status === "pending"),
    findPendingForEmail: async (orgId, email) =>
      state.invitations.find(
        (i) => i.organizationId === orgId && i.email === email && i.status === "pending",
      ) ?? null,
    resolve: async (id, status) => {
      const idx = state.invitations.findIndex((i) => i.id === id);
      if (idx < 0) throw new Error("resolve on missing invitation");
      const updated = createOrganizationInvitation({
        ...state.invitations[idx].toRaw(),
        status,
        resolvedAt: iso(1000),
        updatedAt: iso(1000),
      });
      state.invitations[idx] = updated;
      return updated;
    },
  };

  const projectRepo: ProjectRepository = {
    findById: async (id) => state.projects.get(id) ?? null,
    findByUserId: async () => [],
    findByOrganizationIds: async (ids) =>
      [...state.projects.values()].filter((p) => p.organizationId !== null && ids.includes(p.organizationId)),
    create: async (data) => {
      seq += 1;
      const project = createProject({
        id: `proj-${seq}`,
        organizationId: null,
        youtubeConnectionId: null,
        description: null,
        status: "active",
        createdAt: iso(),
        updatedAt: iso(),
        ...data,
      });
      state.projects.set(project.id, project);
      return project;
    },
    update: async (id, data) => {
      const project = state.projects.get(id);
      if (project === undefined) throw new Error("update on missing project");
      const updated = createProject({ ...project.toRaw(), ...data, updatedAt: iso(1000) });
      state.projects.set(id, updated);
      return updated;
    },
    delete: async (id) => {
      state.projects.delete(id);
    },
    transferFromOrganization: async (organizationId, userId) => {
      let count = 0;
      for (const [id, project] of state.projects) {
        if (project.organizationId === organizationId) {
          state.projects.set(
            id,
            createProject({ ...project.toRaw(), organizationId: null, userId, updatedAt: iso(1000) }),
          );
          count += 1;
        }
      }
      return count;
    },
  };

  const userRepo: UserRepository = {
    findById: async (id: string) => ({ id, email: `${id}@example.test`, name: id } as never),
    findByEmail: async (email: string) => {
      const member = state.members.find(
        (m) => m.userId === email.replace("@example.test", ""),
      );
      if (member === undefined) return null;
      return { id: member.userId, email, name: member.userId } as never;
    },
  } as unknown as UserRepository;

  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
  const email = { send: jest.fn(async () => undefined) } as unknown as EmailProvider;
  const service = new OrganizationService(orgRepo, invitationRepo, projectRepo, userRepo, audit, email);
  return { service, state, email, orgRepo };
}

describe("OrganizationService (FR-002)", () => {
  describe("create / list / get", () => {
    it("creates an organization with the creator as its only owner", async () => {
      const { service, state } = makeService(makeState());

      const created = await service.create(OUTSIDER, { name: "New Org" });

      expect(created.myRole).toBe("owner");
      expect(created.memberCount).toBe(1);
      const orgId = (created as { id: string }).id;
      expect(state.members.find((m) => m.organizationId === orgId)?.role).toBe("owner");
    });

    it("rejects a missing or empty name with 400", async () => {
      const { service } = makeService(makeState());
      await expect(service.create(OWNER, {})).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create(OWNER, { name: "  " })).rejects.toBeInstanceOf(BadRequestException);
    });

    it("lists only the caller's memberships with their role", async () => {
      const { service } = makeService(makeState());
      const list = await service.list(EDITOR);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: ORG, myRole: "editor" });

      const outsiderList = await service.list(OUTSIDER);
      expect(outsiderList).toHaveLength(0);
    });

    it("404s organization detail for a non-member (no ID probing)", async () => {
      const { service } = makeService(makeState());
      await expect(service.get(OUTSIDER, ORG)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.get(OUTSIDER, "org-missing")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("exposes members to any member and invitations only to inviter-capable roles", async () => {
      const { service, state } = makeService(makeState());
      state.invitations.push(
        createOrganizationInvitation({
          id: "inv-1",
          organizationId: ORG,
          email: "someone@example.test",
          role: "editor",
          token: "secret-token-value-0123456789",
          status: "pending",
          invitedByUserId: OWNER,
          expiresAt: iso(7 * 24 * 60 * 60 * 1000),
          resolvedAt: null,
          createdAt: iso(),
          updatedAt: iso(),
        }),
      );

      const ownerDetail = (await service.get(OWNER, ORG)) as Record<string, unknown>;
      expect((ownerDetail.members as unknown[]).length).toBe(3);
      expect((ownerDetail.invitations as unknown[]).length).toBe(1);
      // The token never appears in a read, even for the inviter.
      expect(JSON.stringify(ownerDetail)).not.toContain("secret-token-value");

      const editorDetail = (await service.get(EDITOR, ORG)) as Record<string, unknown>;
      expect(editorDetail.invitations).toBeUndefined();
      expect((editorDetail.members as unknown[]).length).toBe(3);
    });
  });

  describe("rename / delete", () => {
    it("renames for owner and admin, 403 for editor, 404 for outsider", async () => {
      const { service } = makeService(makeState());

      const renamed = await service.update(ADMIN, ORG, { name: "Renamed" });
      expect(renamed.name).toBe("Renamed");

      await expect(service.update(EDITOR, ORG, { name: "Nope" })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.update(OUTSIDER, ORG, { name: "Nope" })).rejects.toBeInstanceOf(NotFoundException);
    });

    it("deletes only as owner and transfers org projects to the actor first", async () => {
      const { service, state } = makeService(makeState());
      state.projects.set(
        "proj-org-1",
        createProject({
          id: "proj-org-1",
          userId: ADMIN,
          organizationId: ORG,
          name: "Org project",
          youtubeConnectionId: null,
          description: null,
          status: "active",
          createdAt: iso(),
          updatedAt: iso(),
        }),
      );

      await expect(service.remove(ADMIN, ORG)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.remove(OUTSIDER, ORG)).rejects.toBeInstanceOf(NotFoundException);

      const result = (await service.remove(OWNER, ORG)) as { transferredProjects: number };
      expect(result.transferredProjects).toBe(1);
      expect(state.orgs.has(ORG)).toBe(false);
      const transferred = state.projects.get("proj-org-1")!;
      expect(transferred.organizationId).toBeNull();
      expect(transferred.userId).toBe(OWNER);
    });
  });

  describe("concurrent owner invariants", () => {
    it("rejects a demotion when the atomic repository check detects a concurrent owner change", async () => {
      const { service, state, orgRepo } = makeService(makeState());
      state.members.push(
        createOrganizationMember({ id: "m4", organizationId: ORG, userId: "second-owner", role: "owner", createdAt: iso(), updatedAt: iso() }),
      );
      // Simulate another transaction changing the owner count after the
      // service's fast preflight count but before the row-locked write.
      orgRepo.updateMemberRolePreservingOwner = async () => null;

      await expect(service.changeMemberRole(OWNER, ORG, OWNER, { role: "admin" }))
        .rejects.toBeInstanceOf(ConflictException);
    });

    it("rejects a removal when the atomic repository check detects a concurrent owner change", async () => {
      const { service, state, orgRepo } = makeService(makeState());
      state.members.push(
        createOrganizationMember({ id: "m4", organizationId: ORG, userId: "second-owner", role: "owner", createdAt: iso(), updatedAt: iso() }),
      );
      orgRepo.removeMemberPreservingOwner = async () => false;

      await expect(service.removeMember(OWNER, ORG, OWNER))
        .rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("invitations", () => {
    it("issues the invite link exactly once and never returns the token on reads", async () => {
      const { service, state } = makeService(makeState());

      const invited = (await service.invite(ADMIN, ORG, { email: "new@example.test" })) as {
        invitation: Record<string, unknown>;
        inviteUrl: string;
      };
      expect(invited.inviteUrl).toContain("/invite/");
      const token = invited.invitation.token;
      expect(token).toBeUndefined();
      const stored = state.invitations[0];
      expect(stored).toBeDefined();
      expect(invited.inviteUrl).toContain(stored.token);

      const listed = await service.listInvitations(EDITOR, ORG).catch(() => null);
      expect(listed).toBeNull(); // editor cannot view invitations (403)

      const forOwner = (await service.listInvitations(OWNER, ORG)) as Array<Record<string, unknown>>;
      expect(forOwner).toHaveLength(1);
      expect(JSON.stringify(forOwner)).not.toContain(stored.token);
    });

    it("emails the invitee the accept link (FR-002 delivery)", async () => {
      const { service, email } = makeService(makeState());

      const invited = (await service.invite(ADMIN, ORG, { email: "new@example.test" })) as {
        inviteUrl: string;
      };

      expect(email.send).toHaveBeenCalledTimes(1);
      const message = (email.send as jest.Mock).mock.calls[0][0] as {
        to: string;
        subject: string;
        text: string;
      };
      expect(message.to).toBe("new@example.test");
      expect(message.text).toContain(invited.inviteUrl);
      // The credential itself must never ride in the subject line.
      expect(message.subject).not.toContain("/invite/");
    });

    it("keeps the invitation when email delivery fails (best-effort)", async () => {
      const { service, email } = makeService(makeState());
      (email.send as jest.Mock).mockRejectedValueOnce(new Error("provider down"));

      const invited = (await service.invite(ADMIN, ORG, { email: "resilient@example.test" })) as {
        invitation: Record<string, unknown>;
        inviteUrl: string;
      };

      expect(invited.inviteUrl).toContain("/invite/");
      expect(invited.invitation).toBeDefined();
    });

    it("refuses invites from editors and duplicates (member or pending)", async () => {
      const { service, state } = makeService(makeState());

      await expect(service.invite(EDITOR, ORG, { email: "x@example.test" })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.invite(OUTSIDER, ORG, { email: "x@example.test" })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // Editor is already a member.
      await expect(service.invite(OWNER, ORG, { email: `${EDITOR}@example.test` })).rejects.toBeInstanceOf(
        ConflictException,
      );
      await service.invite(OWNER, ORG, { email: "once@example.test" });
      await expect(service.invite(OWNER, ORG, { email: "once@example.test" })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(state.invitations).toHaveLength(1);
    });

    it("rejects a malformed invite body with 400", async () => {
      const { service } = makeService(makeState());
      await expect(service.invite(OWNER, ORG, { email: "not-an-email" })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.invite(OWNER, ORG, { email: "ok@example.test", role: "superuser" })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("resolves, accepts and rejects by token; expired links are gone", async () => {
      const { service, state } = makeService(makeState());
      await service.invite(OWNER, ORG, { email: "joiner@example.test", role: "viewer" });
      const token = state.invitations[0].token;

      const resolved = await service.resolveInvitation(OUTSIDER, token);
      expect(resolved).toMatchObject({ status: "pending", organizationName: "Acme", isMember: false });

      const accepted = (await service.acceptInvitation(OUTSIDER, token)) as { role: string };
      expect(accepted.role).toBe("viewer");
      expect(state.members.some((m) => m.userId === OUTSIDER)).toBe(true);
      // Token is single-use.
      await expect(service.acceptInvitation(OUTSIDER, token)).rejects.toBeInstanceOf(ConflictException);

      // Reject flow with a second invitation.
      await service.invite(OWNER, ORG, { email: "decliner@example.test" });
      const token2 = state.invitations[1].token;
      const rejected = await service.rejectInvitation(OUTSIDER, token2);
      expect(rejected.status).toBe("rejected");
      await expect(service.acceptInvitation(OUTSIDER, token2)).rejects.toBeInstanceOf(ConflictException);

      // Expired link.
      await service.invite(OWNER, ORG, { email: "late@example.test" });
      const expired = state.invitations[2];
      state.invitations[2] = createOrganizationInvitation({
        ...expired.toRaw(),
        expiresAt: iso(-1000),
      });
      await expect(service.acceptInvitation(OUTSIDER, expired.token)).rejects.toBeInstanceOf(GoneException);

      // Unknown / malformed tokens are indistinguishable from missing.
      await expect(service.resolveInvitation(OUTSIDER, "short")).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.acceptInvitation(OUTSIDER, "no-such-token-0000000000")).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("accepting as an existing member closes the invite without re-rolying them", async () => {
      const { service, state } = makeService(makeState());
      await service.invite(OWNER, ORG, { email: "x@example.test", role: "admin" });
      const token = state.invitations[0].token;

      const result = (await service.acceptInvitation(EDITOR, token)) as { role: string };

      expect(result.role).toBe("editor"); // kept their role, not the invited one
      expect(state.invitations[0].status).toBe("accepted");
    });

    it("revokes pending invitations (inviter-capable only, pending only)", async () => {
      const { service, state } = makeService(makeState());
      await service.invite(OWNER, ORG, { email: "r@example.test" });
      const id = state.invitations[0].id;

      await expect(service.revokeInvitation(EDITOR, ORG, id)).rejects.toBeInstanceOf(ForbiddenException);
      const revoked = await service.revokeInvitation(OWNER, ORG, id);
      expect(revoked.status).toBe("revoked");
      await expect(service.revokeInvitation(OWNER, ORG, id)).rejects.toBeInstanceOf(ConflictException);
      // Cross-org invitation ID is a 404, not a 403.
      await expect(service.revokeInvitation(OWNER, "org-elsewhere", id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe("membership changes", () => {
    it("changes roles owner-only, with last-owner protection", async () => {
      const { service, state } = makeService(makeState());

      await expect(service.changeMemberRole(ADMIN, ORG, EDITOR, { role: "viewer" })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.changeMemberRole(OUTSIDER, ORG, EDITOR, { role: "viewer" }),
      ).rejects.toBeInstanceOf(NotFoundException);

      const changed = await service.changeMemberRole(OWNER, ORG, EDITOR, { role: "admin" });
      expect(changed.role).toBe("admin");
      // Unknown target is a 404.
      await expect(service.changeMemberRole(OWNER, ORG, "ghost", { role: "viewer" })).rejects.toBeInstanceOf(
        NotFoundException,
      );

      // The single owner cannot demote themselves while they are the only one.
      await expect(service.changeMemberRole(OWNER, ORG, OWNER, { role: "viewer" })).rejects.toBeInstanceOf(
        ConflictException,
      );
      // Promote a second owner first, then demotion is allowed.
      await service.changeMemberRole(OWNER, ORG, ADMIN, { role: "owner" });
      expect(state.members.filter((m) => m.role === "owner")).toHaveLength(2);
      await service.changeMemberRole(ADMIN, ORG, ADMIN, { role: "viewer" });
      expect(state.members.find((m) => m.userId === ADMIN)?.role).toBe("viewer");

      await expect(
        service.changeMemberRole(OWNER, ORG, EDITOR, { role: "root" }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("removes members with role rules and last-owner protection", async () => {
      const { service, state } = makeService(makeState());

      // Admin may remove editor/viewer but never an owner...
      await expect(service.removeMember(ADMIN, ORG, OWNER)).rejects.toBeInstanceOf(ForbiddenException);
      // ...nor another admin (promote the editor first to create one).
      await service.changeMemberRole(OWNER, ORG, EDITOR, { role: "admin" });
      await expect(service.removeMember(ADMIN, ORG, EDITOR)).rejects.toBeInstanceOf(ForbiddenException);
      // An editor cannot remove anyone else.
      await expect(service.removeMember(EDITOR, ORG, ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
      // Demote back, and now the admin may remove them.
      await service.changeMemberRole(OWNER, ORG, EDITOR, { role: "editor" });
      await service.removeMember(ADMIN, ORG, EDITOR);
      expect(state.members.some((m) => m.userId === EDITOR)).toBe(false);
    });

    it("the last owner can neither be removed nor leave", async () => {
      const { service } = makeService(makeState());
      // OWNER is the only owner: another owner-less scenario — remove admin is
      // fine, but removing OWNER (by owner rights) must fail.
      await expect(service.removeMember(OWNER, ORG, OWNER)).rejects.toBeInstanceOf(ConflictException);
      // Editor can leave (self-removal is open to every role).
      const left = await service.removeMember(EDITOR, ORG, EDITOR);
      expect(left).toMatchObject({ removed: true, userId: EDITOR });
      // And once ADMIN is promoted to owner, OWNER may leave.
      await service.changeMemberRole(OWNER, ORG, ADMIN, { role: "owner" });
      const ownerLeft = await service.removeMember(OWNER, ORG, OWNER);
      expect(ownerLeft).toMatchObject({ removed: true, userId: OWNER });
    });

    it("removes an unknown member with 404", async () => {
      const { service } = makeService(makeState());
      await expect(service.removeMember(OWNER, ORG, "ghost")).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.removeMember(OUTSIDER, ORG, EDITOR)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
