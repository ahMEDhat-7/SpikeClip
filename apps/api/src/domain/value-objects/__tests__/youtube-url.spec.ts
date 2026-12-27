import { YoutubeUrl } from "../youtube-url";

const VIDEO_ID = "dQw4w9WgXcQ";

describe("YoutubeUrl", () => {
  it.each([
    `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}`,
    `https://www.youtube.com/shorts/${VIDEO_ID}`,
    `https://www.youtube.com/embed/${VIDEO_ID}`,
    `https://m.youtube.com/watch?v=${VIDEO_ID}`,
    `https://www.youtube.com/live/${VIDEO_ID}`,
  ])("accepts supported YouTube URL %s", (input) => {
    expect(YoutubeUrl.create(input).toString()).toBe(input);
    expect(YoutubeUrl.isValid(input)).toBe(true);
  });

  it.each([
    "https://vimeo.com/123456",
    "https://google.com",
    "https://youtube.com.evil.example/watch?v=" + VIDEO_ID,
    "https://evil.example/youtube.com/watch?v=" + VIDEO_ID,
    "https://youtube.com@evil.example/watch?v=" + VIDEO_ID,
    "http://youtube.com/watch?v=" + VIDEO_ID,
    "https://youtube.com:8443/watch?v=" + VIDEO_ID,
    "https://youtube.com/watch?v=abc",
    "https://youtu.be/" + VIDEO_ID + "/extra",
    "not a url",
    "",
    "   ",
  ])("rejects invalid URL %s", (input) => {
    expect(YoutubeUrl.isValid(input)).toBe(false);
    expect(() => YoutubeUrl.create(input)).toThrow("Invalid YouTube URL");
  });
});
