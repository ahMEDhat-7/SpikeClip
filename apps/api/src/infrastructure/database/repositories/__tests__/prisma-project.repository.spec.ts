import { PrismaProjectRepository } from "../prisma-project.repository";

/**
 * C3b — transactional project deletion (PRD §16 retention + the latent
 * Restrict-FK bug): the snapshot happens before any delete, children are
 * removed parents-last in the FK-safe order, and the project row goes last.
 */

const SOURCE_KEY = "sources/original.mp4";
const SCENE_KEY = "scenes/thumb.jpg";
const CLIP_KEY = "clips/output.mp4";
const PACKAGE_KEY = "exports/package.zip";
const RENDER_ASSET = "renders/r.mp4";
const PROXY_ASSET = "proxies/p.mp4";

interface FakeTx {
  tx: Record<string, { findMany: jest.Mock; deleteMany?: jest.Mock; create?: jest.Mock; delete?: jest.Mock }>;
  calls: string[];
  retentionCreate: jest.Mock;
  projectDelete: jest.Mock;
}

function makeTx(options: { withKeys: boolean }): FakeTx {
  const calls: string[] = [];
  const rows = (values: unknown[]) => jest.fn().mockResolvedValue(values);
  const deletable = (name: string, values: unknown[] = []) => ({
    findMany: rows(values),
    deleteMany: jest.fn().mockImplementation(() => {
      calls.push(name);
      return Promise.resolve({ count: 0 });
    }),
  });

  const keys = options.withKeys;
  const tx = {
    projectSource: deletable("projectSource", keys ? [{ storageKey: SOURCE_KEY }] : []),
    projectScene: deletable("projectScene", keys ? [{ storageKey: SCENE_KEY }] : []),
    generatedClip: deletable("generatedClip", keys ? [{ outputStorageKey: CLIP_KEY }] : []),
    exportPackage: deletable("exportPackage", keys ? [{ storageKey: PACKAGE_KEY }] : []),
    mediaAsset: deletable(
      "mediaAsset",
      keys
        ? [
            { kind: "render", storageKey: RENDER_ASSET },
            { kind: "proxy", storageKey: PROXY_ASSET },
            { kind: "source", storageKey: null }, // null keys never enter a bucket
          ]
        : [],
    ),
    renderJob: deletable("renderJob"),
    editRevision: deletable("editRevision"),
    contentMap: deletable("contentMap"),
    artifact: deletable("artifact"),
    retentionRecord: { findMany: rows([]), create: jest.fn().mockResolvedValue({}) },
    project: {
      findMany: rows([]),
      delete: jest.fn().mockImplementation(() => {
        calls.push("project");
        return Promise.resolve({});
      }),
    },
  };

  return {
    tx,
    calls,
    retentionCreate: tx.retentionRecord.create,
    projectDelete: tx.project.delete,
  };
}

function makeRepo(fake: FakeTx): PrismaProjectRepository {
  const prisma = {
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(fake.tx)),
  };
  return new PrismaProjectRepository(prisma as never);
}

describe("PrismaProjectRepository.delete (C3b retention snapshot)", () => {
  it("snapshots bucketed object keys before deleting anything", async () => {
    const fake = makeTx({ withKeys: true });

    await makeRepo(fake).delete("project-1");

    expect(fake.retentionCreate).toHaveBeenCalledTimes(1);
    const data = fake.retentionCreate.mock.calls[0][0] as {
      data: {
        projectId: string;
        sourceKeys: string[];
        renderKeys: string[];
        purgedAt: Date | null;
      };
    };
    expect(data.data.projectId).toBe("project-1");
    // source bucket: source media + timeline thumbnail + non-render assets
    expect([...data.data.sourceKeys].sort()).toEqual(
      [SOURCE_KEY, SCENE_KEY, PROXY_ASSET].sort(),
    );
    // render bucket: rendered clip output + export package + render asset
    expect([...data.data.renderKeys].sort()).toEqual(
      [CLIP_KEY, PACKAGE_KEY, RENDER_ASSET].sort(),
    );
    expect(data.data.purgedAt).toBeNull(); // purge is scheduled, not immediate
  });

  it("marks a keyless record purged immediately (nothing for the sweep to do)", async () => {
    const fake = makeTx({ withKeys: false });

    await makeRepo(fake).delete("project-1");

    const data = fake.retentionCreate.mock.calls[0][0] as {
      data: { sourceKeys: string[]; renderKeys: string[]; purgedAt: Date | null };
    };
    expect(data.data.sourceKeys).toEqual([]);
    expect(data.data.renderKeys).toEqual([]);
    expect(data.data.purgedAt).toBeInstanceOf(Date);
  });

  it("deletes children parents-last so every Restrict FK is gone first", async () => {
    const fake = makeTx({ withKeys: true });

    await makeRepo(fake).delete("project-1");

    // RenderJob/EditRevision are onDelete: Restrict against GeneratedClip;
    // Artifact is Restrict against MediaAsset. Order is the regression guard.
    expect(fake.calls).toEqual([
      "renderJob",
      "editRevision",
      "generatedClip",
      "exportPackage",
      "contentMap",
      "projectScene",
      "artifact",
      "mediaAsset",
      "projectSource",
      "project",
    ]);
    expect(fake.projectDelete).toHaveBeenCalledWith({ where: { id: "project-1" } });
  });

  it("runs the snapshot and every delete inside ONE transaction", async () => {
    const fake = makeTx({ withKeys: true });
    const repo = makeRepo(fake);

    await repo.delete("project-1");

    const prisma = (repo as unknown as { prisma: { $transaction: jest.Mock } }).prisma;
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(fake.retentionCreate.mock.invocationCallOrder[0]).toBeLessThan(
      fake.tx.renderJob.deleteMany!.mock.invocationCallOrder[0],
    );
  });
});
