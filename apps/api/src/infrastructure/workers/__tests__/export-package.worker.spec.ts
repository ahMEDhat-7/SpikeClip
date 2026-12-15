import { Readable } from "node:stream";
import { buildExportPackage, type ExportPackageDeps } from "../export-package.worker";
import type { PrismaService } from "../../database/prisma.service";
import type { StorageService } from "../../storage/storage.interface";

const PROJECT_ID = "project-1";
const EXPORT_ID = "export-1";

const RECORD = {
  id: EXPORT_ID,
  projectId: PROJECT_ID,
  status: "queued",
  clipCount: 0,
  includedCount: 0,
  excludedCount: 0,
  storageKey: null,
  bytes: null,
  manifestJson: null,
  errorMessage: null,
  attempt: 0,
  createdAt: new Date("2026-12-15T10:00:00.000Z"),
  updatedAt: new Date("2026-12-15T10:00:00.000Z"),
  completedAt: null,
};

interface RenderRow {
  id: string;
  status: string;
  qaOutcome: string | null;
  qaReport: unknown;
  clip: { id: string; duration: number | null };
  artifact: { mediaAsset: { storageKey: string } | null } | null;
}

function renderRow(overrides: Partial<RenderRow> = {}): RenderRow {
  return {
    id: "render-1",
    status: "completed",
    qaOutcome: "pass",
    qaReport: { outcome: "pass", checks: [{ status: "pass" }, { status: "pass" }] },
    clip: { id: "clip-1", duration: 32 },
    artifact: { mediaAsset: { storageKey: "renders/project-1/clip-1.mp4" } },
    ...overrides,
  };
}

type RecordOverride = Partial<{
  id: string;
  projectId: string;
  status: string;
  clipCount: number;
  includedCount: number;
  excludedCount: number;
  storageKey: string | null;
  bytes: number | null;
  manifestJson: unknown;
  errorMessage: string | null;
  attempt: number;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}>;

function createPrismaMock(options?: {
  record?: RecordOverride | null;
  renders?: RenderRow[];
  claimCount?: number;
}) {
  const record = { ...RECORD, ...(options?.record ?? {}) };
  const claimCount = options?.claimCount ?? 1;
  return {
    exportPackage: {
      findUnique: jest.fn().mockResolvedValue(options?.record === null ? null : record),
      updateMany: jest.fn().mockResolvedValue({ count: claimCount }),
      update: jest.fn().mockResolvedValue({ ...record, status: "ready" }),
    },
    project: {
      findUnique: jest.fn().mockResolvedValue({ id: PROJECT_ID, name: "Q4 interviews" }),
    },
    projectSource: {
      findFirst: jest.fn().mockResolvedValue({
        id: "source-1",
        youtubeVideoId: "abc123",
        youtubeUrl: "https://www.youtube.com/watch?v=abc123",
        title: "Full interview",
      }),
    },
    renderJob: {
      findMany: jest.fn().mockResolvedValue(options?.renders ?? [renderRow()]),
    },
  } as unknown as PrismaService & {
    exportPackage: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
    renderJob: { findMany: jest.Mock };
  };
}

function createStorageMock(options?: { unreadableKeys?: string[]; emptyKeys?: string[] }) {
  const unreadable = new Set(options?.unreadableKeys ?? []);
  const empty = new Set(options?.emptyKeys ?? []);
  const uploaded: Array<{ key: string; contentType: string; bytes: Buffer }> = [];
  const storage = {
    upload: jest.fn().mockImplementation(async (file: Buffer, key: string, contentType: string) => {
      uploaded.push({ key, contentType, bytes: file });
      return key;
    }),
    createReadStream: jest.fn().mockImplementation((key: string) => {
      if (unreadable.has(key)) {
        return new Readable({
          read() {
            this.destroy(new Error("ENOENT: artifact missing"));
          },
        });
      }
      if (empty.has(key)) return Readable.from([]);
      return Readable.from([Buffer.from(`fake-mp4:${key}`)]);
    }),
  } as unknown as StorageService;
  return { storage, uploaded };
}

function deps(prisma: PrismaService, storage: StorageService): ExportPackageDeps {
  return { prisma, storage };
}

