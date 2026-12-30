import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  Organization,
  OrganizationMember,
  createOrganization,
  createOrganizationMember,
} from "../../../domain/entities/organization.entity";
import type {
  OrganizationMembership,
  OrganizationRepository,
} from "../../../domain/repositories/organization.repository";

@Injectable()
export class PrismaOrganizationRepository implements OrganizationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: { name: string }): Promise<Organization> {
    const record = await this.prisma.organization.create({ data: { name: data.name } });
    return createOrganization(record);
  }

  async createWithOwner(data: { name: string; userId: string }): Promise<Organization> {
    const record = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: { name: data.name } });
      await tx.organizationMember.create({
        data: { organizationId: organization.id, userId: data.userId, role: "owner" },
      });
      return organization;
    });
    return createOrganization(record);
  }

  async findById(id: string): Promise<Organization | null> {
    const record = await this.prisma.organization.findUnique({ where: { id } });
    return record ? createOrganization(record) : null;
  }

  async updateName(id: string, name: string): Promise<Organization> {
    const record = await this.prisma.organization.update({ where: { id }, data: { name } });
    return createOrganization(record);
  }

  async delete(id: string): Promise<void> {
    // Members and invitations cascade in the database (FK ON DELETE CASCADE);
    // projects are SET NULL by their own FK, so `transferFromOrganization`
    // must run BEFORE this call to keep them (see OrganizationService.delete).
    await this.prisma.organization.delete({ where: { id } });
  }

  async deleteAndTransferProjects(id: string, newOwnerUserId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const transferred = await tx.project.updateMany({
        where: { organizationId: id },
        data: { organizationId: null, userId: newOwnerUserId },
      });
      await tx.organization.delete({ where: { id } });
      return transferred.count;
    });
  }

  async findMembers(organizationId: string): Promise<OrganizationMember[]> {
    const records = await this.prisma.organizationMember.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
    });
    return records.map(createOrganizationMember);
  }

  async findMember(organizationId: string, userId: string): Promise<OrganizationMember | null> {
    const record = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });
    return record ? createOrganizationMember(record) : null;
  }

  async addMember(data: {
    organizationId: string;
    userId: string;
    role: string;
  }): Promise<OrganizationMember> {
    const record = await this.prisma.organizationMember.create({ data });
    return createOrganizationMember(record);
  }

  async updateMemberRole(memberId: string, role: string): Promise<OrganizationMember> {
    const record = await this.prisma.organizationMember.update({
      where: { id: memberId },
      data: { role },
    });
    return createOrganizationMember(record);
  }

  async updateMemberRolePreservingOwner(
    organizationId: string,
    memberId: string,
    role: string,
  ): Promise<OrganizationMember | null> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize owner-affecting changes for this organization. A count-then-write
      // outside a transaction allows two concurrent requests to remove both owners.
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const member = await tx.organizationMember.findFirst({ where: { id: memberId, organizationId } });
      if (!member) return null;
      if (member.role === "owner" && role !== "owner") {
        const owners = await tx.organizationMember.count({ where: { organizationId, role: "owner" } });
        if (owners <= 1) return null;
      }
      const updated = await tx.organizationMember.update({ where: { id: memberId }, data: { role } });
      return createOrganizationMember(updated);
    });
  }

  async removeMember(memberId: string): Promise<void> {
    await this.prisma.organizationMember.delete({ where: { id: memberId } });
  }

  async removeMemberPreservingOwner(organizationId: string, memberId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const member = await tx.organizationMember.findFirst({ where: { id: memberId, organizationId } });
      if (!member) return false;
      if (member.role === "owner") {
        const owners = await tx.organizationMember.count({ where: { organizationId, role: "owner" } });
        if (owners <= 1) return false;
      }
      await tx.organizationMember.delete({ where: { id: memberId } });
      return true;
    });
  }

  async countOwners(organizationId: string): Promise<number> {
    return this.prisma.organizationMember.count({
      where: { organizationId, role: "owner" },
    });
  }

  async listMembershipsForUser(userId: string): Promise<OrganizationMembership[]> {
    const rows = await this.prisma.organizationMember.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { organization: true },
    });
    const orgIds = rows.map((r) => r.organization.id);
    const counts =
      orgIds.length === 0
        ? []
        : await this.prisma.organizationMember.groupBy({
            by: ["organizationId"],
            where: { organizationId: { in: orgIds } },
            _count: { _all: true },
          });
    const memberCountByOrg = new Map(counts.map((c) => [c.organizationId, c._count._all]));
    return rows.map((r) => ({
      organization: createOrganization(r.organization),
      role: r.role,
      memberCount: memberCountByOrg.get(r.organization.id) ?? 1,
    }));
  }

  async findOrganizationIdsForUser(userId: string): Promise<string[]> {
    const rows = await this.prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });
    return rows.map((r) => r.organizationId);
  }
}
