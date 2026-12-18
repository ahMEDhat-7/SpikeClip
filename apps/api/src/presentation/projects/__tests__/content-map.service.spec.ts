import { BadRequestException, NotFoundException } from "@nestjs/common";
import { ContentMapService } from "../content-map.service";
import { ProjectAccessService } from "../../../application/services/project-access.service";
import { BudgetExceededError } from "../../../domain/exceptions/budget-exceeded.exception";

function createProjectRepo(
  project: unknown = { id: "project-1", userId: "user-1", organizationId: null },
) {
  return {
    findById: jest.fn().mockResolvedValue(project),
  };
}

/** Budget gate stub — allows spend unless a test overrides it. */
function createBudget() {
  return {
    assertWithinBudget: jest.fn().mockResolvedValue(undefined),
  };
}

/** Access service over the project stub; no organization memberships. */
function createAccess(projectRepo: ReturnType<typeof createProjectRepo>) {
  const organizationRepo = { findMember: jest.fn().mockResolvedValue(null) };
  return new ProjectAccessService(projectRepo as never, organizationRepo as never);
}

function createSourceRepo(source: unknown) {
  return {
    findById: jest.fn().mockResolvedValue(source),
  };
}

function createQueueService() {
  return {
    addTranscriptionJob: jest.fn().mockResolvedValue("transcribe-bull-1"),
  };
}

function createPrisma(contentMap: unknown = null) {
  return {
    contentMap: {
      findFirst: jest.fn().mockResolvedValue(contentMap),
    },
  };
}

const CONFIRMED_SOURCE = {
  id: "source-1",
  projectId: "project-1",
  rightsConfirmed: true,
};

describe("ContentMapService", () => {
  describe("requestTranscription", () => {
    it("enqueues a transcription job for an owned, rights-confirmed source", async () => {
      const queue = createQueueService();
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      const result = await service.requestTranscription("user-1", "project-1", "source-1");

      expect(result).toEqual({ jobId: "transcribe-bull-1", status: "queued" });
      expect(queue.addTranscriptionJob).toHaveBeenCalledWith({
        projectId: "project-1",
        sourceId: "source-1",
      });
    });

    it("404s for a project owned by another user (no existence leak)", async () => {
      const queue = createQueueService();
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo({ id: "project-1", userId: "other-user", organizationId: null })) as never,
        createBudget() as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });

    it("404s when the source belongs to a different project", async () => {
      const queue = createQueueService();
      const service = new ContentMapService(
        createSourceRepo({ ...CONFIRMED_SOURCE, projectId: "project-2" }) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });

    it("404s for an unknown source", async () => {
      const queue = createQueueService();
      const service = new ContentMapService(
        createSourceRepo(null) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "missing")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });

    it("refuses transcription before rights confirmation (400)", async () => {
      const queue = createQueueService();
      const service = new ContentMapService(
        createSourceRepo({ ...CONFIRMED_SOURCE, rightsConfirmed: false }) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });

    it("does not enqueue when the monthly budget is exhausted (C3c, PRD §16)", async () => {
      const queue = createQueueService();
      const budget = {
        assertWithinBudget: jest.fn().mockRejectedValue(new BudgetExceededError("over-budget")),
      };
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo()) as never,
        budget as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        BudgetExceededError,
      );
      expect(budget.assertWithinBudget).toHaveBeenCalledTimes(1);
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });

    it("denies cross-tenant requests before the budget gate is even consulted", async () => {
      const queue = createQueueService();
      const budget = createBudget();
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        queue as never,
        createPrisma() as never,
        createAccess(createProjectRepo({ id: "project-1", userId: "other-user", organizationId: null })) as never,
        budget as never,
      );

      await expect(service.requestTranscription("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(budget.assertWithinBudget).not.toHaveBeenCalled();
      expect(queue.addTranscriptionJob).not.toHaveBeenCalled();
    });
  });

  describe("getContentMap", () => {
    const CONTENT_MAP = {
      id: "cm-1",
      projectId: "project-1",
      projectSourceId: "source-1",
      version: 2,
      provider: "openai-compatible",
      model: "whisper-1",
      language: "ar",
      segments: [{ start: 0, end: 1, text: "أهلا" }],
      provenanceJson: { provider: "openai-compatible" },
      createdAt: new Date("2026-01-01T00:00:00Z"),
    };

    it("returns the latest version for an owned source", async () => {
      const prisma = createPrisma(CONTENT_MAP);
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        createQueueService() as never,
        prisma as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      const result = await service.getContentMap("user-1", "project-1", "source-1");

      expect(result.id).toBe("cm-1");
      expect(result.version).toBe(2);
      expect(prisma.contentMap.findFirst).toHaveBeenCalledWith({
        where: { projectSourceId: "source-1" },
        orderBy: { version: "desc" },
      });
    });

    it("404s when no ContentMap exists yet", async () => {
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        createQueueService() as never,
        createPrisma(null) as never,
        createAccess(createProjectRepo()) as never,
        createBudget() as never,
      );

      await expect(service.getContentMap("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("404s cross-tenant reads before touching the ContentMap table", async () => {
      const prisma = createPrisma(CONTENT_MAP);
      const service = new ContentMapService(
        createSourceRepo(CONFIRMED_SOURCE) as never,
        createQueueService() as never,
        prisma as never,
        createAccess(createProjectRepo({ id: "project-1", userId: "other-user", organizationId: null })) as never,
        createBudget() as never,
      );

      await expect(service.getContentMap("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.contentMap.findFirst).not.toHaveBeenCalled();
    });
  });
});
