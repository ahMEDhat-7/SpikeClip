import { BadRequestException } from "@nestjs/common";
import { SceneService } from "../scene.service";
import { ProjectAccessService } from "../../../application/services/project-access.service";
import { BudgetExceededError } from "../../../domain/exceptions/budget-exceeded.exception";

function createMockSceneRepo(scenes: unknown[] = []) {
  return {
    findById: jest.fn().mockResolvedValue(scenes[0] ?? null),
    findByProjectId: jest.fn().mockResolvedValue(scenes),
    findBySourceId: jest.fn().mockResolvedValue(scenes),
    create: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockImplementation((id: string, data: Record<string, unknown>) =>
      Promise.resolve({ id, ...data, toRaw: () => ({ id, ...data }) })
    ),
    delete: jest.fn().mockResolvedValue(undefined),
    countByProjectId: jest.fn().mockResolvedValue(scenes.length),
  };
}

function createMockSourceRepo(source: unknown = null) {
  return {
    findById: jest.fn().mockResolvedValue(source),
    update: jest.fn().mockResolvedValue(undefined),
    findByProjectId: jest.fn().mockResolvedValue([]),
    findByProjectIdAndVideoId: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

function createMockProjectRepo(
  project: unknown = { id: "project-1", userId: "user-1", organizationId: null },
) {
  return {
    findById: jest.fn().mockResolvedValue(project),
    create: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
    findByUserId: jest.fn().mockResolvedValue([]),
  };
}

function createMockQueueService() {
  return {
    addAnalysisJob: jest.fn().mockResolvedValue(undefined),
    addExportJob: jest.fn().mockResolvedValue(undefined),
    addSourceJob: jest.fn().mockResolvedValue("bull-job-1"),
    addSceneGenerationJob: jest.fn().mockResolvedValue("scene-bull-job-1"),
    getJobCounts: jest.fn().mockResolvedValue({
      analysis: { waiting: 0, active: 0, completed: 0, failed: 0 },
      export: { waiting: 0, active: 0, completed: 0, failed: 0 },
      source: { waiting: 0, active: 0, completed: 0, failed: 0 },
    }),
  };
}

/** Budget gate stub — allows spend unless a test overrides it. */
function createBudget() {
  return {
    assertWithinBudget: jest.fn().mockResolvedValue(undefined),
  };
}

/** Access service over a project repo stub; no organization memberships. */
function createService(
  sceneRepo: ReturnType<typeof createMockSceneRepo>,
  sourceRepo: ReturnType<typeof createMockSourceRepo>,
  project: unknown = { id: "project-1", userId: "user-1", organizationId: null },
  queue: ReturnType<typeof createMockQueueService>,
  budget: ReturnType<typeof createBudget> = createBudget(),
) {
  const projectRepo = createMockProjectRepo(project);
  const organizationRepo = { findMember: jest.fn().mockResolvedValue(null) };
  const access = new ProjectAccessService(projectRepo as never, organizationRepo as never);
  return new SceneService(
    sceneRepo as never,
    sourceRepo as never,
    queue as never,
    access as never,
    budget as never,
  );
}

describe("SceneService", () => {
  describe("list", () => {
    it("returns scenes for owned project", async () => {
      const sceneRepo = createMockSceneRepo([
        { id: "s1", projectId: "project-1", toRaw: () => ({ id: "s1" }) },
      ]);
      const service = createService(sceneRepo, createMockSourceRepo(), undefined, createMockQueueService());

      const result = await service.list("user-1", "project-1");
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("s1");
    });

    it("throws for unowned project", async () => {
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(),
        { id: "project-1", userId: "other-user", organizationId: null },
        createMockQueueService(),
      );

      await expect(service.list("user-1", "project-1")).rejects.toThrow("Project not found");
    });
  });

  describe("generateScenes", () => {
    it("enqueues scene generation job", async () => {
      const source = { id: "source-1", projectId: "project-1", sourceStatus: "ready" };
      const queueService = createMockQueueService();
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(source),
        undefined,
        queueService,
      );

      const result = await service.generateScenes("user-1", "project-1", "source-1");
      expect(result.status).toBe("pending");
      expect(result.bullJobId).toBe("scene-bull-job-1");
      expect(queueService.addSceneGenerationJob).toHaveBeenCalledWith({
        sourceId: "source-1",
        projectId: "project-1",
        userId: "user-1",
      });
    });

    it("returns already_running if source is analyzing", async () => {
      const source = { id: "source-1", projectId: "project-1", sourceStatus: "analyzing" };
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(source),
        undefined,
        createMockQueueService(),
      );

      const result = await service.generateScenes("user-1", "project-1", "source-1");
      expect(result.status).toBe("already_running");
    });

    it("throws for non-existent source", async () => {
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(null),
        undefined,
        createMockQueueService(),
      );

      await expect(service.generateScenes("user-1", "project-1", "missing")).rejects.toThrow("Source not found");
    });

    it("does not enqueue when the monthly budget is exhausted (C3c, PRD §16)", async () => {
      const source = { id: "source-1", projectId: "project-1", sourceStatus: "ready" };
      const queueService = createMockQueueService();
      const budget = {
        assertWithinBudget: jest.fn().mockRejectedValue(new BudgetExceededError("over-budget")),
      };
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(source),
        undefined,
        queueService,
        budget,
      );

      await expect(service.generateScenes("user-1", "project-1", "source-1")).rejects.toBeInstanceOf(
        BudgetExceededError,
      );
      expect(budget.assertWithinBudget).toHaveBeenCalledTimes(1);
      expect(queueService.addSceneGenerationJob).not.toHaveBeenCalled();
    });

    it("answers already_running without consulting the budget (no new spend)", async () => {
      const source = { id: "source-1", projectId: "project-1", sourceStatus: "analyzing" };
      const queueService = createMockQueueService();
      const budget = createBudget();
      const service = createService(
        createMockSceneRepo(),
        createMockSourceRepo(source),
        undefined,
        queueService,
        budget,
      );

      const result = await service.generateScenes("user-1", "project-1", "source-1");
      expect(result.status).toBe("already_running");
      expect(budget.assertWithinBudget).not.toHaveBeenCalled();
      expect(queueService.addSceneGenerationJob).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    it("updates scene times and recalculates duration", async () => {
      const scene = { id: "scene-1", projectId: "project-1", startTime: 10, endTime: 20, duration: 10, toRaw: () => ({ id: "scene-1" }) };
      const sceneRepo = createMockSceneRepo([scene]);
      const service = createService(sceneRepo, createMockSourceRepo(), undefined, createMockQueueService());

      await service.update("user-1", "project-1", "scene-1", { startTime: 5, endTime: 15 });
      expect(sceneRepo.update).toHaveBeenCalledWith("scene-1", expect.objectContaining({ duration: 10 }));
    });
  });

  describe("update time validation", () => {
    it("rejects negative, non-finite, or reversed scene ranges", async () => {
      const scene = { id: "scene-1", projectId: "project-1", sourceId: "source-1", startTime: 10, endTime: 20, duration: 10 };
      const sceneRepo = createMockSceneRepo([scene]);
      const service = createService(sceneRepo, createMockSourceRepo(), undefined, createMockQueueService());

      await expect(service.update("user-1", "project-1", "scene-1", { startTime: -1 })).rejects.toThrow(BadRequestException);
      await expect(service.update("user-1", "project-1", "scene-1", { endTime: Number.NaN })).rejects.toThrow(BadRequestException);
      await expect(service.update("user-1", "project-1", "scene-1", { startTime: 25, endTime: 15 })).rejects.toThrow(BadRequestException);
      expect(sceneRepo.update).not.toHaveBeenCalled();
    });

    it("recalculates duration when only one boundary changes", async () => {
      const scene = { id: "scene-1", projectId: "project-1", sourceId: "source-1", startTime: 10, endTime: 20, duration: 10 };
      const sceneRepo = createMockSceneRepo([scene]);
      const service = createService(sceneRepo, createMockSourceRepo(), undefined, createMockQueueService());

      await service.update("user-1", "project-1", "scene-1", { startTime: 5 });
      expect(sceneRepo.update).toHaveBeenCalledWith("scene-1", expect.objectContaining({ duration: 15 }));
    });
  });

  describe("remove", () => {
    it("deletes scene", async () => {
      const scene = { id: "scene-1", projectId: "project-1" };
      const sceneRepo = createMockSceneRepo([scene]);
      const service = createService(sceneRepo, createMockSourceRepo(), undefined, createMockQueueService());

      await service.remove("user-1", "project-1", "scene-1");
      expect(sceneRepo.delete).toHaveBeenCalledWith("scene-1");
    });
  });
});
