/**
 * TECH-13 tenant verification helper for the v1 edit-document repositories
 * (spike: `repositories/__tests__/tech13-ownership.spec.ts`).
 *
 * Every clip-scoped read/write traverses `GeneratedClip → Project → User`.
 * A non-matching or missing row raises `ResourceNotFoundError` — 404
 * semantics, deliberately indistinguishable from "does not exist" (no
 * tenant-existence leak to cross-tenant callers).
 *
 * `MediaAsset.projectId` / `Artifact.projectId` are index-only scoping:
 * they carry no FK (orphans preserved by design) and are never the
 * authorization source. For those rows the tenant check is
 * `projectId → Project → User` (see `verifyProjectTenant`), matching the
 * spike's proven two-step pattern.
 */

export class ResourceNotFoundError extends Error {
  readonly code = "RESOURCE_NOT_FOUND" as const;

  constructor(message = "Resource not found") {
    super(message);
    this.name = "ResourceNotFoundError";
  }
}

/**
 * Verifies a clip (loaded with `project.userId`) belongs to the tenant.
 * The Prisma relation shape is `clip: { project: { userId } }`.
 */
export function verifyClipTenant(
  clip: { project: { userId: string } } | null,
  tenantUserId: string,
): void {
  if (clip === null || clip.project.userId !== tenantUserId) {
    throw new ResourceNotFoundError();
  }
}

/**
 * Verifies a plain `projectId` value (MediaAsset/Artifact rows) belongs to
 * the tenant via the `Project → User` join. Null/undefined projectId
 * (orphan, system rows) is never visible to tenants.
 */
export async function verifyProjectTenant(
  prisma: {
    project: {
      findFirst: (args: {
        where: { id: string; userId: string };
        select?: { id: true };
      }) => Promise<{ id: string } | null>;
    };
  },
  projectId: string | null | undefined,
  tenantUserId: string,
): Promise<string> {
  if (projectId === null || projectId === undefined) {
    throw new ResourceNotFoundError();
  }
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: tenantUserId },
    select: { id: true },
  });
  if (project === null) {
    throw new ResourceNotFoundError();
  }
  return projectId;
}
