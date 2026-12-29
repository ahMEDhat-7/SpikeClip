const ALLOWED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{6,20}$/;

/** Parse supported YouTube watch/share URLs without accepting lookalike hosts. */
export function parseYoutubeVideoId(value: string): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !ALLOWED_HOSTS.has(url.hostname.toLowerCase()) ||
    url.username ||
    url.password ||
    url.port
  ) {
    return null;
  }

  let candidate: string | null = null;
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be" || host === "www.youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (url.pathname === "/watch") {
    candidate = url.searchParams.get("v");
  } else {
    const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)\/?$/);
    candidate = match?.[1] ?? null;
  }

  return candidate && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

export function isValidYoutubeUrl(url: string): boolean {
  return parseYoutubeVideoId(url) !== null;
}
