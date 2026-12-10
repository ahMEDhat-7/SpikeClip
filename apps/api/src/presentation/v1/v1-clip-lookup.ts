/**
 * M1-10 — v1 tenant-scoped clip resolution (TECH-13 pattern).
 *
 * Every v1 route authorizes through `GeneratedClip → Project → User`.
 * Cross-tenant or absent ⇒ `V1ResourceNotFound` (HTTP 404, no existence
 * leak). The helper loads exactly the join columns needed.
 */
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { V1ResourceNotFound } from "./v1-exceptions";

export interface V1ClipOwner {
  readonly clipId: string;
  readonly projectId: string;
  readonly userId: string;
}

/** Load the clip and verify it belongs to `tenantUserId`, or 404. */
export async function loadOwnedClip(
  prisma: PrismaService,
  clipId: string,
  tenantUserId: string,
): Promise<V1ClipOwner> {
  const clip = await prisma.generatedClip.findUnique({
    where: { id: clipId },
    select: { id: true, projectId: true, project: { select: { userId: true } } },
  });
  if (clip === null || clip.project.userId !== tenantUserId) {
    throw new V1ResourceNotFound();
  }
  return { clipId: clip.id, projectId: clip.projectId, userId: clip.project.userId };
}
