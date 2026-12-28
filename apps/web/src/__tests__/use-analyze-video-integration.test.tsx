import { renderHook, act } from "@testing-library/react";
import { useAnalyzeVideo } from "@/application/hooks/use-analyze-video";
import { ApiProvider } from "@/application/providers/api-provider";
import { jobApi } from "@/infrastructure/api/job-api.client";
import { ANALYSIS_POLL_INTERVAL_MS } from "@/lib/constants";

jest.mock("@/infrastructure/api/job-api.client", () => ({
  jobApi: {
    createJob: jest.fn(),
    getJob: jest.fn(),
    processJob: jest.fn(),
  },
  authApi: {},
}));

jest.mock("@/infrastructure/api/auth-api.client", () => ({
  authApi: {},
}));

const mockJobApi = jobApi as jest.Mocked<typeof jobApi>;

function wrapper({ children }: { children: React.ReactNode }) {
  return <ApiProvider>{children}</ApiProvider>;
}

describe("useAnalyzeVideo", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("initializes with default values", () => {
    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });
    expect(result.current.job).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("creates a job (server enqueues analysis)", async () => {
    const mockJob = { id: "job-123", status: "completed", url: "https://youtube.com/watch?v=test" };
    mockJobApi.createJob.mockResolvedValue(mockJob as any);

    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });

    await act(async () => {
      await result.current.analyze("https://youtube.com/watch?v=test");
    });

    expect(mockJobApi.createJob.mock.calls[0]?.[0]).toBe("https://youtube.com/watch?v=test");
    expect(mockJobApi.createJob.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    expect(result.current.job).toEqual(mockJob);
  });

  it("handles analysis error", async () => {
    mockJobApi.createJob.mockRejectedValue(new Error("Invalid URL"));

    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });

    await act(async () => {
      await result.current.analyze("invalid-url");
    });

    expect(result.current.error).toBe("Invalid URL");
    expect(result.current.isLoading).toBe(false);
  });

  it("loads an existing job", async () => {
    const mockJob = { id: "job-123", status: "completed" };
    mockJobApi.getJob.mockResolvedValue(mockJob as any);

    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });

    await act(async () => {
      await result.current.loadJob("job-123");
    });

    expect(result.current.job).toEqual(mockJob);
    expect(mockJobApi.getJob.mock.calls[0]?.[0]).toBe("job-123");
    expect(mockJobApi.getJob.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
  });

  it("resets state", () => {
    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });
    act(() => { result.current.reset(); });
    expect(result.current.job).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });
});


describe("useAnalyzeVideo reliability", () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.useRealTimers());

  it("deduplicates simultaneous analysis submissions", async () => {
    let resolveCreate!: (value: unknown) => void;
    mockJobApi.createJob.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve; }) as any);
    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });

    act(() => {
      void result.current.analyze("https://youtube.com/watch?v=test1234567");
      void result.current.analyze("https://youtube.com/watch?v=test1234567");
    });
    expect(mockJobApi.createJob).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate({ id: "job-once", status: "completed" });
    });
    expect(result.current.job?.id).toBe("job-once");
  });

  it("ignores an analysis response that arrives after reset", async () => {
    let resolveCreate!: (value: unknown) => void;
    mockJobApi.createJob.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve; }) as any);
    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });
    let analysisPromise!: Promise<void>;

    act(() => {
      analysisPromise = result.current.analyze("https://youtube.com/watch?v=test1234567");
    });
    act(() => {
      result.current.reset();
    });
    await act(async () => {
      resolveCreate({ id: "stale-job", status: "completed" });
      await analysisPromise;
    });

    expect(result.current.job).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(mockJobApi.createJob.mock.calls[0]?.[1]?.aborted).toBe(true);
  });

  it("uses the latest requested job when earlier loads resolve later", async () => {
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    mockJobApi.getJob
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }) as any)
      .mockReturnValueOnce(new Promise((resolve) => { resolveSecond = resolve; }) as any);
    const { result } = renderHook(() => useAnalyzeVideo(), { wrapper });
    let firstLoad!: Promise<void>;
    let secondLoad!: Promise<void>;

    act(() => {
      firstLoad = result.current.loadJob("first");
      secondLoad = result.current.loadJob("second");
    });
    await act(async () => {
      resolveSecond({ id: "second", status: "completed" });
      await secondLoad;
    });
    await act(async () => {
      resolveFirst({ id: "first", status: "completed" });
      await firstLoad;
    });

    expect(result.current.job?.id).toBe("second");
    expect(mockJobApi.getJob.mock.calls[0]?.[1]?.aborted).toBe(true);
  });

  it("continues polling after a transient status request failure", async () => {
    jest.useFakeTimers();
    const onComplete = jest.fn();
    mockJobApi.createJob.mockResolvedValue({ id: "job-retry", status: "pending" } as any);
    mockJobApi.getJob
      .mockRejectedValueOnce(new Error("Temporary network error"))
      .mockResolvedValueOnce({ id: "job-retry", status: "completed" } as any);
    const { result, unmount } = renderHook(() => useAnalyzeVideo(onComplete), { wrapper });

    await act(async () => {
      await result.current.analyze("https://youtube.com/watch?v=test1234567");
    });
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(ANALYSIS_POLL_INTERVAL_MS);
    });
    expect(result.current.error).toBe("Temporary network error");
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(ANALYSIS_POLL_INTERVAL_MS);
    });
    expect(result.current.job?.status).toBe("completed");
    expect(result.current.isLoading).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
    unmount();
  });
});
