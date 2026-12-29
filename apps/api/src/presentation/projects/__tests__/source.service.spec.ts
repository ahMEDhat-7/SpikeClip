import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { SourceService } from "../source.service";

function makeService(getPublicVideo = jest.fn()) {
  const sourceRepo = {
    findByProjectIdAndVideoId: jest.fn().mockResolvedValue(null),
    findById: jest.fn(),
    update: jest.fn(),
    create: jest.fn().mockImplementation((data: Record<string, unknown>) => Promise.resolve({ toRaw: () => data })),
  };
  const youtube = {
    getVideo: jest.fn().mockRejectedValue(new UnauthorizedException("No connected account")),
    getPublicVideo,
  };
  const access = { requireEdit: jest.fn().mockResolvedValue(undefined), requireView: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const storage = { uploadFromFile: jest.fn().mockResolvedValue("stored"), delete: jest.fn().mockResolvedValue(undefined) };
  return { service: new SourceService(sourceRepo as never, access as never, youtube as never, audit as never, storage as never), sourceRepo, youtube, storage };
}

const UPLOAD_ROOT = "/tmp/spikeclip-source-uploads";
const UPLOAD_PATH = UPLOAD_ROOT + "/video.mp4";

describe("SourceService official YouTube metadata ingestion", () => {
  beforeAll(async () => {
    await mkdir(UPLOAD_ROOT, { recursive: true });
  });

  beforeEach(async () => {
    const fixture = Buffer.alloc(1024);
    fixture.write("ftypisom", 4, "ascii");
    await writeFile(UPLOAD_PATH, fixture);
  });

  afterAll(async () => {
    await unlink(UPLOAD_PATH).catch(() => undefined);
  });

  it("requires a rights confirmation before accepting source media", async () => {
    const { service, sourceRepo, storage } = makeService();
    sourceRepo.findById.mockResolvedValue({
      projectId: "project-1", rightsConfirmed: false,
    });
    await expect(service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: UPLOAD_PATH, size: 100, mimetype: "video/mp4", originalname: "video.mp4",
    })).rejects.toThrow(BadRequestException);
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });

  it("stores a rights-confirmed upload as the real source media asset", async () => {
    const { service, sourceRepo, storage } = makeService();
    sourceRepo.findById.mockResolvedValue({ id: "source-1", projectId: "project-1", rightsConfirmed: true });
    sourceRepo.update.mockResolvedValue({ toRaw: () => ({ mediaStatus: "available", storageKey: "sources/project-1/source-1/original-test-id" }) });
    const result = await service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: UPLOAD_PATH, size: 1024, mimetype: "video/mp4", originalname: "../../untrusted-name.mp4",
    });
    expect(storage.uploadFromFile).toHaveBeenCalledWith("/tmp/video.mp4", expect.stringMatching(/^sources\/project-1\/source-1\/original-[a-f0-9-]+$/), "video/mp4");
    expect(sourceRepo.update).toHaveBeenCalledWith("source-1", expect.objectContaining({ mediaStatus: "available", storageKey: expect.stringContaining("original-") }));
    expect(result.mediaStatus).toBe("available");
  });


  it("rejects a spoofed MIME type when the file signature does not match", async () => {
    const { service, sourceRepo, storage } = makeService();
    sourceRepo.findById.mockResolvedValue({ id: "source-1", projectId: "project-1", rightsConfirmed: true });
    await writeFile(UPLOAD_PATH, Buffer.alloc(1024, 0x41));
    await expect(service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: UPLOAD_PATH, size: 1024, mimetype: "video/mp4", originalname: "video.mp4",
    })).rejects.toThrow(BadRequestException);
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });

  it("rejects a temporary upload outside the managed staging directory", async () => {
    const { service, sourceRepo, storage } = makeService();
    sourceRepo.findById.mockResolvedValue({ id: "source-1", projectId: "project-1", rightsConfirmed: true });
    await expect(service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: "/tmp/unmanaged-video.mp4", size: 1024, mimetype: "video/mp4", originalname: "video.mp4",
    })).rejects.toThrow(BadRequestException);
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });
  it("keeps uploaded media when the database committed but the update response failed", async () => {
    const { service, sourceRepo, storage } = makeService();
    const persisted = {
      id: "source-1", projectId: "project-1", rightsConfirmed: true,
      mediaStatus: "available", storageKey: "placeholder",
      toRaw: () => ({ mediaStatus: "available", storageKey: "committed-object" }),
    };
    sourceRepo.findById
      .mockResolvedValueOnce({ id: "source-1", projectId: "project-1", rightsConfirmed: true })
      .mockImplementationOnce(async () => {
        const uploadedKey = String((sourceRepo.update.mock.calls[0]?.[1] as { storageKey?: string })?.storageKey);
        return { ...persisted, storageKey: uploadedKey };
      });
    sourceRepo.update.mockRejectedValueOnce(new Error("connection reset after commit"));

    const result = await service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: UPLOAD_PATH, size: 1024, mimetype: "video/mp4", originalname: "video.mp4",
    });

    expect(result.mediaStatus).toBe("available");
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("preserves uploaded media when database state cannot be verified", async () => {
    const { service, sourceRepo, storage } = makeService();
    sourceRepo.findById
      .mockResolvedValueOnce({ id: "source-1", projectId: "project-1", rightsConfirmed: true })
      .mockRejectedValue(new Error("database unavailable"));
    sourceRepo.update.mockRejectedValue(new Error("connection reset"));

    await expect(service.uploadAuthorizedMedia("user-1", "project-1", "source-1", {
      path: UPLOAD_PATH, size: 1024, mimetype: "video/mp4", originalname: "video.mp4",
    })).rejects.toThrow(BadRequestException);

    expect(storage.uploadFromFile).toHaveBeenCalledTimes(1);
    expect(storage.delete).not.toHaveBeenCalled();
  });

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
