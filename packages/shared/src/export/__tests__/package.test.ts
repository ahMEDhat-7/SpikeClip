import { partitionRenderCandidates, type RenderCandidate } from "../package";

function candidate(overrides: Partial<RenderCandidate> = {}): RenderCandidate {
  return {
    renderId: "render-1",
    clipId: "clip-1",
    status: "completed",
    qaOutcome: "pass",
    qaChecksPassed: 13,
    hasArtifact: true,
    storageKey: "renders/project-1/clip-1.mp4",
    durationMs: 32_000,
    ...overrides,
  };
}

describe("partitionRenderCandidates (FR-017 \"only validated clips\")", () => {
  it("includes a completed render with a passing QA outcome and an artifact", () => {
    const { packagable, excluded } = partitionRenderCandidates([candidate()]);
    expect(excluded).toEqual([]);
    expect(packagable).toHaveLength(1);
    expect(packagable[0]).toMatchObject({
      renderId: "render-1",
      qaOutcome: "pass",
      storageKey: "renders/project-1/clip-1.mp4",
    });
  });

  it("includes pass_with_warnings renders (non-blocking anomalies)", () => {
    const { packagable, excluded } = partitionRenderCandidates([
      candidate({ qaOutcome: "pass_with_warnings" }),
    ]);
    expect(packagable).toHaveLength(1);
    expect(excluded).toEqual([]);
  });

  it("excludes renders that are not finished", () => {
    for (const status of ["queued", "running", "failed", "cancelling"]) {
      const { packagable, excluded } = partitionRenderCandidates([candidate({ status })]);
      expect(packagable).toEqual([]);
      expect(excluded[0]).toEqual({
        renderId: "render-1",
        reason: `render status is "${status}"`,
      });
    }
  });

  it("excludes renders with no stored artifact", () => {
    const noArtifact = partitionRenderCandidates([
      candidate({ hasArtifact: false, storageKey: null }),
    ]);
    expect(noArtifact.packagable).toEqual([]);
    expect(noArtifact.excluded[0]?.reason).toBe("render has no stored artifact");

    const missingKey = partitionRenderCandidates([candidate({ storageKey: null })]);
    expect(missingKey.packagable).toEqual([]);
    expect(missingKey.excluded[0]?.reason).toBe("render has no stored artifact");
  });

  it("excludes a failed or missing QA outcome and says which", () => {
    const failed = partitionRenderCandidates([candidate({ qaOutcome: "fail" })]);
    expect(failed.packagable).toEqual([]);
    expect(failed.excluded[0]?.reason).toBe('QA outcome "fail"');

    const missing = partitionRenderCandidates([candidate({ qaOutcome: null })]);
    expect(missing.packagable).toEqual([]);
    expect(missing.excluded[0]?.reason).toBe("no QA result for this render");
  });

  it("preserves input order so archive contents are deterministic", () => {
    const { packagable, excluded } = partitionRenderCandidates([
      candidate({ renderId: "a" }),
      candidate({ renderId: "b", status: "running" }),
      candidate({ renderId: "c" }),
    ]);
    expect(packagable.map((r) => r.renderId)).toEqual(["a", "c"]);
    expect(excluded.map((r) => r.renderId)).toEqual(["b"]);
  });

  it("returns empty partitions for an empty candidate set", () => {
    expect(partitionRenderCandidates([])).toEqual({ packagable: [], excluded: [] });
  });

  it("records a reason for every excluded render (nothing silently dropped)", () => {
    const { excluded } = partitionRenderCandidates([
      candidate({ renderId: "a", status: "failed" }),
      candidate({ renderId: "b", hasArtifact: false, storageKey: null }),
      candidate({ renderId: "c", qaOutcome: null }),
      candidate({ renderId: "d", storageKey: null }),
    ]);
    expect(excluded).toHaveLength(4);
    for (const entry of excluded) expect(entry.reason.length).toBeGreaterThan(0);
  });
});
