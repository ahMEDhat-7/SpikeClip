import { YoutubeMediaService } from "../media-acquisition.service";

/**
 * C3 — acquisition-side duration cap (defence in depth for PRD §16's
 * 3-hour maximum): a source row that predates the validation cap must
 * still never reach yt-dlp, and the failure is surfaced through
 * `mediaStatus: "error"` with the actionable message.
 */

const OVER_LONG_SOURCE: {
  id: string;
  projectId: string;
  youtubeUrl: string;
  mediaStatus: string;
  storageKey: string | null;
  duration: number;
} = {
  id: "source-1",
  projectId: "project-1",
  youtubeUrl: "https://www.youtube.com/watch?v=abcdefghijk",
  mediaStatus: "pending",
  storageKey: null,
  duration: 14_400, // 4h — over the 3h cap
};

type SourceFixture = Omit<typeof OVER_LONG_SOURCE, "duration"> & { duration: number | null };

function makeService(source: Partial<SourceFixture> | null) {
  const sourceRepo = {
    findById: jest.fn().mockResolvedValue(source),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const ytdlp = { downloadSection: jest.fn().mockResolvedValue(undefined), extractMetadata: jest.fn().mockResolvedValue({ duration: 600 }) };
  const storage = { upload: jest.fn(), uploadFromFile: jest.fn().mockResolvedValue("key"), delete: jest.fn().mockResolvedValue(undefined) };
  const service = new YoutubeMediaService(ytdlp as never, sourceRepo as never, storage as never);
  return { service, sourceRepo, ytdlp, storage };
}

describe("YoutubeMediaService duration cap (C3)", () => {
  it("refuses to download a source over 3 hours and records an actionable error", async () => {
    const { service, sourceRepo, ytdlp } = makeService(OVER_LONG_SOURCE);

    await expect(service.downloadSource("source-1")).rejects.toThrow(/maximum supported source duration/);

    expect(ytdlp.downloadSection).not.toHaveBeenCalled();
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", { mediaStatus: "downloading" });
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({
        mediaStatus: "error",
        errorMessage: expect.stringContaining("4h"),
      }),
    );
  });

  it("returns an already-available source without touching acquisition", async () => {
    const { service, sourceRepo, ytdlp } = makeService({
      ...OVER_LONG_SOURCE,
      mediaStatus: "available",
      storageKey: "clips/source-1.mp4",
    });

    const result = await service.downloadSource("source-1");

    expect(result).toEqual({ storageKey: "clips/source-1.mp4", duration: 14_400 });
    expect(ytdlp.downloadSection).not.toHaveBeenCalled();
    expect(sourceRepo.update).not.toHaveBeenCalled();
  });

  it("resolves an unknown duration before choosing the acquisition path", async () => {
    const source = { ...OVER_LONG_SOURCE, duration: null, mediaStatus: "pending" };
    const { service, sourceRepo, ytdlp } = makeService(source);

    const result = await service.downloadSource("source-1");

    expect(ytdlp.extractMetadata).toHaveBeenCalledWith(source.youtubeUrl);
    expect(ytdlp.downloadSection).toHaveBeenCalledWith(
      source.youtubeUrl,
      0,
      600,
      expect.stringContaining("source-1.mp4"),
    );
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", { duration: 600 });
    expect(result.duration).toBe(600);
  });

  it("does not mark a downloaded source available when storage upload fails", async () => {
    const source = { ...OVER_LONG_SOURCE, duration: 600, mediaStatus: "pending" };
    const { service, sourceRepo, ytdlp, storage } = makeService(source);
    storage.uploadFromFile.mockRejectedValue(new Error("MinIO unavailable"));

    await expect(service.downloadSource("source-1")).rejects.toThrow(
      "could not be saved to storage",
    );

    expect(ytdlp.downloadSection).toHaveBeenCalled();
    expect(storage.delete).toHaveBeenCalledWith("sources/project-1/source-1/full.mp4");
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({ mediaStatus: "error" }),
    );
    expect(sourceRepo.update).not.toHaveBeenCalledWith(
      "source-1",
      expect.objectContaining({ mediaStatus: "available" }),
    );
  });
});
