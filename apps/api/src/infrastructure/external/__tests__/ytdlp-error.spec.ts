import { BadRequestException } from "@nestjs/common";
import { sanitizeYtdlpError } from "../ytdlp.service";

function messageOf(error: BadRequestException): string {
  const response = error.getResponse();
  if (typeof response === "string") return response;
  const message = (response as { message?: unknown }).message;
  return Array.isArray(message) ? message.join(" ") : String(message ?? "");
}

describe("sanitizeYtdlpError", () => {
  it("replaces a raw 403 stderr containing signed URLs and paths", () => {
    const raw = new Error(
      "Command failed: yt-dlp --js-runtimes node -o /tmp/editor-src-abc/section.mp4 " +
        "https://www.youtube.com/watch?v=CCRxEbi75iE " +
        "ERROR: [https] HTTP error 403 Forbidden " +
        "https://rr1.googlevideo.com/videoplayback?expire=1797454160&sig=secret-signature " +
        "Error opening input file /tmp/editor-src-abc/section.mp4"
    );

    const sanitized = sanitizeYtdlpError(raw);
    const message = messageOf(sanitized);

    expect(sanitized).toBeInstanceOf(BadRequestException);
    expect(message).toContain("HTTP 403");
    expect(message).toContain("authorized");
    expect(message).not.toMatch(/https?:\/\//);
    expect(message).not.toContain("/tmp/");
    expect(message).not.toContain("sig=secret-signature");
    expect(message).not.toContain("Command failed");
    expect(message.length).toBeLessThanOrEqual(200);
  });

  it("returns an actionable unavailable-source message without provider details", () => {
    const message = messageOf(
      sanitizeYtdlpError(new Error("ERROR: Video unavailable -- private video"))
    );

    expect(message).toContain("unavailable");
    expect(message).not.toContain("Video unavailable");
  });

  it("keeps timeout errors actionable and bounded", () => {
    const message = messageOf(
      sanitizeYtdlpError(new Error("Timeout: yt-dlp section download exceeded 300000ms"))
    );

    expect(message).toContain("timed out");
    expect(message).not.toContain("300000ms");
  });

  it("uses a generic message for unknown external failures", () => {
    const message = messageOf(
      sanitizeYtdlpError("unexpected /tmp/path with token=abc123")
    );

    expect(message).toContain("provider details were redacted");
    expect(message).not.toContain("/tmp/path");
    expect(message).not.toContain("token=abc123");
  });
});
