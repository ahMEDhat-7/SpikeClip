import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  OrganizationInvitation,
  createOrganizationInvitation,
  createOrganizationMember,
} from "../../../domain/entities/organization.entity";
import type {
  OrganizationInvitationRepository,
  ResolvableInvitationStatus,
} from "../../../domain/repositories/organization-invitation.repository";

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

@Injectable()
export class PrismaOrganizationInvitationRepository implements OrganizationInvitationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: {
    organizationId: string;
    email: string;
    role: string;
    token: string;
    invitedByUserId: string;
    expiresAt: Date;
  }): Promise<OrganizationInvitation> {
    const record = await this.prisma.organizationInvitation.create({ data: { ...data, token: hashInvitationToken(data.token) } });
    return createOrganizationInvitation(record);
  }

  async accept(id: string, userId: string, fallbackRole: string) {
    return this.prisma.$transaction(async (tx) => {
      // The invitation row is the single-use claim lock. A second accepter or
      // rejector waits, then observes the terminal status and cannot join.
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "OrganizationInvitation" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.organizationInvitation.findUnique({ where: { id } });
      if (!current || current.status !== "pending" || current.expiresAt.getTime() <= Date.now()) return null;
      const existing = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: current.organizationId, userId } },
      });
      const memberRecord = existing ?? await tx.organizationMember.create({
        data: { organizationId: current.organizationId, userId, role: fallbackRole },
      });
      const updated = await tx.organizationInvitation.update({
        where: { id },
        data: { status: "accepted", resolvedAt: new Date() },
      });
      return {
        invitation: createOrganizationInvitation(updated),
        member: createOrganizationMember(memberRecord),
        wasMember: existing !== null,
      };
    });
  }

  async findByToken(token: string): Promise<OrganizationInvitation | null> {
    const record = await this.prisma.organizationInvitation.findUnique({ where: { token: hashInvitationToken(token) } });
    return record ? createOrganizationInvitation(record) : null;
  }

  async findById(id: string): Promise<OrganizationInvitation | null> {
    const record = await this.prisma.organizationInvitation.findUnique({ where: { id } });
    return record ? createOrganizationInvitation(record) : null;
  }

  async findPendingByOrganization(organizationId: string): Promise<OrganizationInvitation[]> {
    const records = await this.prisma.organizationInvitation.findMany({
      where: { organizationId, status: "pending" },
      orderBy: { createdAt: "desc" },
    });
    return records.map(createOrganizationInvitation);
  }

  async findPendingForEmail(
    organizationId: string,
    email: string,
  ): Promise<OrganizationInvitation | null> {
    const record = await this.prisma.organizationInvitation.findFirst({
      where: { organizationId, email, status: "pending" },
      orderBy: { createdAt: "desc" },
    });
    return record ? createOrganizationInvitation(record) : null;
  }

  async resolve(id: string, status: ResolvableInvitationStatus): Promise<OrganizationInvitation | null> {
    const result = await this.prisma.organizationInvitation.updateMany({
      where: { id, status: "pending" },
      data: { status, resolvedAt: new Date() },
    });
    if (result.count === 0) return null;
    const record = await this.prisma.organizationInvitation.findUnique({ where: { id } });
    return record ? createOrganizationInvitation(record) : null;
  }
}
