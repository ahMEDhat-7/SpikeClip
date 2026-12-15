import { SemanticMomentsService } from "../semantic-moments.service";
import type { ContentMapRepository, ContentMapRecord } from "../../../domain/repositories/content-map.repository";

function record(overrides: Partial<ContentMapRecord> = {}): ContentMapRecord {
  return {
    id: "cm-1",
    projectId: "project-1",
    projectSourceId: "source-1",
    version: 2,
    provider: "openai-compatible",
    model: "whisper-1",
    language: "en",
    segments: [
      { start: 0, end: 9, text: "Why did this happen?" },
      { start: 9, end: 24, text: "Because timing decides everything." },
    ],
    provenanceJson: {},
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function repoWith(recordOrNull: ContentMapRecord | null): ContentMapRepository {
  return {
    findLatestBySource: jest.fn().mockResolvedValue(recordOrNull),
  };
}

describe("SemanticMomentsService", () => {
  it("returns no_transcript when the source was never transcribed", async () => {
    const service = new SemanticMomentsService(repoWith(null));

    const result = await service.discover("source-1");

    expect(result.status).toBe("no_transcript");
    expect(result.transcriptAvailable).toBe(false);
    expect(result.moments).toEqual([]);
    expect(result.momentCount).toBe(0);
    expect(result.contentMapId).toBeNull();
  });

  it("discovers, consolidates and ranks transcript candidates", async () => {
    const service = new SemanticMomentsService(repoWith(record()));

    const result = await service.discover("source-1", "general");

    expect(result.status).toBe("ok");
    expect(result.transcriptAvailable).toBe(true);
    expect(result.contentMapId).toBe("cm-1");
    expect(result.contentMapVersion).toBe(2);
    expect(result.provider).toBe("openai-compatible");
    expect(result.momentCount).toBeGreaterThan(0);
    expect(result.moments[0].rank).toBe(1);
    expect(result.moments[0].objective).toBe("general");
    expect(result.moments[0].explanation).toContain("semantic candidate");
    // Evidence must be traceable to source timestamps (PRD principle 3).
    expect(result.moments[0].evidence.every((e) => e.sourceEndSec >= e.sourceStartSec)).toBe(true);
    // Consolidation can only reduce the candidate count.
    expect(result.discoveredCount).toBeGreaterThanOrEqual(result.momentCount);
  });

  it("carries the requested objective through to every ranked moment", async () => {
    const service = new SemanticMomentsService(repoWith(record()));

    const result = await service.discover("source-1", "storytelling");

    expect(result.objective).toBe("storytelling");
    for (const moment of result.moments) expect(moment.objective).toBe("storytelling");
  });

  it("accepts both persisted transcript shapes (flat array and wrapped result)", async () => {
    const flat = new SemanticMomentsService(repoWith(record()));
    const wrapped = new SemanticMomentsService(
      repoWith(
        record({
          segments: {
            language: "en",
            segments: [
              { start: 0, end: 9, text: "Why did this happen?" },
              { start: 9, end: 24, text: "Because timing decides everything." },
            ],
          },
        }),
      ),
    );

    await expect(flat.discover("source-1")).resolves.toMatchObject({ status: "ok" });
    await expect(wrapped.discover("source-1")).resolves.toMatchObject({ status: "ok" });
  });

  it("never lets a corrupt stored transcript reach discovery", async () => {
    const service = new SemanticMomentsService(
      repoWith(record({ segments: { segments: [{ start: "nope" }] } })),
    );

    const result = await service.discover("source-1");

    expect(result.status).toBe("invalid_transcript");
    expect(result.moments).toEqual([]);
    expect(result.momentCount).toBe(0);
  });

  it("treats a malformed transcript as unavailable rather than crashing", async () => {
    const service = new SemanticMomentsService(repoWith(record({ segments: null })));

    await expect(service.discover("source-1")).resolves.toMatchObject({
      status: "invalid_transcript",
      moments: [],
    });
  });
});
