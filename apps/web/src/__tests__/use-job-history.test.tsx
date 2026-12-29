import { renderHook, waitFor } from "@testing-library/react";
import { useJobHistory } from "@/lib/hooks/use-job-history";
import { useJobApi } from "@/application/providers/api-provider";

jest.mock("@/application/providers/api-provider", () => ({
  useJobApi: jest.fn(),
  useAuthApi: jest.fn(),
  useProjectApi: jest.fn(),
}));

const mockUseJobApi = useJobApi as jest.Mock;

describe("useJobHistory request lifecycle", () => {
  afterEach(() => jest.clearAllMocks());

  it("aborts the history read when the user leaves the page", async () => {
    let signal: AbortSignal | undefined;
    mockUseJobApi.mockReturnValue({
      getJobs: jest.fn((_signal?: AbortSignal) => {
        signal = _signal;
        return new Promise<never>(() => undefined);
      }),
    });

    const { unmount } = renderHook(() => useJobHistory("user-1"));
    await waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it("clears history when the user identity is removed", async () => {
    mockUseJobApi.mockReturnValue({
      getJobs: jest.fn().mockResolvedValue([
        { id: "job-1", status: "completed" },
      ]),
    });

    const { result, rerender } = renderHook(
      ({ userId }: { userId?: string }) => useJobHistory(userId),
      { initialProps: { userId: "user-1" } },
    );
    await waitFor(() => expect(result.current.jobHistory).toHaveLength(1));

    rerender({ userId: undefined });

    await waitFor(() => expect(result.current.jobHistory).toEqual([]));
  });
});