describe("buildExportPackage (FR-017)", () => {
  it("packages only QA-validated renders and records the rest as excluded", async () => {
    const prisma = createPrismaMock({
      renders: [
        renderRow({ id: "render-ok", clip: { id: "clip-a", duration: 30 } }),
        renderRow({
          id: "render-fail",
          status: "completed",
          qaOutcome: "fail",
          clip: { id: "clip-b", duration: 30 },
        }),
        renderRow({
          id: "render-queued",
          status: "queued",
          qaOutcome: null,
          qaReport: null,
          artifact: null,
          clip: { id: "clip-c", duration: null },
        }),
      ],
    });
    const { storage, uploaded } = createStorageMock();

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(1);
    expect(uploaded[0].contentType).toBe("application/zip");
    expect(uploaded[0].key).toBe(`exports/${PROJECT_ID}/${EXPORT_ID}.zip`);
    // STORED entries are uncompressed, so names and manifest text are visible.
    const raw = uploaded[0].bytes;
    expect(raw.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(raw.includes(Buffer.from("clips/clip-01.mp4"))).toBe(true);
    expect(raw.includes(Buffer.from("metadata.json"))).toBe(true);
    expect(raw.includes(Buffer.from('"formatVersion": 1'))).toBe(true);

    const update = prisma.exportPackage.update as jest.Mock;
    expect(update).toHaveBeenCalledTimes(1);
    const data = update.mock.calls[0][0].data;
    expect(data.status).toBe("ready");
    expect(data.includedCount).toBe(1);
    expect(data.excludedCount).toBe(2);
    expect(data.clipCount).toBe(1);
    expect(data.bytes).toBe(raw.length);
    expect(data.storageKey).toBe(`exports/${PROJECT_ID}/${EXPORT_ID}.zip`);

    const manifest = data.manifestJson as {
      clips: Array<{ renderId: string; path: string; qaOutcome: string; qaChecksPassed: number | null }>;
      excluded: Array<{ renderId: string; reason: string }>;
      source: { youtubeVideoId: string } | null;
      project: { name: string };
    };
    expect(manifest.project.name).toBe("Q4 interviews");
    expect(manifest.source?.youtubeVideoId).toBe("abc123");
    expect(manifest.clips).toHaveLength(1);
    expect(manifest.clips[0]).toMatchObject({
      renderId: "render-ok",
      path: "clips/clip-01.mp4",
      qaOutcome: "pass",
      qaChecksPassed: 2,
    });
    expect(manifest.excluded.map((e) => e.renderId)).toEqual(["render-fail", "render-queued"]);
    for (const entry of manifest.excluded) expect(entry.reason.length).toBeGreaterThan(0);
  });

  it("is idempotent: a package already ready is skipped entirely", async () => {
    const prisma = createPrismaMock({ record: { status: "ready", storageKey: "exports/p/e.zip" } });
    const { storage, uploaded } = createStorageMock();

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(0);
    expect(prisma.exportPackage.updateMany).not.toHaveBeenCalled();
    expect(prisma.renderJob.findMany).not.toHaveBeenCalled();
    expect(prisma.exportPackage.update).not.toHaveBeenCalled();
  });

  it("does nothing when another delivery already owns the claim", async () => {
    const prisma = createPrismaMock({ claimCount: 0 });
    const { storage, uploaded } = createStorageMock();

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(0);
    expect(prisma.renderJob.findMany).not.toHaveBeenCalled();
    expect(prisma.exportPackage.update).not.toHaveBeenCalled();
  });

  it("records a sanitized failure when no render is eligible", async () => {
    const prisma = createPrismaMock({
      renders: [renderRow({ status: "running", qaOutcome: null, qaReport: null, artifact: null })],
    });
    const { storage, uploaded } = createStorageMock();

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(0);
    expect(prisma.exportPackage.update).not.toHaveBeenCalled();
    const failed = (prisma.exportPackage.updateMany as jest.Mock).mock.calls
      .map((call) => call[0].data)
      .find((data) => data.status === "failed");
    expect(failed).toBeDefined();
    expect(failed.errorMessage).toBe("No validated renders are available to package.");
    expect(failed.errorMessage).not.toMatch(/\/|storageKey|Error:/);
  });

  it("excludes an unreadable artifact instead of failing the whole package", async () => {
    const prisma = createPrismaMock({
      renders: [
        renderRow({ id: "render-bad", clip: { id: "clip-a", duration: 30 } }),
        renderRow({ id: "render-good", clip: { id: "clip-b", duration: 30 } }),
      ],
    });
    const { storage, uploaded } = createStorageMock({
      unreadableKeys: ["renders/bad.mp4"],
    });
    // Both rows share the same storage key in the fixture; make them distinct.
    (prisma.renderJob.findMany as jest.Mock).mockResolvedValue([
      renderRow({ id: "render-bad", artifact: { mediaAsset: { storageKey: "renders/bad.mp4" } } }),
      renderRow({ id: "render-good", artifact: { mediaAsset: { storageKey: "renders/good.mp4" } } }),
    ]);

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(1);
    const data = (prisma.exportPackage.update as jest.Mock).mock.calls[0][0].data;
    expect(data.includedCount).toBe(1);
    expect(data.excludedCount).toBe(1);
    const manifest = data.manifestJson as { excluded: Array<{ renderId: string; reason: string }> };
    expect(manifest.excluded).toEqual([
      { renderId: "render-bad", reason: "stored artifact could not be read" },
    ]);
  });

  it("fails when every artifact is unreadable rather than shipping an empty ZIP", async () => {
    const prisma = createPrismaMock();
    const { storage, uploaded } = createStorageMock({
      unreadableKeys: ["renders/project-1/clip-1.mp4"],
    });

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    expect(uploaded).toHaveLength(0);
    const failed = (prisma.exportPackage.updateMany as jest.Mock).mock.calls
      .map((call) => call[0].data)
      .find((data) => data.status === "failed");
    expect(failed?.errorMessage).toBe("No render artifact could be read for packaging.");
  });

  it("throws UnrecoverableError when the export row no longer exists", async () => {
    const prisma = createPrismaMock({ record: null });
    const { storage } = createStorageMock();

    await expect(buildExportPackage(deps(prisma, storage), EXPORT_ID)).rejects.toThrow(
      "no longer exists",
    );
    expect(prisma.exportPackage.updateMany).not.toHaveBeenCalled();
  });

  it("skips an empty stored artifact and keeps packaging the rest", async () => {
    const prisma = createPrismaMock({
      renders: [
        renderRow({ id: "render-empty", artifact: { mediaAsset: { storageKey: "renders/empty.mp4" } } }),
        renderRow({ id: "render-good", artifact: { mediaAsset: { storageKey: "renders/good.mp4" } } }),
      ],
    });
    const { storage } = createStorageMock({ emptyKeys: ["renders/empty.mp4"] });

    await buildExportPackage(deps(prisma, storage), EXPORT_ID);

    const data = (prisma.exportPackage.update as jest.Mock).mock.calls[0][0].data;
    expect(data.includedCount).toBe(1);
    expect(data.excludedCount).toBe(1);
    const manifest = data.manifestJson as { excluded: Array<{ renderId: string; reason: string }> };
    expect(manifest.excluded[0]).toEqual({
      renderId: "render-empty",
      reason: "stored artifact is empty",
    });
  });
});
