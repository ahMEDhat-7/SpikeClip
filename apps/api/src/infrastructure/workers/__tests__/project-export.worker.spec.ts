import { Readable } from "node:stream";
import { writeFile } from "node:fs/promises";
import { execFile } from "child_process";
import { ClipStatus } from "@spikeclip/shared";
import type { PrismaService } from "../../database/prisma.service";
import type { StorageService } from "../../storage/storage.interface";
import { createProjectExportWorker } from "../project-export.worker";

jest.mock("bullmq", () => ({
  UnrecoverableError: class UnrecoverableError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "UnrecoverableError";
    }
  },
  Worker: class {
    readonly processor: (job: unknown) => Promise<void>;
    readonly on = jest.fn().mockReturnThis();

    constructor(_queueName: string, processor: (job: unknown) => Promise<void>) {
      this.processor = processor;
    }
  },
}));

jest.mock("child_process", () => ({
  execFile: jest.fn(),
}));

interface ExportJob {
  id: string;
  data: {
    clipId: string;
    projectId: string;
    sourceId: string;
    sceneId: string;
    videoUrl: string;
    startTime: number;
    endTime: number;
  };
  attemptsMade: number;
  opts: { attempts: number };
}

interface WorkerHarness {
  processor: (job: ExportJob) => Promise<void>;
}

function makeHarness(options: {
  commitCompletionThenReject?: boolean;
  rejectCompletionBeforeCommit?: boolean;
  rejectVerificationRead?: boolean;
  rejectUploadAfterCommit?: boolean;
} = {}) {
  const state: {
    status: string;
    outputStorageKey: string | null;
    fileUrl: string | null;
    projectId: string;
    sourceId: string;
    sceneId: string;
  } = {
    status: ClipStatus.PENDING,
    outputStorageKey: null,
    fileUrl: null,
    projectId: "project-1",
    sourceId: "source-1",
    sceneId: "scene-1",
  };

  const prisma = {
    generatedClip: {
      findUnique: jest.fn(async (_args?: { select?: Record<string, boolean> }) => {
        if (options.rejectVerificationRead && state.status === ClipStatus.PROCESSING) {
          throw new Error("database unavailable");
        }
        return { ...state };
      }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (data.status === ClipStatus.COMPLETED) {
          if (options.commitCompletionThenReject) {
            Object.assign(state, data);
            throw new Error("database connection reset after commit");
          }
          if (options.rejectCompletionBeforeCommit) {
            throw new Error("database unavailable before commit");
          }
        }
        Object.assign(state, data);
        return { id: "clip-1", ...state };
      }),
    },
    projectScene: {
      findUnique: jest.fn().mockResolvedValue({ projectId: "project-1", sourceId: "source-1", startTime: 2, endTime: 12 }),
    },
    projectSource: {
      findUnique: jest.fn().mockResolvedValue({
        projectId: "project-1",
        mediaStatus: "available",
        storageKey: "sources/project-1/original.mp4",
        rightsConfirmed: true,
      }),
    },
  };

  let uploadedKey: string | undefined;
  const storage = {
    createReadStream: jest.fn().mockResolvedValue(Readable.from([Buffer.from("source-media")])),
    uploadFromFile: jest.fn(async (_path: string, key: string) => {
      uploadedKey = key;
      if (options.rejectUploadAfterCommit) {
        throw new Error("storage acknowledgement lost after object commit");
      }
    }),
    delete: jest.fn().mockResolvedValue(undefined),
  };

  (execFile as unknown as jest.Mock).mockImplementation(
    (_command: string, args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
      const outputPath = args[args.length - 1];
      void writeFile(outputPath, Buffer.from("rendered-media"))
        .then(() => callback(null, "", ""))
        .catch((error: Error) => callback(error, "", ""));
    },
  );

  const worker = createProjectExportWorker(
    prisma as unknown as PrismaService,
    storage as unknown as StorageService,
  ) as unknown as WorkerHarness;

  const job: ExportJob = {
    id: "job-1",
    data: {
      clipId: "clip-1",
      projectId: "project-1",
      sourceId: "source-1",
      sceneId: "scene-1",
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      startTime: 2,
      endTime: 12,
    },
    attemptsMade: 0,
    opts: { attempts: 1 },
  };

  return { worker, job, prisma, storage, state, getUploadedKey: () => uploadedKey };
}

describe("ProjectExportWorker artifact lifecycle", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rejects a clip/project/source/scene mismatch before changing clip state", async () => {
    const harness = makeHarness();
    harness.prisma.generatedClip.findUnique.mockImplementationOnce(async () => ({
      ...harness.state,
      projectId: "another-project",
    }));
    await expect(harness.worker.processor(harness.job)).rejects.toThrow("Project-export resource scope mismatch");
    expect(harness.prisma.generatedClip.update).not.toHaveBeenCalled();
    expect(harness.storage.createReadStream).not.toHaveBeenCalled();
  });
  it("preserves a completed export when the database committed but the response was lost", async () => {
    const harness = makeHarness({ commitCompletionThenReject: true });

    await expect(harness.worker.processor(harness.job)).resolves.toBeUndefined();

    expect(harness.state.status).toBe(ClipStatus.COMPLETED);
    expect(harness.state.outputStorageKey).toBe(harness.getUploadedKey());
    expect(harness.prisma.generatedClip.update.mock.calls.some(
      ([input]) => input.data.status === ClipStatus.FAILED,
    )).toBe(false);
    expect(harness.storage.delete).not.toHaveBeenCalled();
  });

  it("tracks the object key before upload so an ambiguous upload acknowledgement is cleaned safely", async () => {
    const harness = makeHarness({ rejectUploadAfterCommit: true });

    await expect(harness.worker.processor(harness.job)).rejects.toThrow(
      "storage acknowledgement lost after object commit",
    );

    expect(harness.getUploadedKey()).toBeDefined();
    expect(harness.storage.delete).toHaveBeenCalledWith(harness.getUploadedKey());
    expect(harness.state.status).toBe(ClipStatus.FAILED);
  });

  it("does not mark an export failed or delete its output when reference verification is unavailable", async () => {
    const harness = makeHarness({ rejectCompletionBeforeCommit: true, rejectVerificationRead: true });

    await expect(harness.worker.processor(harness.job)).rejects.toThrow(
      "database unavailable before commit",
    );

    expect(harness.state.status).toBe(ClipStatus.PROCESSING);
    expect(harness.prisma.generatedClip.update.mock.calls.some(
      ([input]) => input.data.status === ClipStatus.FAILED,
    )).toBe(false);
    expect(harness.storage.delete).not.toHaveBeenCalled();
  });
});
