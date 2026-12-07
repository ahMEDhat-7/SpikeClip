/**
 * TECH-13 gate spike — legacy `GeneratedClip` ownership join (TECH-13).
 *
 * Evidence requirement (gate register §2 TECH-13):
 *   - Verified ownership join `GeneratedClip → Project → User`.
 *   - Query-level authorization test with two users in a test DB.
 *   - Cross-tenant read returns 404 (repository: null → controller 404).
 *   - `MediaAsset.projectId` / `Artifact.projectId` are never the sole
 *     authorization source: tenant reads re-join through
 *     `project.userId`.
 *
 * Runs against a dedicated database (default: `spikeclips_tech13` on the
 * compose Postgres, port 15432). Override with `TECH13_DATABASE_URL`.
 * This file is the gate SPIKE; M1-05 production repositories reuse the
 * same join shape asserted here (TEST-PERSIST-AUTHZ builds on it).
 */
import { PrismaClient } from "@prisma/client";

const TECH13_DATABASE_URL =
  process.env.TECH13_DATABASE_URL ??
  "postgresql://spikeclips:spikeclips_dev@127.0.0.1:15432/spikeclips_tech13";

const prisma = new PrismaClient({
  datasources: { db: { url: TECH13_DATABASE_URL } },
});

type TenantFixture = {
  user: { id: string };
  project: { id: string };
  source: { id: string };
  scene: { id: string };
  clip: { id: string };
};

function makeTag(): string {
  // stable-enough unique suffix per run; cleanup uses stored ids
  return Math.random().toString(36).slice(2, 10);
}

async function seedTenant(tag: string, email: string): Promise<TenantFixture> {
  const user = await prisma.user.create({
    data: { email, name: `Tech13 ${tag}` },
    select: { id: true },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, name: `tech13-project-${tag}` },
    select: { id: true },
  });
  const source = await prisma.projectSource.create({
    data: {
      projectId: project.id,
      youtubeVideoId: `vid-${tag}`,
      youtubeUrl: `https://www.youtube.com/watch?v=${tag}`,
      title: "tech13 source",
    },
    select: { id: true },
  });
  const scene = await prisma.projectScene.create({
    data: {
      projectId: project.id,
      sourceId: source.id,
      startTime: 0,
      endTime: 10,
      duration: 10,
    },
    select: { id: true },
  });
  const clip = await prisma.generatedClip.create({
    data: {
      projectId: project.id,
      sceneId: scene.id,
      sourceId: source.id,
    },
    select: { id: true },
  });
  return { user, project, source, scene, clip };
}

async function destroyTenant(t: TenantFixture): Promise<void> {
  // EditRevision/RenderJob reference the clip with Restrict: delete them first
  // (the same backstop the M1-05 409 retention guard relies on).
  await prisma.renderJob.deleteMany({ where: { clipId: t.clip.id } });
  await prisma.editRevision.deleteMany({ where: { clipId: t.clip.id } });
  await prisma.generatedClip.deleteMany({ where: { id: t.clip.id } });
  await prisma.projectScene.deleteMany({ where: { id: t.scene.id } });
  await prisma.projectSource.deleteMany({ where: { id: t.source.id } });
  await prisma.project.deleteMany({ where: { id: t.project.id } });
  await prisma.user.deleteMany({ where: { id: t.user.id } });
}

