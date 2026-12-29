import { isValidYoutubeUrl } from "../domain/entities/youtube-url";

describe("YoutubeUrl validation", () => {
  it("validates YouTube watch URLs", () => {
    expect(isValidYoutubeUrl("https://youtube.com/watch?v=abc12345678")).toBe(true);
  });

  it("validates youtu.be URLs", () => {
    expect(isValidYoutubeUrl("https://youtu.be/abc12345678")).toBe(true);
  });

  it("validates shorts URLs", () => {
    expect(isValidYoutubeUrl("https://youtube.com/shorts/abc12345678")).toBe(true);
  });

  it("rejects lookalike hosts, malformed IDs and unsupported protocols", () => {
    expect(isValidYoutubeUrl("https://youtube.com.evil.example/watch?v=abc12345678")).toBe(false);
    expect(isValidYoutubeUrl("https://youtube.com/watch?v=abc")).toBe(false);
    expect(isValidYoutubeUrl("javascript://youtube.com/watch?v=abc12345678")).toBe(false);
    expect(isValidYoutubeUrl("https://vimeo.com/123")).toBe(false);
  });
});
