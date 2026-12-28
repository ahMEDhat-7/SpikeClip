import { SceneGenerationService } from "../scene-generation.service";

function createMockSourceRepo(overrides: { source?: Record<string, unknown> | null } = {}) {
  const source = overrides.source ?? {
    id: "source-1",
    projectId: "project-1",
    youtubeVideoId: "abc123",
    youtubeUrl: "https://youtube.com/watch?v=abc123",
    publishedAt: "2026-01-01T00:00:00Z",
    sourceStatus: "ready",
  };
  return {
    findById: jest.fn().mockImplementation(() => Promise.resolve(source)),
    update: jest.fn().mockResolvedValue(undefined),
    findByProjectId: jest.fn().mockResolvedValue([]),
    findByProjectIdAndVideoId: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

function createMockSceneRepo() {
  return {
    create: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn().mockResolvedValue(null),
    findByProjectId: jest.fn().mockResolvedValue([]),
    findBySourceId: jest.fn().mockResolvedValue([]),
    update: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
    countByProjectId: jest.fn().mockResolvedValue(0),
  };
}

function createMockYouTube(
  _legacyHeatmap: Array<{ start_time: number; end_time: number; value: number }> = [],
  durationSeconds?: number,
) {
  const duration = durationSeconds === undefined
    ? ""
    : `PT${Math.floor(durationSeconds / 60)}M${durationSeconds % 60}S`;
  return {
    getPublicVideo: jest.fn().mockResolvedValue({
      id: "abc12345678",
      title: "Test video",
      description: "",
      thumbnailUrl: "",
      duration,
      publishedAt: "2026-01-01T00:00:00Z",
      viewCount: "100000",
      likeCount: "0",
      commentCount: "0",
      privacyStatus: "public",
      channelTitle: "Test Channel",
    }),
    getVideoRetention: jest.fn().mockResolvedValue([]),
  };
}

describe("SceneGenerationService", () => {
  it("generates scenes from official metadata duration", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 180);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result.sourceStatus).toBe("completed");
    expect(result.sceneCount).toBeGreaterThanOrEqual(1);
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", { sourceStatus: "analyzing" });
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", expect.objectContaining({ sourceStatus: "completed" }));
    expect(sceneRepo.create).toHaveBeenCalled();
  });

  it("returns error status when no heatmap data and no duration for fallback", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 0);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result.sourceStatus).toBe("error");
    expect(result.sceneCount).toBe(0);
    expect(sceneRepo.create).not.toHaveBeenCalled();
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({ sourceStatus: "error" }),
    );
  });

  it("falls back to duration-based scene discovery when no heatmap data", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 180);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result.sourceStatus).toBe("completed");
    expect(result.sceneCount).toBe(3);
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({ sourceStatus: "completed" }),
    );
    expect(sceneRepo.create).toHaveBeenCalledTimes(3);
    expect(sceneRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "project-1",
        sourceId: "source-1",
        rank: 1,
        analysisJson: expect.objectContaining({ confidence: "fallback_uniform" }),
      }),
    );
  });

  it("uses creator-authorized Analytics retention candidates before duration fallback", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const youtube = createMockYouTube([], 180);
    youtube.getVideoRetention.mockResolvedValue([
      { elapsedVideoTimeRatio: 0.0, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.1, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.2, audienceWatchRatio: 1.2, relativeRetentionPerformance: 0.9 },
      { elapsedVideoTimeRatio: 0.3, audienceWatchRatio: 1.1, relativeRetentionPerformance: 0.8 },
      { elapsedVideoTimeRatio: 0.4, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.5, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.6, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.7, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.8, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
      { elapsedVideoTimeRatio: 0.9, audienceWatchRatio: 0.1, relativeRetentionPerformance: 0.2 },
    ]);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      youtube as any,
    );

    const result = await service.generateScenes("project-1", "source-1", "owner-1");

    expect(youtube.getVideoRetention).toHaveBeenCalledWith(
      "owner-1",
      "abc123",
      "2026-01-01",
      expect.any(String),
    );
    expect(result.sourceStatus).toBe("completed");
    const created = sceneRepo.create.mock.calls.map(
      (call: unknown[]) => call[0] as { analysisJson: Record<string, unknown> },
    );
    expect(created.some((scene) => scene.analysisJson.discovery === "youtube_analytics_retention")).toBe(true);
    expect(created.some((scene) => scene.analysisJson.discovery === "fallback")).toBe(false);
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({
        analyticsJson: expect.objectContaining({
          retention: expect.objectContaining({
            status: "available",
            provider: "youtube-analytics",
            sampleCount: 10,
          }),
        }),
      }),
    );
  });

  it("continues with explicitly labelled fallback when creator retention is unavailable", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const youtube = createMockYouTube([], 180);
    youtube.getVideoRetention.mockRejectedValue(new Error("Forbidden: analytics scope unavailable"));

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      youtube as any,
    );

    const result = await service.generateScenes("project-1", "source-1", "owner-1");

    expect(result.sourceStatus).toBe("completed");
    expect(sceneRepo.create).toHaveBeenCalled();
    const created = sceneRepo.create.mock.calls.map(
      (call: unknown[]) => call[0] as { analysisJson: Record<string, unknown> },
    );
    expect(created.every((scene) => scene.analysisJson.discovery === "fallback")).toBe(true);
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({
        analyticsJson: expect.objectContaining({
          retention: expect.objectContaining({ status: "unavailable", sampleCount: 0 }),
        }),
      }),
    );
  });

  it("throws when source not found", async () => {
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube();
    const sourceRepo = {
      findById: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue(undefined),
    };

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    await expect(service.generateScenes("project-1", "missing")).rejects.toThrow("Source not found");
  });

  it("throws when source belongs to different project", async () => {
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube();
    const sourceRepo = {
      findById: jest.fn().mockResolvedValue({ id: "source-1", projectId: "other-project", youtubeUrl: "url" }),
      update: jest.fn().mockResolvedValue(undefined),
    };

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    await expect(service.generateScenes("project-1", "source-1")).rejects.toThrow("Source not found");
  });

  it("sets error status when official metadata lookup fails", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = {
      getPublicVideo: jest.fn().mockRejectedValue(new Error("Network timeout")),
    };

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
    );

    await expect(service.generateScenes("project-1", "source-1")).rejects.toThrow("Network timeout");
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", expect.objectContaining({
      sourceStatus: "error",
      errorMessage: "Network timeout",
    }));
  });

  // ── B3: transcript-driven semantic candidates ─────────────────────────────

  function rankedMoment(
    id: string,
    startSec: number,
    endSec: number,
    score = 55,
  ) {
    return {
      id,
      startSec,
      endSec,
      strategy: "semantic" as const,
      signals: [
        { factor: "hook" as const, score: 0.8, reasons: ["opens with a question at 00:00"] },
        { factor: "narrative" as const, score: 0.4, reasons: ["question is answered at 00:05"] },
        { factor: "standalone" as const, score: 0.6, reasons: ["ends on a sentence boundary at 00:30"] },
        { factor: "engagement" as const, score: 0.2, reasons: [] },
        { factor: "contextDependency" as const, score: 0, reasons: [] },
      ],
      evidence: [
        {
          strategy: "semantic" as const,
          factor: "hook" as const,
          score: 0.8,
          detail: "opens with a question at 00:00",
          sourceStartSec: startSec,
          sourceEndSec: endSec,
        },
      ],
      baseScore: score / 100,
      rank: 1,
      score,
      explanation: `semantic candidate ${id}: opens with a question at 00:00.`,
      objective: "general" as const,
      weightsVersion: "1",
    };
  }

  function createMomentsService(moments: ReturnType<typeof rankedMoment>[], status = "ok") {
    return {
      discover: jest.fn().mockResolvedValue({
        sourceId: "source-1",
        status,
        transcriptAvailable: status === "ok",
        contentMapId: "cm-1",
        contentMapVersion: 1,
        provider: "openai-compatible",
        model: "whisper-1",
        language: "en",
        objective: "general",
        weightsVersion: "1",
        discoveredCount: moments.length,
        momentCount: moments.length,
        moments,
      }),
    };
  }

  it("appends semantic candidates that no retention signal already covers", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 180);
    const moments = createMomentsService([
      rankedMoment("sem-a", 200, 240, 62),
      rankedMoment("sem-b", 10, 40, 40), // overlaps the duration fallback → dropped
    ]);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
      moments as never,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(moments.discover).toHaveBeenCalledWith("source-1", "general");
    const created = sceneRepo.create.mock.calls.map(
      (c: unknown[]) => c[0] as { analysisJson: Record<string, unknown>; score: number },
    );
    expect(result.sceneCount).toBe(created.length);
    expect(created.some((c) => c.analysisJson.discovery === "fallback")).toBe(true);
    expect(created.some((c) => c.analysisJson.discovery === "semantic")).toBe(true);

    const semantic = created.find((c) => c.analysisJson.discovery === "semantic");
    expect(semantic).toMatchObject({
      projectId: "project-1",
      sourceId: "source-1",
      startTime: 200,
      endTime: 240,
      duration: 40,
      rank: 4,
    });
    // Semantic candidates share one global score order with duration fallbacks.
    expect(semantic?.score).toBeCloseTo(0.62, 5);
    expect(semantic?.analysisJson).toMatchObject({
      objective: "general",
      weightsVersion: "1",
      contentMapVersion: 1,
      explanation: expect.stringContaining("semantic candidate"),
      evidence: expect.any(Array),
      signals: expect.any(Array),
    });
  });

  it("unified ranking (S-D D2): ranks are 1..n in non-increasing score order across strategies", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 180);
    const moments = createMomentsService([rankedMoment("sem-a", 200, 240, 62)]);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
      moments as never,
    );

    const result = await service.generateScenes("project-1", "source-1");
    expect(result.sceneCount).toBeGreaterThanOrEqual(2);

    const created = sceneRepo.create.mock.calls.map((c: unknown[]) => c[0] as { rank: number; score: number });
    for (let i = 0; i < created.length; i++) {
      expect(created[i].rank).toBe(i + 1); // contiguous 1..n
      if (i > 0) expect(created[i - 1].score).toBeGreaterThanOrEqual(created[i].score);
    }
    // The persisted score is the ranking input (0…1), not insertion order.
    expect(created.every((c) => typeof c.score === "number")).toBe(true);
  });

  it("keeps metadata fallback behaviour when transcript discovery finds nothing", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 180);
    const moments = createMomentsService([], "no_transcript");

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
      moments as never,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result.sourceStatus).toBe("completed");
    expect(result.sceneCount).toBe(sceneRepo.create.mock.calls.length);
    expect(sceneRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ analysisJson: expect.objectContaining({ discovery: "fallback" }) }),
    );
  });

  it("completes from semantic candidates alone when no retention signal exists", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 0);
    const moments = createMomentsService([rankedMoment("sem-only", 30, 75, 71)]);

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
      moments as never,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result).toEqual({ sceneCount: 1, sourceStatus: "completed" });
    expect(sceneRepo.create).toHaveBeenCalledTimes(1);
    expect(sceneRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: 30,
        endTime: 75,
        duration: 45,
        rank: 1,
        analysisJson: expect.objectContaining({ discovery: "semantic" }),
      }),
    );
  });

  it("still errors when no strategy produces a candidate", async () => {
    const sourceRepo = createMockSourceRepo();
    const sceneRepo = createMockSceneRepo();
    const ytdlp = createMockYouTube([], 0);
    const moments = createMomentsService([], "no_transcript");

    const service = new SceneGenerationService(
      sourceRepo as any,
      sceneRepo as any,
      ytdlp as any,
      moments as never,
    );

    const result = await service.generateScenes("project-1", "source-1");

    expect(result.sourceStatus).toBe("error");
    expect(sceneRepo.create).not.toHaveBeenCalled();
  });
});
