import {
  isClipExportJobContract,
  isExportPackageJobContract,
  isHeatmapJobContract,
  isSceneGenerationJobContract,
  isSourceJobContract,
  isTranscriptionJobContract,
} from "../queue-payload-contracts";

describe("legacy BullMQ payload contracts", () => {
  it("accepts only bounded source jobs", () => {
    expect(isSourceJobContract({ jobId: "job-1", userId: "user-1", start: 0, end: 10 })).toBe(true);
    expect(isSourceJobContract({ jobId: "job-1", userId: "user-1", start: -1, end: 10 })).toBe(false);
    expect(isSourceJobContract({ jobId: "job-1", userId: "user-1", start: 0, end: 10, admin: true })).toBe(false);
  });

  it("rejects incomplete or extended scene-generation jobs", () => {
    expect(isSceneGenerationJobContract({ sourceId: "s", projectId: "p", userId: "u" })).toBe(true);
    expect(isSceneGenerationJobContract({ sourceId: "s", projectId: "p" })).toBe(false);
    expect(isSceneGenerationJobContract({ sourceId: "s", projectId: "p", userId: "u", url: "https://example.com" })).toBe(false);
  });

  it("accepts only HTTPS YouTube analysis URLs", () => {
    expect(isHeatmapJobContract({ jobId: "j", userId: "u", url: "https://www.youtube.com/watch?v=abcdefghijk" })).toBe(true);
    expect(isHeatmapJobContract({ jobId: "j", userId: "u", url: "http://youtube.com/watch?v=abcdefghijk" })).toBe(false);
    expect(isHeatmapJobContract({ jobId: "j", userId: "u", url: "https://example.com/video" })).toBe(false);
  });

  it("bounds clip time ranges and rejects unknown top-level fields", () => {
    const valid = { jobId: "j", clipId: "c", sceneIndex: 0, videoUrl: "https://www.youtube.com/watch?v=abcdefghijk", startTime: 1, endTime: 10 };
    expect(isClipExportJobContract(valid)).toBe(true);
    expect(isClipExportJobContract({ ...valid, endTime: 1 })).toBe(false);
    expect(isClipExportJobContract({ ...valid, extra: "unexpected" })).toBe(false);
    expect(isClipExportJobContract({ ...valid, sceneIndex: -1 })).toBe(false);
  });

  it("requires exact export-package and transcription payload shapes", () => {
    expect(isExportPackageJobContract({ exportId: "export-1" })).toBe(true);
    expect(isExportPackageJobContract({ exportId: "export-1", projectId: "p" })).toBe(false);
    expect(isTranscriptionJobContract({ projectId: "p", sourceId: "s" })).toBe(true);
    expect(isTranscriptionJobContract({ projectId: "p", sourceId: "s", userId: "u" })).toBe(false);
  });
});
