import {
  EXPORT_MANIFEST_FORMAT_VERSION,
  ExportManifestSchema,
  exportClipFilename,
  serializeExportManifest,
  type ExportManifest,
} from "../manifest";

function manifest(overrides: Partial<ExportManifest> = {}): ExportManifest {
  return {
    formatVersion: 1,
    generatedAt: "2026-12-15T10:00:00.000Z",
    generator: "spikeclip@1.0.0",
    project: { id: "project-1", name: "Q4 interviews" },
    source: {
      id: "source-1",
      youtubeVideoId: "abc123",
      youtubeUrl: "https://www.youtube.com/watch?v=abc123",
      title: "Full interview",
    },
    clips: [
      {
        renderId: "render-1",
        clipId: "clip-1",
        path: "clips/clip-01.mp4",
        bytes: 1024,
        durationMs: 32000,
        qaOutcome: "pass",
        qaChecksPassed: 13,
      },
    ],
    excluded: [{ renderId: "render-2", reason: "QA outcome fail" }],
    totalClipBytes: 1024,
    ...overrides,
  };
}

describe("ExportManifestSchema", () => {
  it("accepts a well-formed manifest", () => {
    expect(ExportManifestSchema.safeParse(manifest()).success).toBe(true);
  });

  it("rejects unknown keys so the contract cannot drift silently", () => {
    const result = ExportManifestSchema.safeParse({ ...manifest(), sneaky: true });
    expect(result.success).toBe(false);
  });

  it("rejects a package with no included clips", () => {
    const result = ExportManifestSchema.safeParse(manifest({ clips: [] }));
    expect(result.success).toBe(false);
  });

  it("only accepts packagable QA outcomes", () => {
    const bad = manifest();
    const broken = {
      ...bad,
      clips: [{ ...bad.clips[0], qaOutcome: "fail" }],
    };
    expect(ExportManifestSchema.safeParse(broken).success).toBe(false);
  });

  it("pins the format version", () => {
    expect(EXPORT_MANIFEST_FORMAT_VERSION).toBe(1);
    expect(ExportManifestSchema.safeParse(manifest({ formatVersion: 2 as unknown as 1 })).success).toBe(false);
  });

  it("requires source provenance or an explicit null", () => {
    const { source: _omitted, ...withoutSource } = manifest();
    expect(ExportManifestSchema.safeParse(withoutSource).success).toBe(false);
    expect(ExportManifestSchema.safeParse(manifest({ source: null })).success).toBe(true);
  });
});

describe("export helpers", () => {
  it("numbers clip filenames 1-based and zero-padded", () => {
    expect(exportClipFilename(0)).toBe("clip-01.mp4");
    expect(exportClipFilename(8)).toBe("clip-09.mp4");
    expect(exportClipFilename(11)).toBe("clip-12.mp4");
  });

  it("serializes stable, parseable JSON", () => {
    const bytes = serializeExportManifest(manifest());
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ExportManifest;
    expect(parsed).toEqual(manifest());
    expect(new TextDecoder().decode(bytes).endsWith("\n")).toBe(true);
    // Deterministic: same input → same bytes.
    expect([...serializeExportManifest(manifest())]).toEqual([...bytes]);
  });
});
