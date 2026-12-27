import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { MimeTypes } from "@spikeclip/shared";
import { ClipService } from "../clip.service";

const validFile = () => ({
  fieldname: "file",
  originalname: "clip.mp4",
  encoding: "7bit",
  mimetype: MimeTypes.VIDEO_MP4,
  buffer: Buffer.from("video"),
  size: 5,
});

function makeService(options: {
  scene?: Record<string, unknown> | null;
  source?: Record<string, unknown> | null;
  clip?: Record<string, unknown> | null;
  incrementClips?: jest.Mock;
} = {}) {
  const clipRepo = {
    findById: jest.fn().mockResolvedValue(options.clip ?? null),
    findByProjectId: jest.fn().mockResolvedValue([]),
    findBySceneId: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: "clip-1" }),
    update: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const sceneRepo = {
    findById: jest.fn().mockResolvedValue(options.scene ?? {
      id: "scene-1", projectId: "project-1", sourceId: "source-1", duration: 12,
    }),
  };
  const sourceRepo = {
    findById: jest.fn().mockResolvedValue(options.source ?? {
      id: "source-1", projectId: "project-1", rightsConfirmed: true,
      youtubeUrl: "https://www.youtube.com/watch?v=abcdefghijk", duration: 60,
      mediaStatus: "available", storageKey: "sources/project-1/source-1/authorized-original.mp4",
    }),
  };
  const userRepo = {
    incrementClips: options.incrementClips ?? jest.fn().mockResolvedValue(true),
  };
  const access = {
    requireView: jest.fn().mockResolvedValue(undefined),
    requireEdit: jest.fn().mockResolvedValue(undefined),
  };
  const storage = {
    upload: jest.fn().mockResolvedValue("clips/project-1/clip.mp4"),
    delete: jest.fn().mockResolvedValue(undefined),
    getSignedUrl: jest.fn().mockResolvedValue("https://storage.test/signed"),
    createReadStream: jest.fn(),
  };
  const service = new ClipService(
    clipRepo as never,
    sceneRepo as never,
    sourceRepo as never,
    userRepo as never,
    access as never,
    storage as never,
  );
  return { service, clipRepo, sceneRepo, sourceRepo, userRepo, access, storage };
}

describe("ClipService project isolation and editor exports", () => {
  it("does not list clips for a scene outside the project", async () => {
    const { service, clipRepo } = makeService({
      scene: { id: "scene-foreign", projectId: "project-2", sourceId: "source-1" },
    });
    await expect(service.listByScene("user-1", "project-1", "scene-foreign")).rejects.toThrow(NotFoundException);
    expect(clipRepo.findBySceneId).not.toHaveBeenCalled();
  });

  it("does not delete a clip belonging to another project", async () => {
    const { service, clipRepo } = makeService({
      clip: { id: "clip-foreign", projectId: "project-2", toRaw: () => ({ id: "clip-foreign" }) },
    });
    await expect(service.remove("user-1", "project-1", "clip-foreign")).rejects.toThrow(NotFoundException);
    expect(clipRepo.delete).not.toHaveBeenCalled();
  });

  it("requires a scene and source that belong together before saving an editor export", async () => {
    const { service, clipRepo, storage } = makeService({
      scene: { id: "scene-1", projectId: "project-1", sourceId: "different-source", duration: 12 },
    });
    await expect(service.exportEditorClip("user-1", "project-1", validFile(), {
      sceneId: "scene-1", sourceId: "source-1",
    })).rejects.toThrow(NotFoundException);
    expect(clipRepo.create).not.toHaveBeenCalled();
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("requires confirmed processing rights before uploading an editor export", async () => {
    const { service, clipRepo, storage } = makeService({
      source: {
        id: "source-1", projectId: "project-1", rightsConfirmed: false,
        youtubeUrl: "https://www.youtube.com/watch?v=abcdefghijk", duration: 60,
      },
    });
    await expect(service.exportEditorClip("user-1", "project-1", validFile(), {
      sceneId: "scene-1", sourceId: "source-1",
    })).rejects.toThrow(ForbiddenException);
    expect(clipRepo.create).not.toHaveBeenCalled();
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("removes the uploaded object and clip row when quota reservation fails", async () => {
    const incrementClips = jest.fn().mockResolvedValue(false);
    const { service, clipRepo, storage } = makeService({ incrementClips });
    await expect(service.exportEditorClip("user-1", "project-1", validFile(), {
      sceneId: "scene-1", sourceId: "source-1",
    })).rejects.toThrow(BadRequestException);
    expect(incrementClips).toHaveBeenCalledWith("user-1", 1);
    expect(storage.delete).toHaveBeenCalledWith(expect.stringMatching(/^clips\/project-1\/.+\.mp4$/));
    expect(clipRepo.delete).toHaveBeenCalledWith("clip-1");
  });

  it("removes a possibly partial object when the storage upload rejects", async () => {
    const { service, clipRepo, storage } = makeService();
    storage.upload.mockRejectedValueOnce(new Error("connection lost after write"));
    await expect(service.exportEditorClip("user-1", "project-1", validFile(), {
      sceneId: "scene-1", sourceId: "source-1",
    })).rejects.toThrow("connection lost after write");
    expect(storage.delete).toHaveBeenCalledWith(expect.stringMatching(/^clips\/project-1\/.+\.mp4$/));
    expect(clipRepo.delete).toHaveBeenCalledWith("clip-1");
  });

  it("saves a completed editor export against valid scene/source records", async () => {
    const { service, clipRepo, userRepo, storage } = makeService();
    await expect(service.exportEditorClip("user-1", "project-1", validFile(), {
      sceneId: "scene-1", sourceId: "source-1",
    })).resolves.toEqual({ clipId: "clip-1", status: "completed" });
    expect(clipRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      projectId: "project-1", sceneId: "scene-1", sourceId: "source-1", duration: 12,
    }));
    expect(clipRepo.update).toHaveBeenCalledWith("clip-1", expect.objectContaining({
      status: "completed", size: 5,
    }));
    expect(storage.upload).toHaveBeenCalledWith(validFile().buffer, expect.stringMatching(/^clips\/project-1\/.+\.mp4$/), MimeTypes.VIDEO_MP4);
    expect(userRepo.incrementClips).toHaveBeenCalledWith("user-1", 1);
  });
});
