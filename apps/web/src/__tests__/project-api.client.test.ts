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
  it.each([
    ["listSources", (client: ProjectApiClient, signal: AbortSignal) => client.listSources("project-1", signal), "/api/projects/project-1/sources"],
    ["listScenes", (client: ProjectApiClient, signal: AbortSignal) => client.listScenes("project-1", signal), "/api/projects/project-1/scenes"],
    ["listClips", (client: ProjectApiClient, signal: AbortSignal) => client.listClips("project-1", signal), "/api/projects/project-1/clips"],
    ["listExports", (client: ProjectApiClient, signal: AbortSignal) => client.listExports("project-1", signal), "/api/projects/project-1/exports"],
  ] as const)("passes an AbortSignal to %s reads", async (_name, invoke, url) => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => [] });
    const controller = new AbortController();

    await invoke(new ProjectApiClient(), controller.signal);

    expect(mockFetch).toHaveBeenCalledWith(url, expect.objectContaining({
      credentials: "include",
      signal: controller.signal,
    }));
  });

  it("passes an AbortSignal to individual clip reads", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ id: "clip-1" }) });
    const controller = new AbortController();

    await new ProjectApiClient().getClip("project-1", "clip-1", controller.signal);

    expect(mockFetch).toHaveBeenCalledWith("/api/projects/project-1/clips/clip-1", expect.objectContaining({
      credentials: "include",
      signal: controller.signal,
    }));
  });

});
