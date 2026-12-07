import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type UsageEventRepository,
} from "../../../domain/repositories/edit-document.repositories";
import {
  USAGE_EVENT_KINDS,
  type UsageEventKind,
  type UsageEventRecord,
} from "../../../domain/repositories/edit-document-records";
import { PersistenceError } from "../../../domain/errors/persistence-error";

@Injectable()
export class PrismaUsageEventRepository implements UsageEventRepository {
  constructor(private readonly prisma: PrismaService) {}

  async log(data: {
    clipId?: string | null;
    renderJobId?: string | null;
    kind: UsageEventKind;
    bytes?: string | null; // ByteCountString
    durationMs?: number | null;
  }): Promise<UsageEventRecord> {
    if (!USAGE_EVENT_KINDS.includes(data.kind)) {
      throw new PersistenceError("EDIT_DOCUMENT_INVALID", `Invalid usage event kind: ${String(data.kind)}`);
    }
    try {
      const row = await this.prisma.usageEvent.create({
        data: {
          clipId: data.clipId ?? null,
          renderJobId: data.renderJobId ?? null,
          kind: data.kind,
          bytes: data.bytes === null || data.bytes === undefined ? null : BigInt(data.bytes),
          durationMs: data.durationMs ?? null,
        },
      });
      return this.toRecord(row);
    } catch (e) {
      if (e instanceof PersistenceError) throw e;
      throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to log usage event");
    }
  }

  async findByRenderJob(
    renderJobId: string,
    tenantUserId: string,
  ): Promise<UsageEventRecord[]> {
    // TENANT-SCOPED (TECH-13): the job's clip ownership is verified before
    // any usage row is returned — usage rows are never tenant-visible on
    // their own.
    const db = this.prisma;
    const job = await db.renderJob.findUnique({
      where: { id: renderJobId },
      select: { id: true, clip: { select: { id: true, project: { select: { userId: true } } } } },
    });
    if (job === null || job.clip.project.userId !== tenantUserId) {
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    }
    const rows = await db.usageEvent.findMany({
      where: { renderJobId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => this.toRecord(r));
  }

  private toRecord(r: {
    id: string;
    clipId: string | null;
    renderJobId: string | null;
    kind: string;
    bytes: bigint | null;
    durationMs: number | null;
    createdAt: Date;
  }): UsageEventRecord {
    return {
      id: r.id,
      clipId: r.clipId,
      renderJobId: r.renderJobId,
      kind: r.kind as UsageEventRecord["kind"],
      // BigInt → ByteCountString (TECH-04): never a JSON number.
      bytes: r.bytes === null ? null : r.bytes.toString(),
      durationMs: r.durationMs,
      createdAt: r.createdAt,
    };
  }
}
