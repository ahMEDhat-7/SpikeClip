import { BadRequestException } from "@nestjs/common";
import { SourceService } from "../source.service";

function makeService(getPublicVideo = jest.fn()) {
  const sourceRepo = {
    findByProjectIdAndVideoId: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((data: Record<string, unknown>) => Promise.resolve({ toRaw: () => data })),
  };
  const youtube = { getPublicVideo };
  const access = { requireEdit: jest.fn().mockResolvedValue(undefined), requireView: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new SourceService(sourceRepo as never, access as never, youtube as never, audit as never), sourceRepo, youtube };
}

describe("SourceService official YouTube metadata ingestion", () => {
  it("rejects malformed IDs before calling YouTube", async () => {
    const { service, youtube } = makeService();
    await expect(service.add("user-1", "project-1", "bad-id")).rejects.toThrow(BadRequestException);
    expect(youtube.getPublicVideo).not.toHaveBeenCalled();
  });

  it("stores official video metadata and parses ISO-8601 duration", async () => {
    const getVideo = jest.fn().mockResolvedValue({
      id: "abcdefghijk", title: "Video", description: "Description", thumbnailUrl: "https://img.example/thumb.jpg",
      duration: "PT1H2M", publishedAt: "2026-01-01T00:00:00Z", viewCount: "42", channelTitle: "Creator",
      likeCount: "2", commentCount: "1", privacyStatus: "public",
    });
    const { service, sourceRepo } = makeService(getVideo);
    await service.add("user-1", "project-1", "abcdefghijk");
    expect(getVideo).toHaveBeenCalledWith("abcdefghijk");
    expect(sourceRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      duration: 3720, thumbnailUrl: "https://img.example/thumb.jpg", publishedAt: "2026-01-01T00:00:00Z",
      viewCount: 42, metadataJson: { channelName: "Creator" },
    }));
  });

  it("rejects videos longer than three hours", async () => {
    const { service, sourceRepo } = makeService(jest.fn().mockResolvedValue({
      id: "abcdefghijk", title: "Long", thumbnailUrl: "", duration: "PT4H", publishedAt: "", viewCount: "0",
    }));
    await expect(service.add("user-1", "project-1", "abcdefghijk")).rejects.toThrow(BadRequestException);
    expect(sourceRepo.create).not.toHaveBeenCalled();
  });

  it("rejects unknown duration instead of creating an invalid zero-second source", async () => {
    const { service, sourceRepo } = makeService(jest.fn().mockResolvedValue({
      id: "abcdefghijk", title: "Unknown", thumbnailUrl: "", duration: "", publishedAt: "", viewCount: "0",
    }));
    await expect(service.add("user-1", "project-1", "abcdefghijk")).rejects.toThrow(BadRequestException);
    expect(sourceRepo.create).not.toHaveBeenCalled();
  });

  it("accepts a valid third-party URL through public metadata lookup", async () => {
    const { service, sourceRepo, youtube } = makeService(jest.fn().mockResolvedValue({
      id: "abcdefghijk", title: "Public", thumbnailUrl: "", duration: "PT1H", publishedAt: "", viewCount: "0",
    }));
    await service.addByUrl("user-1", "project-1", "https://www.youtube.com/watch?v=abcdefghijk");
    expect(youtube.getPublicVideo).toHaveBeenCalledWith("abcdefghijk");
    expect(sourceRepo.create).toHaveBeenCalledWith(expect.objectContaining({ duration: 3600 }));
  });

  it("rejects lookalike hosts and malformed short links", async () => {
    const { service, youtube } = makeService();
    await expect(service.addByUrl("user-1", "project-1", "https://youtube.com.evil.example/watch?v=abcdefghijk")).rejects.toThrow(BadRequestException);
    await expect(service.addByUrl("user-1", "project-1", "https://youtu.be/abcdefghijk/extra")).rejects.toThrow(BadRequestException);
    expect(youtube.getPublicVideo).not.toHaveBeenCalled();
  });
});
