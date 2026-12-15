/**
 * M1-10 — v1 tenant-scoped clip resolution (TECH-13 pattern).
 *
 * Every v1 route authorizes through `GeneratedClip → Project → User`.
 * Cross-tenant or absent ⇒ `V1ResourceNotFound` (HTTP 404, no existence
 * leak). The helper loads exactly the join columns needed.
 */
import { NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import type { ProjectAccessService } from "../../application/services/project-access.service";
import { V1ResourceNotFound } from "./v1-exceptions";

export interface V1ClipOwner {
  readonly clipId: string;
  readonly projectId: string;
  /** Project creator — the revision/render tenancy key (shared per project). */
  readonly userId: string;
  /** Source of the clip; used to locate its ContentMap transcript (B7). */
  readonly sourceId: string;
}

/**
 * Load the clip and authorize the caller against its project (B7: the same
 * `ProjectAccessService` rule as every other project-scoped route, so
 * organization members with `edit`/`view` capabilities can use the editor —
 * not only the project creator).
 *
 * - clip missing or caller not a member → 404 (existence never leaks);
 * - member without the capability → 403 (they already know the project).
 */
export async function loadOwnedClip(
  prisma: PrismaService,
  access: ProjectAccessService,
  clipId: string,
  tenantUserId: string,
  capability: "view" | "edit",
): Promise<V1ClipOwner> {
  const clip = await prisma.generatedClip.findUnique({
    where: { id: clipId },
    select: {
      id: true,
      projectId: true,
      sourceId: true,
      project: { select: { userId: true } },
    },
  });
  if (clip === null) {
    throw new V1ResourceNotFound();
  }
  try {
    if (capability === "view") {
      await access.requireView(clip.projectId, tenantUserId);
    } else {
      await access.requireEdit(clip.projectId, tenantUserId);
    }
  } catch (error) {
    if (error instanceof NotFoundException) throw new V1ResourceNotFound();
    throw error;
  }
  return {
    clipId: clip.id,
    projectId: clip.projectId,
    userId: clip.project.userId,
    sourceId: clip.sourceId,
  };
}
