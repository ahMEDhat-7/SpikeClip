import { BadRequestException } from "@nestjs/common";
import { SourceService } from "../source.service";

/** Source duration cap and yt-dlp metadata parsing coverage. */

function makeService(overrides: {
  extractMetadata?: jest.Mock;
  create?: jest.Mock;
  findByProjectIdAndVideoId?: jest.Mock;
} = {}) {
  const sourceRepo = {
    findByProjectIdAndVideoId: overrides.findByProjectIdAndVideoId ?? jest.fn().mockResolvedValue(null),
    create: overrides.create ?? jest.fn().mockImplementation((data: Record<string, unknown>) => Promise.resolve({ toRaw: () => data })),
  };
  const ytdlpService = {
    extractMetadata: overrides.extractMetadata ?? jest.fn(),
  };
  const access = { requireEdit: jest.fn().mockResolvedValue(undefined), requireView: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new SourceService(
    sourceRepo as never,
    access as never,
    ytdlpService as never,
    audit as never,
  );
  return { service, sourceRepo, ytdlpService };
}

async function captureError(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (err: unknown) {
    return err as Error;
  }
  throw new Error("expected the call to reject");
}

describe("SourceService duration cap (C3, PRD §16)", () => {
  describe("add (yt-dlp metadata path, seconds duration)", () => {
    it("rejects malformed video IDs before calling yt-dlp", async () => {
      const { service, ytdlpService } = makeService();

      await expect(service.add("user-1", "project-1", "not-an-id"))
        .rejects.toThrow(BadRequestException);
      expect(ytdlpService.extractMetadata).not.toHaveBeenCalled();
    });

    it("rejects a source longer than 3 hours with an actionable message", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({ id: "abcdefghijk", title: "Long video", thumbnail: "", duration: 15_600 }),
      });

      await expect(service.add("user-1", "project-1", "abcdefghijk")).rejects.toThrow(BadRequestException);
      const err = await captureError(service.add("user-1", "project-1", "abcdefghijk"));
      expect(err.message).toContain("4h 20m");
      expect(err.message).toContain("3h");
      expect(sourceRepo.create).not.toHaveBeenCalled();
    });

    it("accepts exactly 3 hours and stores real seconds (not parseFloat's NaN→0)", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({ id: "abcdefghijk", title: "Test video", thumbnail: "", duration: 10_800 }),
      });

      await service.add("user-1", "project-1", "abcdefghijk");

      expect(sourceRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ duration: 10_800 }),
      );
    });

    it("persists yt-dlp duration seconds correctly", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({ id: "abcdefghijk", title: "Test video", thumbnail: "", duration: 3_720 }),
      });

      await service.add("user-1", "project-1", "abcdefghijk");

      expect(sourceRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ duration: 3_720 }),
      );
    });

    it("stores 0 when the provider reports an unparseable duration (cannot validate)", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({ id: "abcdefghijk", title: "Test video", thumbnail: "", duration: null }),
      });

      await service.add("user-1", "project-1", "abcdefghijk");

      expect(sourceRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ duration: 0 }),
      );
    });
  });

  describe("addByUrl (yt-dlp path, seconds)", () => {
    it("rejects lookalike hosts and extra path segments", async () => {
      const { service, ytdlpService } = makeService();

      await expect(service.addByUrl(
        "user-1",
        "project-1",
        "https://youtube.com.evil.example/watch?v=abcdefghijk",
      )).rejects.toThrow(BadRequestException);
      await expect(service.addByUrl(
        "user-1",
        "project-1",
        "https://youtu.be/abcdefghijk/extra",
      )).rejects.toThrow(BadRequestException);
      expect(ytdlpService.extractMetadata).not.toHaveBeenCalled();
    });

    it("rejects a source longer than 3 hours before creating the row", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({
          id: "abcdefghijk",
          title: "Long video",
          thumbnail: "",
          duration: 14_400, // 4h
        }),
      });

      await expect(
        service.addByUrl("user-1", "project-1", "https://www.youtube.com/watch?v=abcdefghijk"),
      ).rejects.toThrow(BadRequestException);
      expect(sourceRepo.create).not.toHaveBeenCalled();
    });

    it("accepts a source within the cap and persists the parsed seconds", async () => {
      const { service, sourceRepo } = makeService({
        extractMetadata: jest.fn().mockResolvedValue({
          id: "abcdefghijk",
          title: "Fine video",
          thumbnail: "",
          duration: 3_600,
        }),
      });

      const created = await service.addByUrl(
        "user-1",
        "project-1",
        "https://www.youtube.com/watch?v=abcdefghijk",
      );

      expect(created).toMatchObject({ duration: 3_600 });
      expect(sourceRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ duration: 3_600 }),
      );
    });
  });
});
