import { YoutubeApiClient } from "../infrastructure/api/youtube-api.client";

const mockFetch = jest.fn();
global.fetch = mockFetch;

beforeEach(() => {
  mockFetch.mockReset();
});

describe("YoutubeApiClient request cancellation", () => {
  it("passes an AbortSignal to status requests", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ connected: false, connections: [] }) });
    const controller = new AbortController();

    await new YoutubeApiClient().getStatus(controller.signal);

    expect(mockFetch).toHaveBeenCalledWith("/api/youtube/status", expect.objectContaining({
      credentials: "include",
      signal: controller.signal,
    }));
  });

  it("passes an AbortSignal to channel and paginated video reads", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ items: [], nextPageToken: undefined }) });
    const controller = new AbortController();
    const client = new YoutubeApiClient();

    await client.getChannel(controller.signal);
    await client.listVideos({ maxResults: 25, pageToken: "next" }, controller.signal);

    expect(mockFetch).toHaveBeenNthCalledWith(1, "/api/youtube/channel", expect.objectContaining({ signal: controller.signal }));
    expect(mockFetch).toHaveBeenNthCalledWith(2, "/api/youtube/videos?max_results=25&page_token=next", expect.objectContaining({ signal: controller.signal }));
  });

  it("keeps cancellation optional for existing callers", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ connected: false, connections: [] }) });

    await new YoutubeApiClient().getStatus();

    expect(mockFetch).toHaveBeenCalledWith("/api/youtube/status", expect.objectContaining({ credentials: "include" }));
  });
});
