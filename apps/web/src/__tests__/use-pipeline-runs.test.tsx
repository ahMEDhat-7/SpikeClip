import { act, renderHook, waitFor } from "@testing-library/react";
import { usePipelineRuns } from "@/application/hooks/use-pipeline-runs";
import { useProjectApi } from "@/application/providers/api-provider";

jest.mock("@/application/providers/api-provider", () => ({
  useProjectApi: jest.fn(),
  useAuthApi: jest.fn(),
  useJobApi: jest.fn(),
}));

const mockUseProjectApi = useProjectApi as jest.Mock;
const activeRun = {
  id: "run-1",
  projectId: "project-1",
  sourceId: "source-1",
  mode: "full",
  status: "running" as const,
  currentStage: "transcription",
  errorMessage: null,
  settings: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: "2026-01-01T00:00:00.000Z",
  completedAt: null,
  stages: [],
};

describe("usePipelineRuns request lifecycle", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it("aborts the pipeline list request when the hook unmounts", async () => {
    let requestSignal: AbortSignal | undefined;
    const projectApi = {
      listRuns: jest.fn((_projectId: string, signal?: AbortSignal) => {
        requestSignal = signal;
        return new Promise<never>(() => undefined);
      }),
      getRun: jest.fn(),
      startRun: jest.fn(),
      cancelRun: jest.fn(),
    };
    mockUseProjectApi.mockReturnValue(projectApi);

    const { unmount } = renderHook(() => usePipelineRuns("project-1"));
    await waitFor(() => expect(projectApi.listRuns).toHaveBeenCalledTimes(1));
    expect(requestSignal?.aborted).toBe(false);

    unmount();

    expect(requestSignal?.aborted).toBe(true);
  });

  it("keeps polling after a manual list refresh fails", async () => {
    jest.useFakeTimers();
    const completedRun = { ...activeRun, status: "completed" as const, completedAt: "2026-01-01T00:01:00.000Z" };
    const projectApi = {
      listRuns: jest.fn()
        .mockResolvedValueOnce([activeRun])
        .mockRejectedValueOnce(new Error("List refresh failed")),
      getRun: jest.fn().mockResolvedValue(completedRun),
      startRun: jest.fn(),
      cancelRun: jest.fn(),
    };
    mockUseProjectApi.mockReturnValue(projectApi);

    const { result, unmount } = renderHook(() => usePipelineRuns("project-1"));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.activeRun?.status).toBe("running");

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.error).toBe("List refresh failed");

    await act(async () => {
      jest.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(projectApi.getRun).toHaveBeenCalledTimes(1);
    expect(result.current.runs[0]?.status).toBe("completed");

    unmount();
  });

  it("aborts an in-flight pipeline poll when its run becomes obsolete", async () => {
    jest.useFakeTimers();
    let pollSignal: AbortSignal | undefined;
    const projectApi = {
      listRuns: jest.fn().mockResolvedValue([activeRun]),
      getRun: jest.fn((_projectId: string, _runId: string, signal?: AbortSignal) => {
        pollSignal = signal;
        return new Promise<never>(() => undefined);
      }),
      startRun: jest.fn(),
      cancelRun: jest.fn(),
    };
    mockUseProjectApi.mockReturnValue(projectApi);

    const { result, unmount } = renderHook(() => usePipelineRuns("project-1"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.activeRun?.id).toBe("run-1");

    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(projectApi.getRun).toHaveBeenCalledTimes(1);
    expect(pollSignal?.aborted).toBe(false);

    unmount();

    expect(pollSignal?.aborted).toBe(true);
  });
});
