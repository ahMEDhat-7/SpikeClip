import { InvalidUrlException } from "../exceptions/invalid-url.exception";

/**
 * A validated YouTube watch URL. Parsing is deliberately host-aware: a URL
 * merely containing "youtube.com" in its path or query must never pass.
 */
export class YoutubeUrl {
  private static readonly VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
  private static readonly YOUTUBE_HOSTS = new Set([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "www.youtu.be",
  ]);

  private constructor(private readonly value: string, readonly videoId: string) {}

  static create(input: string): YoutubeUrl {
    const value = typeof input === "string" ? input.trim() : "";
    const videoId = YoutubeUrl.extractVideoId(value);
    if (!videoId) throw new InvalidUrlException(value);
    return new YoutubeUrl(value, videoId);
  }

  static isValid(input: string): boolean {
    return YoutubeUrl.extractVideoId(input) !== null;
  }

  private static extractVideoId(input: string): string | null {
    if (typeof input !== "string" || input.length === 0 || input.length > 2048) return null;

    try {
      const parsed = new URL(input);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol !== "https:" ||
        !YoutubeUrl.YOUTUBE_HOSTS.has(host) ||
        parsed.username.length > 0 ||
        parsed.password.length > 0 ||
        (parsed.port !== "" && parsed.port !== "443")
      ) {
        return null;
      }

      let candidate: string | null = null;
      if (host === "youtu.be" || host === "www.youtu.be") {
        const segments = parsed.pathname.split("/").filter(Boolean);
        if (segments.length === 1) candidate = segments[0] ?? null;
      } else if (parsed.pathname === "/watch") {
        candidate = parsed.searchParams.get("v");
      } else {
        candidate = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})\/?$/)?.[1] ?? null;
      }

      return candidate && YoutubeUrl.VIDEO_ID.test(candidate) ? candidate : null;
    } catch {
      return null;
    }
  }

  toString(): string {
    return this.value;
  }
}
