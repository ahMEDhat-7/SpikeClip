import type { YoutubeApiPort, YoutubeChannel, YoutubeVideo, YoutubeConnection } from "../../domain/ports/youtube-api.port";
import { throwApiError } from "@/lib/api-error";
import { requireGoogleAuthorizationUrl } from "@/lib/google-oauth-url";

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...options });
  if (!res.ok) await throwApiError(res, "The YouTube request could not be completed.", { redirectOnUnauthorized: true });
  return res.json() as Promise<T>;
}

export class YoutubeApiClient implements YoutubeApiPort {
  async getStatus(signal?: AbortSignal): Promise<{ connected: boolean; connections: YoutubeConnection[] }> {
    return fetchJson("/api/youtube/status", { signal });
  }

  async connect(): Promise<void> {
    // Start OAuth in the browser so Better Auth can set its signed state cookies.
    const res = await fetch("/api/auth/link-social", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "google",
        scopes: [
          "https://www.googleapis.com/auth/youtube.readonly",
          "https://www.googleapis.com/auth/yt-analytics.readonly",
        ],
        callbackURL: `${window.location.origin}/api/youtube/connect/complete`,
        errorCallbackURL: `${window.location.origin}/projects?youtube=error`,
        additionalParams: { access_type: "offline", prompt: "consent" },
      }),
    });
    if (!res.ok) await throwApiError(res, "Could not start Google YouTube authorization.", { redirectOnUnauthorized: true });
    const body: unknown = await res.json().catch(() => null);
    if (typeof body !== "object" || body === null || !("url" in body)) {
      throw new Error("Google did not return an authorization URL.");
    }
    window.location.assign(requireGoogleAuthorizationUrl(body.url));
  }

  async getChannel(signal?: AbortSignal): Promise<YoutubeChannel> {
    return fetchJson("/api/youtube/channel", { signal });
  }

  async listVideos(options?: { maxResults?: number; pageToken?: string }, signal?: AbortSignal): Promise<{ items: YoutubeVideo[]; nextPageToken?: string }> {
    const params = new URLSearchParams();
    if (options?.maxResults) params.set("max_results", options.maxResults.toString());
    if (options?.pageToken) params.set("page_token", options.pageToken);
    const qs = params.toString();
    return fetchJson(`/api/youtube/videos${qs ? `?${qs}` : ""}`, { signal });
  }

  async getVideo(videoId: string, signal?: AbortSignal): Promise<YoutubeVideo> {
    return fetchJson(`/api/youtube/videos/${encodeURIComponent(videoId)}`, { signal });
  }

  async sync(connectionId: string): Promise<{ synced: boolean }> {
    return fetchJson(`/api/youtube/sync/${encodeURIComponent(connectionId)}`, { method: "POST" });
  }

  async disconnect(connectionId: string): Promise<void> {
    await fetchJson(`/api/youtube/disconnect/${encodeURIComponent(connectionId)}`, { method: "DELETE" });
  }
}
