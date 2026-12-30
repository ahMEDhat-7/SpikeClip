import { createHmac } from "node:crypto";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ExportPackageService } from "../export-package.service";
import { ExportDownloadSigner } from "../../../infrastructure/auth/export-download-signer";
import type { ProjectRepository } from "../../../domain/repositories/project.repository";
import type { OrganizationRepository } from "../../../domain/repositories/organization.repository";
import { ProjectAccessService } from "../project-access.service";
import type { AuditService } from "../audit.service";
import type {
  ExportPackageRecord,
  ExportPackageRepository,
} from "../../../domain/repositories/export-package.repository";
import type { QueueService } from "../../../domain/services/queue";
import type { RenderCandidate } from "@spikeclip/shared";

const USER_ID = "user-1";
const OTHER_USER_ID = "user-2";
const PROJECT_ID = "project-1";
const EXPORT_ID = "export-1";

function record(overrides: Partial<ExportPackageRecord> = {}): ExportPackageRecord {
  return {
    id: EXPORT_ID,
    projectId: PROJECT_ID,
    status: "queued",
    clipCount: 2,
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
    ...overrides,
  };
}

function candidate(overrides: Partial<RenderCandidate> = {}): RenderCandidate {
  return {
    renderId: "render-1",
    clipId: "clip-1",
    status: "completed",
    qaOutcome: "pass",
    qaChecksPassed: 13,
    hasArtifact: true,
    storageKey: "renders/project-1/clip-1.mp4",
    durationMs: 30_000,
    ...overrides,
  };
}

interface Harness {
  service: ExportPackageService;
  projectRepo: { findById: jest.Mock };
  exportRepo: {
    create: jest.Mock;
    findById: jest.Mock;
    listByProject: jest.Mock;
    findActiveByProject: jest.Mock;
    update: jest.Mock;
    findRenderCandidates: jest.Mock;
  };
  queue: { addExportPackageJob: jest.Mock };
  prisma: {
    $transaction: jest.Mock;
    outboxEvent: { create: jest.Mock; updateMany: jest.Mock };
  };
  transaction: {
    $queryRawUnsafe: jest.Mock;
    exportPackage: { findFirst: jest.Mock; create: jest.Mock };
    outboxEvent: { create: jest.Mock };
  };
}

type ProjectFixture = { id: string; userId: string; organizationId: string | null };

function createHarness(options?: { projects?: Record<string, ProjectFixture> }): Harness {
  const projects: Record<string, ProjectFixture> = options?.projects ?? {
    [PROJECT_ID]: { id: PROJECT_ID, userId: USER_ID, organizationId: null },
  };
  // Personal-project fixtures: no organization, so the access service only
  // ever compares `project.userId` with the caller.
  const projectRepo = {
    findById: jest.fn(async (id: string) => projects[id] ?? null),
  };
  const organizationRepo = {
    findMember: jest.fn(async () => null),
  };
  const exportRepo = {
    create: jest.fn(async (data: { projectId: string; clipCount: number }) =>
      record({ ...data, id: EXPORT_ID }),
    ),
    findById: jest.fn(async () => record()),
    listByProject: jest.fn(async () => [record()]),
    findActiveByProject: jest.fn(async () => null),
    update: jest.fn(async (_id: string, data: Partial<ExportPackageRecord>) => record(data)),
    findRenderCandidates: jest.fn(async () => [candidate()]),
  };
  const queue = { addExportPackageJob: jest.fn(async () => "job-1") };
  const transaction = {
    $queryRawUnsafe: jest.fn(async () => []),
    exportPackage: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async (args: { data: { projectId: string; clipCount: number } }) =>
        record(args.data)),
    },
    outboxEvent: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction)),
    outboxEvent: {
      create: transaction.outboxEvent.create,
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  const signer = new ExportDownloadSigner(() => "test-secret");
  const access = new ProjectAccessService(
    projectRepo as unknown as ProjectRepository,
    organizationRepo as unknown as OrganizationRepository,
  );
  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
  const service = new ExportPackageService(
    exportRepo as unknown as ExportPackageRepository,
    queue as unknown as QueueService,
    access,
    audit,
    prisma as never,
    signer,
  );
  return { service, projectRepo, exportRepo, queue, prisma, transaction };
}

