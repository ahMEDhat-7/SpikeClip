import { ProjectApiClient } from "../infrastructure/api/project-api.client";

const mockFetch = jest.fn();
global.fetch = mockFetch;

beforeEach(() => mockFetch.mockReset());

describe("ProjectApiClient cancellation", () => {
  it("passes an AbortSignal to project list reads", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => [] });
    const controller = new AbortController();

    await new ProjectApiClient().list(controller.signal);

    expect(mockFetch).toHaveBeenCalledWith("/api/projects", expect.objectContaining({
      credentials: "include",
      signal: controller.signal,
    }));
  });

  it("passes an AbortSignal to project detail reads", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ project: { id: "project-1" }, sources: [], scenes: [], clips: [] }),
    });
    const controller = new AbortController();

    await new ProjectApiClient().getDetails("project-1", controller.signal);

    expect(mockFetch).toHaveBeenCalledWith("/api/projects/project-1/details", expect.objectContaining({
      credentials: "include",
      signal: controller.signal,
    }));
  });
});
