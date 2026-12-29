import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  OrganizationInvitation,
  createOrganizationInvitation,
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

  async resolve(id: string, status: ResolvableInvitationStatus): Promise<OrganizationInvitation> {
    const record = await this.prisma.organizationInvitation.update({
      where: { id },
      data: { status, resolvedAt: new Date() },
    });
    return createOrganizationInvitation(record);
  }
}
