import { ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { YoutubeDirectApiService } from "../youtube-direct-api.service";
import { auth } from "../../auth/better-auth.config";

jest.mock("../../auth/better-auth.config", () => ({
  auth: { api: { getAccessToken: jest.fn(), refreshToken: jest.fn() } },
}));

const mockPrisma = {
  account: {
    findFirst: jest.fn().mockResolvedValue({
      id: "local-account-id", userId: "user-1", providerId: "google",
      scope: "openid email https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
    }),
  },
};
const mockQuota = { reserveCall: jest.fn().mockResolvedValue(undefined) };
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

describe("YoutubeDirectApiService", () => {
  let service: YoutubeDirectApiService;
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset();
    (auth.api.getAccessToken as unknown as jest.Mock).mockResolvedValue({ accessToken: "test-token" });
    (auth.api.refreshToken as unknown as jest.Mock).mockResolvedValue({ accessToken: "fresh-token" });
    mockPrisma.account.findFirst.mockResolvedValue({
      id: "local-account-id", userId: "user-1", providerId: "google",
      scope: "openid email https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
    });
    service = new YoutubeDirectApiService(mockPrisma as any, mockQuota as any);
  });

  it("uses the current user's linked Google account token", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ items: [{
      id: "UC123", snippet: { title: "Creator" }, statistics: { subscriberCount: "20" },
    }] }) });
    const channel = await service.getChannel("user-1");
    expect(channel.id).toBe("UC123");
    expect(auth.api.getAccessToken).toHaveBeenCalledWith({ body: { accountId: "local-account-id", userId: "user-1" } });
    expect(mockPrisma.account.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", providerId: "google" },
    }));
  });

  it("classifies YouTube network failures as retryable provider unavailability", async () => {
    mockFetch.mockRejectedValue(new Error("network timeout"));
    await expect(service.getChannel("user-1")).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("retries transient provider responses and reserves quota for each attempt", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 503, headers: { get: () => null }, text: async () => "unavailable" })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: "UC123", snippet: { title: "Creator" } }] }) });
    const channel = await service.getChannel("user-1");
    expect(channel.id).toBe("UC123");
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockQuota.reserveCall).toHaveBeenCalledTimes(2);
  });

  it("rejects malformed YouTube Data API payloads", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ items: "not-an-array" }) });
    await expect(service.getChannel("user-1")).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("rejects non-finite values in YouTube Analytics reports", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ rows: [["2026-01-01", "not-a-number"]] }) });
    await expect(service.getVideoAnalytics("user-1", "dQw4w9WgXcQ", "2026-01-01", "2026-01-02"))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it("rejects users without a linked Google account", async () => {
    mockPrisma.account.findFirst.mockResolvedValue(null);
    await expect(service.getChannel("user-1")).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects a linked account without YouTube read permission", async () => {
    mockPrisma.account.findFirst.mockResolvedValue({ id: "a", scope: "openid email" });
    await expect(service.getChannel("user-1")).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("enumerates the uploads playlist instead of using expensive search.list", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ contentDetails: { relatedPlaylists: { uploads: "UU123" } } }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ contentDetails: { resourceId: { videoId: "dQw4w9WgXcQ" } } }], nextPageToken: "next" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: "dQw4w9WgXcQ", snippet: { title: "Upload" }, contentDetails: { duration: "PT1M" } }] }) });
    const result = await service.listVideos("user-1", { maxResults: 12 });
    expect(mockFetch.mock.calls[0][0]).toContain("channels?part=contentDetails&mine=true");
    expect(mockFetch.mock.calls[1][0]).toContain("playlistItems?");
    expect(mockFetch.mock.calls[2][0]).toContain("videos?");
    expect(result.items[0].title).toBe("Upload");
    expect(result.nextPageToken).toBe("next");
    expect(mockQuota.reserveCall).toHaveBeenCalledWith("youtube.playlistItems.list");
  });

  it("refreshes once after YouTube rejects an otherwise valid access token", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => "expired" })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: "UC123", snippet: { title: "Creator" } }] }) });
    const channel = await service.getChannel("user-1");
    expect(channel.id).toBe("UC123");
    expect(auth.api.refreshToken).toHaveBeenCalledWith({ body: { accountId: "local-account-id", userId: "user-1" } });
  });
  it("queries creator-authorized audience retention as a time-ratio series", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ rows: [[0, 1.24, 0.82], [0.25, 0.91, 0.74]] }) });
    const result = await service.getVideoRetention("user-1", "dQw4w9WgXcQ", "2026-01-01", "2026-12-01");
    const requestedUrl = String(mockFetch.mock.calls[0][0]);
    expect(requestedUrl).toContain("dimensions=elapsedVideoTimeRatio");
    expect(requestedUrl).toContain("metrics=audienceWatchRatio%2CrelativeRetentionPerformance");
    expect(requestedUrl).toContain("filters=video%3D%3DdQw4w9WgXcQ");
    expect(result).toEqual([
      { elapsedVideoTimeRatio: 0, audienceWatchRatio: 1.24, relativeRetentionPerformance: 0.82 },
      { elapsedVideoTimeRatio: 0.25, audienceWatchRatio: 0.91, relativeRetentionPerformance: 0.74 },
    ]);
  });

  it("returns an empty retention series when YouTube has no report rows", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ rows: [] }) });
    await expect(service.getVideoRetention("user-1", "dQw4w9WgXcQ", "2026-01-01", "2026-12-01")).resolves.toEqual([]);
  });

  it("rejects impossible calendar dates before calling YouTube Analytics", async () => {
    await expect(service.getVideoRetention("user-1", "dQw4w9WgXcQ", "2026-02-30", "2026-03-01"))
      .rejects.toThrow("Analytics dates must be valid");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("reserves quota before making creator Analytics requests", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ rows: [] }) });
    await service.getVideoRetention("user-1", "dQw4w9WgXcQ", "2026-01-01", "2026-12-01");
    expect(mockQuota.reserveCall).toHaveBeenCalledWith("youtubeAnalytics.reports.query");
  });

});
