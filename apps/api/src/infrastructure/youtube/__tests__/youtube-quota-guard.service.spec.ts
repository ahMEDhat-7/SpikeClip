import { ServiceUnavailableException } from "@nestjs/common";
import { YouTubeQuotaGuard } from "../youtube-quota-guard.service";

describe("YouTubeQuotaGuard", () => {
  const redis = {
    reserveCounter: jest.fn(),
    getCounter: jest.fn(),
  };
  let guard: YouTubeQuotaGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.YOUTUBE_DAILY_QUOTA_LIMIT = "10000";
    guard = new YouTubeQuotaGuard(redis as any);
    redis.reserveCounter.mockResolvedValue({ allowed: true, used: 1 });
    redis.getCounter.mockResolvedValue(3);
  });

  afterEach(() => {
    delete process.env.YOUTUBE_DAILY_QUOTA_LIMIT;
  });

  it("reserves the correct cost atomically in the shared store", async () => {
    await guard.reserveCall("youtube.search.list");
    expect(redis.reserveCounter).toHaveBeenCalledWith(
      expect.stringMatching(/^spikeclip:youtube:quota:\\d{4}-\\d{2}-\\d{2}$/),
      100,
      10000,
      48 * 60 * 60,
    );
  });

  it("uses the documented one-unit cost for video and Analytics list calls", async () => {
    await guard.reserveCall("youtube.videos.list");
    await guard.reserveCall("youtubeAnalytics.reports.query");
    expect(redis.reserveCounter).toHaveBeenNthCalledWith(1, expect.any(String), 1, 10000, 172800);
    expect(redis.reserveCounter).toHaveBeenNthCalledWith(2, expect.any(String), 1, 10000, 172800);
  });

  it("rejects a reservation that would exceed the shared daily limit", async () => {
    redis.reserveCounter.mockResolvedValue({ allowed: false, used: 10000 });
    await expect(guard.reserveCall("youtube.channels.list")).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("fails closed when Redis quota accounting is unavailable", async () => {
    redis.reserveCounter.mockRejectedValue(new Error("redis down"));
    await expect(guard.reserveCall("youtube.channels.list")).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("reports shared usage and remaining quota", async () => {
    await expect(guard.getUsage()).resolves.toMatchObject({ used: 3, limit: 10000, remaining: 9997 });
    expect(redis.getCounter).toHaveBeenCalledWith(expect.stringMatching(/^spikeclip:youtube:quota:/));
  });
});
