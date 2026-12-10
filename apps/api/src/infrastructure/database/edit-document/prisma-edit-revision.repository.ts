import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type EditRevisionRepository,
} from "../../../domain/repositories/edit-document.repositories";
import type { EditRevisionRecord } from "../../../domain/repositories/edit-document-records";
import { PersistenceError } from "../../../domain/errors/persistence-error";
import { ResourceNotFoundError, verifyClipTenant } from "./ownership";
import { hashDocument, type DigestPort } from "@spikeclip/shared";
import { createHash } from "node:crypto";

const clipSelect = {
  id: true,
  project: { select: { userId: true } },
} as const;

/** Server-side digest port (M1-02: node:crypto SHA-256 via DigestPort). */
function nodeSha256Digest(utf8: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(utf8).digest());
}
const serverDigest: DigestPort = (utf8) => nodeSha256Digest(utf8);

@Injectable()
export class PrismaEditRevisionRepository implements EditRevisionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Parameters<EditRevisionRepository["create"]>[0]): Promise<EditRevisionRecord> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: data.clipId },
      select: clipSelect,
    });
    // EDIT-REVISION-01 (authz): cross-tenant clip write → 404 (no existence leak).
    verifyClipTenant(clip, data.tenantUserId);

    // Idempotency: same (clipId, idempotencyKey) already present.
    if (data.idempotencyKey !== undefined && data.idempotencyKey !== null) {
      const existing = await this.prisma.editRevision.findUnique({
        where: { clipId_idempotencyKey: { clipId: data.clipId, idempotencyKey: data.idempotencyKey } },
      });
      if (existing !== null) {
        if (existing.hash === data.hash) {
          return this.toRecord(existing); // same content → idempotent success
        }
        // Same key, different document hash → conflict (D4).
        throw new PersistenceError(
          "IDEMPOTENCY_KEY_CONFLICT",
          "Idempotency key was already used with a different edit document",
        );
      }
    }

    // Re-validate the document at the write boundary against its claimed hash.
    // A canonical-bytes mismatch is a DOCUMENT_HASH_COLLISION (hard 500, no
    // overwrite) — we fail closed rather than persist untrusted bytes.
    await this.verifyHashAgainstDocument(data.hash, data.document);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.editRevision.create({
          data: {
            clipId: data.clipId,
            revision: data.revision,
            hash: data.hash,
            document: data.document as Prisma.InputJsonValue,
            idempotencyKey: data.idempotencyKey ?? null,
            createdBy: data.createdBy ?? null,
          },
        });
        return created;
      });
      return this.toRecord(row);
    } catch (e) {
      throw this.mapRevisionError(e, data.revision);
    }
  }

  async findByClip(clipId: string, tenantUserId: string): Promise<EditRevisionRecord[]> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: clipId },
      select: clipSelect,
    });
    if (clip === null || clip.project.userId !== tenantUserId) {
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    }
    const rows = await this.prisma.editRevision.findMany({
      where: { clipId },
      orderBy: { revision: "asc" },
    });
    return rows.map((r) => this.toRecord(r));
  }

  async findByRevision(
    clipId: string,
    revision: number,
    tenantUserId: string,
  ): Promise<EditRevisionRecord | null> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: clipId },
      select: clipSelect,
    });
    if (clip === null || clip.project.userId !== tenantUserId) {
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    }
    const row = await this.prisma.editRevision.findUnique({
      where: { clipId_revision: { clipId, revision } },
    });
    return row === null ? null : this.toRecord(row);
  }

  async assertNoEditHistory(clipId: string, tenantUserId: string): Promise<void> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: clipId },
      select: clipSelect,
    });
    if (clip === null || clip.project.userId !== tenantUserId) {
      // Not visible to this tenant — treat as "can proceed" (the delete itself
      // will 404), never leak existence.
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    }
    const count = await this.prisma.editRevision.count({ where: { clipId } });
    if (count > 0) {
      throw new PersistenceError(
        "EDIT_HISTORY_REQUIRES_RETENTION",
        "Clip has edit history that must be retained",
      );
    }
  }

  async deleteById(revisionId: string, tenantUserId: string): Promise<void> {
    const row = await this.prisma.editRevision.findUnique({
      where: { id: revisionId },
      include: { clip: { select: clipSelect } },
    });
    if (row === null) throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    verifyClipTenant(row.clip, tenantUserId);
    try {
      await this.prisma.editRevision.delete({ where: { id: revisionId } });
    } catch (e) {
      throw this.mapRevisionError(e, row.revision);
    }
  }

  /**
   * Worker-context read (M1-08, EDIT-DOCUMENT.md §6.3 read-time
   * verification): the render processor reads the canonical document for
   * the job's `editRevisionId` and re-verifies `hash` before rendering.
   * No tenant parameter on purpose — this is the trusted-worker path
   * (the queue payload is a `RenderJob` id, already tenant-authorized at
   * job creation) and mirrors `RenderJobRepository.findForWorker`.
   */
  async findForWorker(revisionId: string): Promise<EditRevisionRecord | null> {
    try {
      const row = await this.prisma.editRevision.findUnique({ where: { id: revisionId } });
      return row === null ? null : this.toRecord(row);
    } catch (e) {
      throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to read edit revision", {
        cause: e instanceof Error ? e.name : "unknown",
      });
    }
  }

  /**
   * Recompute the canonical hash for a document and compare it to the claimed
   * value. On mismatch we MUST NOT persist (D4 / DOCUMENT_HASH_COLLISION).
   * This is the write-time half of "read-time verification" (M1-05 row 11).
   */
  private async verifyHashAgainstDocument(claimedHash: string, document: unknown): Promise<void> {
    let computed: string;
    try {
      computed = await hashDocument(document, serverDigest);
    } catch {
      throw new PersistenceError("EDIT_DOCUMENT_INVALID", "Edit document failed canonical validation");
    }
    if (computed !== claimedHash) {
      throw new PersistenceError(
        "DOCUMENT_HASH_COLLISION",
        "Declared revision hash does not match the document content",
      );
    }
  }

  private mapRevisionError(e: unknown, revision: number): PersistenceError {
    if (e instanceof PersistenceError) return e;
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2002") {
        // (clipId, revision) or (clipId, idempotencyKey) unique violation.
        return new PersistenceError(
          "REVISION_CONFLICT",
          `An edit revision ${revision} already exists for this clip`,
        );
      }
      if (e.code === "P2003" || e.code === "P2025") {
        return new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
      }
    }
    return new PersistenceError("PERSISTENCE_INTERNAL", "Failed to write edit revision");
  }

  private toRecord(r: {
    id: string;
    clipId: string;
    revision: number;
    hash: string;
    document: Prisma.JsonValue;
    idempotencyKey: string | null;
    createdBy: string | null;
    createdAt: Date;
  }): EditRevisionRecord {
    return {
      id: r.id,
      clipId: r.clipId,
      revision: r.revision,
      hash: r.hash,
      document: r.document,
      idempotencyKey: r.idempotencyKey,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    };
  }
}