describe("ExportPackageService.create (FR-017)", () => {
  it("404s an unknown project without revealing whether it exists", async () => {
    const { service } = createHarness();
    await expect(service.create(USER_ID, "nope")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("404s a project owned by another user (no cross-tenant probing)", async () => {
    const { service } = createHarness();
    await expect(service.create(OTHER_USER_ID, PROJECT_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("rejects when no QA-validated render exists yet", async () => {
    const { service, exportRepo, queue } = createHarness();
    exportRepo.findRenderCandidates.mockResolvedValue([
      candidate({ status: "running", qaOutcome: null }),
    ]);

    await expect(service.create(USER_ID, PROJECT_ID)).rejects.toBeInstanceOf(BadRequestException);
    expect(exportRepo.create).not.toHaveBeenCalled();
    expect(queue.addExportPackageJob).not.toHaveBeenCalled();
  });

  it("persists a row and enqueues packaging (never builds inline)", async () => {
    const { service, exportRepo, queue, prisma, transaction } = createHarness();
    exportRepo.findRenderCandidates.mockResolvedValue([
      candidate({ renderId: "a" }),
      candidate({ renderId: "b", status: "queued", qaOutcome: null, hasArtifact: false, storageKey: null }),
    ]);

    const created = await service.create(USER_ID, PROJECT_ID);

    expect(exportRepo.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.$queryRawUnsafe).toHaveBeenCalledWith(
      'SELECT "id" FROM "Project" WHERE "id" = $1 FOR UPDATE',
      PROJECT_ID,
    );
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: "export.package.requested",
        aggregateId: EXPORT_ID,
        schemaVersion: 1,
        dedupeKey: `export.package.requested:${EXPORT_ID}`,
        payload: { exportId: EXPORT_ID },
      }),
    }));
    expect(queue.addExportPackageJob).toHaveBeenCalledWith({ exportId: EXPORT_ID });
    expect(created.id).toBe(EXPORT_ID);
    expect(created.clipCount).toBe(1);
  });

  it("keeps durable dispatch intent when Redis cannot accept the job", async () => {
    const { service, exportRepo, queue, prisma } = createHarness();
    queue.addExportPackageJob.mockRejectedValue(new Error("Redis unavailable"));

    await expect(service.create(USER_ID, PROJECT_ID)).resolves.toMatchObject({ id: EXPORT_ID });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.outboxEvent.create).toHaveBeenCalled();
    expect(prisma.outboxEvent.updateMany).not.toHaveBeenCalled();
    expect(exportRepo.update).not.toHaveBeenCalled();
  });

  it("rechecks active packages under the project lock to prevent concurrent duplicates", async () => {
    const { service, queue, transaction, prisma } = createHarness();
    transaction.exportPackage.findFirst.mockResolvedValue(record({ id: "already-active", status: "running" }));

    const result = await service.create(USER_ID, PROJECT_ID);

    expect(result).toMatchObject({ id: "already-active", status: "running" });
    expect(transaction.exportPackage.create).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
    // The deterministic queue ID makes this harmless if the existing package
    // already has a pending delivery; the relay remains the durable fallback.
    expect(queue.addExportPackageJob).toHaveBeenCalledWith({ exportId: "already-active" });
  });

  it("returns the in-flight package instead of piling up duplicates", async () => {
    const { service, exportRepo, queue } = createHarness();
    exportRepo.findActiveByProject.mockResolvedValue(record({ status: "running" }));

    const result = await service.create(USER_ID, PROJECT_ID);

    expect(result.status).toBe("running");
    expect(exportRepo.create).not.toHaveBeenCalled();
    expect(queue.addExportPackageJob).not.toHaveBeenCalled();
  });
});

describe("ExportPackageService reads", () => {
  it("lists packages only for the owning project", async () => {
    const { service, exportRepo } = createHarness();
    await expect(service.list(USER_ID, PROJECT_ID)).resolves.toHaveLength(1);
    expect(exportRepo.listByProject).toHaveBeenCalledWith(PROJECT_ID, 20);

    await expect(service.list(OTHER_USER_ID, PROJECT_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(exportRepo.listByProject).not.toHaveBeenCalledWith(OTHER_USER_ID, expect.anything());
  });

  it("404s a detail read across tenants", async () => {
    const { service } = createHarness();
    await expect(service.get(USER_ID, EXPORT_ID)).resolves.toMatchObject({ id: EXPORT_ID });
    await expect(service.get(OTHER_USER_ID, EXPORT_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("404s an unknown export id", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(null);
    await expect(service.get(USER_ID, EXPORT_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("ExportPackageService.issueDownload", () => {
  it("refuses to sign a package that is not ready", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(record({ status: "running" }));

    await expect(service.issueDownload(USER_ID, EXPORT_ID)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("issues a short-lived signed URL for a ready package", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(
      record({
        status: "ready",
        storageKey: `exports/${PROJECT_ID}/${EXPORT_ID}.zip`,
        bytes: 4096,
      }),
    );

    const issued = await service.issueDownload(USER_ID, EXPORT_ID);

    expect(issued.url).toContain(`/api/projects/${PROJECT_ID}/exports/${EXPORT_ID}/file?`);
    expect(issued.url).toContain("expires=");
    expect(issued.url).toContain("sig=");
    expect(issued.expires).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(issued.filename).toBe(`spikeclip-export-${EXPORT_ID.slice(0, 8)}.zip`);
  });

  it("404s an issued download across tenants", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(
      record({ status: "ready", storageKey: "exports/p/e.zip", bytes: 10 }),
    );
    await expect(service.issueDownload(OTHER_USER_ID, EXPORT_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe("ExportPackageService.resolveFile (signature-gated route)", () => {
  const EXPIRES = String(Math.floor(Date.now() / 1000) + 300);

  function sigFor(exportId: string, expires: string): string {
    return createHmac("sha256", "test-secret")
      .update(`export:${exportId}:${expires}`)
      .digest("hex")
      .slice(0, 32);
  }

  it("rejects a missing or malformed signature before any storage lookup", async () => {
    const { service, exportRepo } = createHarness();

    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, EXPIRES, undefined)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, EXPIRES, "zz")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, "not-a-number", "00")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(exportRepo.findById).not.toHaveBeenCalled();
  });

  it("rejects an expired signature", async () => {
    const { service } = createHarness();
    const past = String(Math.floor(Date.now() / 1000) - 10);
    const sig = sigFor(EXPORT_ID, past);

    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, past, sig)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("404s when the path project does not own the export", async () => {
    const { service } = createHarness();
    const sig = sigFor(EXPORT_ID, EXPIRES);

    await expect(service.resolveFile("other-project", EXPORT_ID, EXPIRES, sig)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("404s a package that is not ready", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(record({ status: "running" }));
    const sig = sigFor(EXPORT_ID, EXPIRES);

    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, EXPIRES, sig)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("returns the storage key and filename for a valid signature", async () => {
    const { service, exportRepo } = createHarness();
    exportRepo.findById.mockResolvedValue(
      record({ status: "ready", storageKey: `exports/${PROJECT_ID}/${EXPORT_ID}.zip` }),
    );
    const sig = sigFor(EXPORT_ID, EXPIRES);

    const file = await service.resolveFile(PROJECT_ID, EXPORT_ID, EXPIRES, sig);

    expect(file.storageKey).toBe(`exports/${PROJECT_ID}/${EXPORT_ID}.zip`);
    expect(file.filename).toBe(`spikeclip-export-${EXPORT_ID.slice(0, 8)}.zip`);
  });

  it("rejects a signature minted for a different export", async () => {
    const { service } = createHarness();
    const sig = sigFor("another-export", EXPIRES);

    await expect(service.resolveFile(PROJECT_ID, EXPORT_ID, EXPIRES, sig)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
