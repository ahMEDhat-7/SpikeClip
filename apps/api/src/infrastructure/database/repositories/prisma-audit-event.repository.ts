import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { isAuditAction, type AuditAction } from "../../../domain/audit-actions";
import type {
  AuditEventInput,
  AuditEventRecord,
  AuditEventRepository,
} from "../../../domain/repositories/audit-event.repository";

type AuditEventRow = {
  id: string;
  actorUserId: string | null;
  organizationId: string | null;
  projectId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: unknown;
  createdAt: Date;
};

@Injectable()
export class PrismaAuditEventRepository implements AuditEventRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(data: AuditEventInput): Promise<AuditEventRecord> {
    // Closed set: an unknown action is a programming error, not user input —
    // refuse it rather than storing a row the read side cannot classify.
    if (!isAuditAction(data.action)) {
      throw new Error(`Unknown audit action: ${String(data.action)}`);
    }
    const row = await this.prisma.auditEvent.create({
      data: {
        actorUserId: data.actorUserId,
        organizationId: data.organizationId ?? null,
        projectId: data.projectId ?? null,
        action: data.action,
        targetType: data.targetType,
        targetId: data.targetId,
        // Domain stays Prisma-free, so the Json input conversion happens here:
        // call sites pass plain objects from the closed action set.
        metadata: data.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    return this.toRecord(row);
  }

  async listForActor(actorUserId: string, limit: number): Promise<AuditEventRecord[]> {
    const rows = await this.prisma.auditEvent.findMany({
      where: { actorUserId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.map((r) => this.toRecord(r));
  }

  async listForOrganization(
    organizationId: string,
    limit: number,
  ): Promise<AuditEventRecord[]> {
    const rows = await this.prisma.auditEvent.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.map((r) => this.toRecord(r));
  }

  private toRecord(row: AuditEventRow): AuditEventRecord {
    return {
      id: row.id,
      actorUserId: row.actorUserId,
      organizationId: row.organizationId,
      projectId: row.projectId,
      action: row.action as AuditAction,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata:
        row.metadata !== null && typeof row.metadata === "object" && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : null,
      createdAt: row.createdAt,
    };
  }
}
