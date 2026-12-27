import { YoutubeUrl } from "../youtube-url";

const VIDEO_ID = "dQw4w9WgXcQ";

describe("YoutubeUrl (unit)", () => {
  it.each([
    `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}`,
    `https://www.youtube.com/embed/${VIDEO_ID}`,
    `https://m.youtube.com/watch?v=${VIDEO_ID}`,
    `https://www.youtube.com/shorts/${VIDEO_ID}`,
  ])("accepts %s", (input) => {
    expect(YoutubeUrl.create(input).toString()).toBe(input);
  });

  it.each(["", "   ", "https://google.com", "https://vimeo.com/123", "not-a-url", "https://youtube.com/watch?v=abc"])(
    "rejects %s",
    (input) => expect(() => YoutubeUrl.create(input)).toThrow("Invalid YouTube URL"),
  );

  it("isValid agrees with create", () => {
    expect(YoutubeUrl.isValid(`https://youtube.com/watch?v=${VIDEO_ID}`)).toBe(true);
    expect(YoutubeUrl.isValid("https://youtube.com/watch?v=abc")).toBe(false);
  });
});