describe("TECH-13: GeneratedClip ownership join (two-tenant spike)", () => {
  let a: TenantFixture;
  let b: TenantFixture;
  const tag = makeTag();

  beforeAll(async () => {
    await prisma.$connect();
    a = await seedTenant(tag, `tech13-a-${tag}@spikeclip.test`);
    b = await seedTenant(`${tag}b`, `tech13-b-${tag}@spikeclip.test`);
  });

  afterAll(async () => {
    await destroyTenant(b);
    await destroyTenant(a);
    await prisma.$disconnect();
  });

  it("join GeneratedClip → Project → User resolves the correct owner", async () => {
    const row = await prisma.generatedClip.findFirst({
      where: { id: a.clip.id, project: { userId: a.user.id } },
      select: { id: true, project: { select: { id: true, userId: true } } },
    });
    expect(row).not.toBeNull();
    expect(row?.id).toBe(a.clip.id);
    expect(row?.project.userId).toBe(a.user.id);
  });

  it("cross-tenant clip read returns null (404 semantics)", async () => {
    const row = await prisma.generatedClip.findFirst({
      where: { id: a.clip.id, project: { userId: b.user.id } },
      select: { id: true },
    });
    expect(row).toBeNull();
  });

  it("same-projectId collision is impossible; a raw non-join findById is NOT used for auth", async () => {
    // A naive `findUnique({ where: { id } })` ignores ownership entirely;
    // the join query above is the authorization shape. Prove the risk by
    // showing the raw lookup WOULD leak cross-tenant, then show the
    // join-scoped lookup is what repositories must use.
    const naive = await prisma.generatedClip.findUnique({ where: { id: a.clip.id } });
    expect(naive?.id).toBe(a.clip.id); // naive lookup ignores tenant — banned for auth
    const scoped = await prisma.generatedClip.findFirst({
      where: { id: a.clip.id, project: { userId: b.user.id } },
      select: { id: true },
    });
    expect(scoped).toBeNull();
  });

  it("MediaAsset.projectId is index-only scoping, never the sole authz source", async () => {
    // A media row claiming tenant B's project id must only be visible to B
    // via the PROJECT→USER join — the clip join cannot rescue it, and a
    // row's projectId alone authorizes nothing (orphans are preserved, no FK).
    const assetForB = await prisma.mediaAsset.create({
      data: {
        projectId: b.project.id,
        kind: "source",
        bucket: "test-bucket",
        storageKey: `tech13/${tag}/b.mp4`,
        sha256: "a".repeat(64),
        bytes: BigInt(1),
        contentType: "video/mp4",
      },
      select: { id: true },
    });

    // The enforced repository pattern: MediaAsset has NO Project relation
    // field (projectId is index-only), so tenant reads must VERIFY that the
    // asset's projectId belongs to the tenant via the Project → User join,
    // then scope on the verified projectId.
    const ownedProjectId = async (assetId: string, tenantUserId: string): Promise<string | null> => {
      const row = await prisma.mediaAsset.findUnique({
        where: { id: assetId },
        select: { projectId: true },
      });
      const pid = row?.projectId;
      if (pid === null || pid === undefined) return null;
      const p = await prisma.project.findFirst({
        where: { id: pid, userId: tenantUserId },
        select: { id: true },
      });
      return p?.id ? pid : null;
    };

    // Tenant B sees it (projectId verified through the project join).
    expect(await ownedProjectId(assetForB.id, b.user.id)).toBe(b.project.id);

    // Tenant A does not — even though the projectId is a plain, guessable
    // string on the row, the join rejects it.
    expect(await ownedProjectId(assetForB.id, a.user.id)).toBeNull();

    // The projectId field alone carries no authority: an unscoped raw read
    // returns the row to any caller. The repository layer must never do this.
    const naive = await prisma.mediaAsset.findUnique({ where: { id: assetForB.id } });
    expect(naive?.projectId).toBe(b.project.id);

    await prisma.mediaAsset.delete({ where: { id: assetForB.id } });
  });

  it("render-revision path joins clip AND revision for tenant reads", async () => {
    // EditRevision has no projectId: its ONLY tenant path is the clip join.
    const rev = await prisma.editRevision.create({
      data: {
        clipId: a.clip.id,
        revision: 1,
        hash: "b".repeat(64),
        document: { documentType: "edit.v1", hash: "b".repeat(64) },
      },
      select: { id: true },
    });
    const scopedToA = await prisma.editRevision.findFirst({
      where: {
        id: rev.id,
        clip: { project: { userId: a.user.id } },
      },
      select: { id: true, clipId: true },
    });
    expect(scopedToA?.id).toBe(rev.id);
    const scopedToB = await prisma.editRevision.findFirst({
      where: {
        id: rev.id,
        clip: { project: { userId: b.user.id } },
      },
      select: { id: true },
    });
    expect(scopedToB).toBeNull();
  });
});
