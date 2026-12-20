import { Injectable } from "@nestjs/common";
import type { Prisma, Project as PrismaProjectRow } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { Project, createProject, type ProjectData } from "../../../domain/entities/project.entity";
import type { ProjectRepository } from "../../../domain/repositories/project.repository";

/**
 * S-B (B2): map a Prisma row to the domain shape, exposing the validated
 * settings snapshot as `settings` (the DB column stays `settingsJson`).
 */
function toProjectData(record: PrismaProjectRow): ProjectData {
  const { settingsJson, ...rest } = record;
  return { ...rest, settings: settingsJson ?? null };
}

/**
 * Object keys owned by a project, bucketed by retention window
 * (PRD §16: source media + proxies at 30 days, renders at 90 days).
 * MediaAsset kinds other than "render" (source/proxy/audio/thumbnail) are
 * derivatives of the source and follow the source bucket.
 */
async function snapshotStorageKeys(
  tx: Prisma.TransactionClient,
  projectId: string,
): Promise<{ sourceKeys: string[]; renderKeys: string[] }> {
  const source = new Set<string>();
  const render = new Set<string>();
  const add = (target: Set<string>, key: string | null): void => {
    if (key !== null && key !== "") target.add(key);
  };

  for (const row of await tx.projectSource.findMany({
    where: { projectId },
    select: { storageKey: true },
  })) {
    add(source, row.storageKey);
  }
  for (const row of await tx.projectScene.findMany({
    where: { projectId },
    select: { storageKey: true },
  })) {
    add(source, row.storageKey); // timeline thumbnails derive from the source
  }
  for (const row of await tx.generatedClip.findMany({
    where: { projectId },
    select: { outputStorageKey: true },
  })) {
    add(render, row.outputStorageKey);
  }
  for (const row of await tx.exportPackage.findMany({
    where: { projectId },
    select: { storageKey: true },
  })) {
    add(render, row.storageKey);
  }
  for (const row of await tx.mediaAsset.findMany({
    where: { projectId },
    select: { kind: true, storageKey: true },
  })) {
    add(row.kind === "render" ? render : source, row.storageKey);
  }

  return { sourceKeys: [...source], renderKeys: [...render] };
}

@Injectable()
export class PrismaProjectRepository implements ProjectRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Project | null> {
    const record = await this.prisma.project.findUnique({ where: { id } });
    return record ? createProject(toProjectData(record)) : null;
  }

  async findByUserId(userId: string): Promise<Project[]> {
    const records = await this.prisma.project.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    return records.map((r) => createProject(toProjectData(r)));
  }

  async findByOrganizationIds(organizationIds: string[]): Promise<Project[]> {
    if (organizationIds.length === 0) return [];
    const records = await this.prisma.project.findMany({
      where: { organizationId: { in: organizationIds } },
      orderBy: { createdAt: "desc" },
    });
    return records.map((r) => createProject(toProjectData(r)));
  }

  async create(data: {
    userId: string;
    name: string;
    description?: string;
    youtubeConnectionId?: string;
    organizationId?: string;
    settingsJson?: unknown;
  }): Promise<Project> {
    const record = await this.prisma.project.create({
      data: {
        userId: data.userId,
        name: data.name,
        description: data.description,
        youtubeConnectionId: data.youtubeConnectionId,
        // Omitting the key (rather than passing undefined) keeps the column
        // NULL for personal projects — Prisma treats the two differently.
        ...(data.organizationId !== undefined ? { organizationId: data.organizationId } : {}),
        ...(data.settingsJson !== undefined
          ? { settingsJson: data.settingsJson as Prisma.InputJsonValue }
          : {}),
      },
    });
    return createProject(toProjectData(record));
  }

  async update(
    id: string,
    data: Partial<{ name: string; description: string; status: string; settingsJson: unknown }>,
  ): Promise<Project> {
    const record = await this.prisma.project.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.settingsJson !== undefined
          ? { settingsJson: data.settingsJson as Prisma.InputJsonValue }
          : {}),
      },
    });
    return createProject(toProjectData(record));
  }

  /**
   * C3b — deletes the project AND every child row in one transaction,
   * snapshotting the object keys it owned into `RetentionRecord` first
   * (PRD §16 retention windows).
   *
   * The explicit order is load-bearing: `RenderJob.clipId`,
   * `RenderJob.editRevisionId` and `EditRevision.clipId` are `onDelete:
   * Restrict`, so a bare `project.delete` used to fail with a FK violation
   * for any project that had edit revisions or renders — deleting children
   * parents-last (render jobs → revisions → clips → … → project) is what
   * makes DELETE /projects/:id actually work for a processed project.
   */
  async delete(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { sourceKeys, renderKeys } = await snapshotStorageKeys(tx, id);

      await tx.retentionRecord.create({
        data: {
          projectId: id,
          sourceKeys,
          renderKeys,
          // Nothing to purge → mark done now so the sweep never touches it.
          purgedAt: sourceKeys.length === 0 && renderKeys.length === 0 ? new Date() : null,
        },
      });

      // Children first, parents last (FK-safe order; see interface doc).
      await tx.renderJob.deleteMany({ where: { clip: { projectId: id } } });
      await tx.editRevision.deleteMany({ where: { clip: { projectId: id } } });
      await tx.generatedClip.deleteMany({ where: { projectId: id } });
      await tx.exportPackage.deleteMany({ where: { projectId: id } });
      await tx.contentMap.deleteMany({ where: { projectId: id } });
      await tx.projectScene.deleteMany({ where: { projectId: id } });
      await tx.artifact.deleteMany({ where: { projectId: id } });
      await tx.mediaAsset.deleteMany({ where: { projectId: id } });
      await tx.projectSource.deleteMany({ where: { projectId: id } });
      await tx.project.delete({ where: { id } });
    });
  }

  async transferFromOrganization(organizationId: string, userId: string): Promise<number> {
    const result = await this.prisma.project.updateMany({
      where: { organizationId },
      data: { organizationId: null, userId },
    });
    return result.count;
  }
}
