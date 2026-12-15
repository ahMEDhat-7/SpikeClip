/**
 * B2 — `FfmpegService.overlayCaptions` render-path routing.
 *
 * The contract under test: Arabic captions must never reach ffmpeg's
 * `drawtext` (it cannot shape and reorder Arabic at the same time), so they
 * are rendered through libass instead, while LTR captions keep the historical
 * path unchanged.
 */
import { execFile } from "child_process";
import { FfmpegService } from "../ffmpeg.service";
import type { CaptionOverlay } from "../../../domain/services/video-processor";

jest.mock("child_process", () => ({
  execFile: jest.fn(
    (
      _cmd: string,
      _args: string[],
      cb: (err: Error | null, stdout: string, stderr: string) => void
    ) => cb(null, "", "")
  ),
}));

const execFileMock = execFile as unknown as jest.Mock;

function caption(overrides: Partial<CaptionOverlay> & Pick<CaptionOverlay, "text">): CaptionOverlay {
  return {
    font: "inter",
    size: 48,
    color: "#FFFFFF",
    position: "center",
    animation: "none",
    startFrame: 0,
    endFrame: 30,
    ...overrides,
  };
}

function vfOf(callIndex: number): string {
  const args = execFileMock.mock.calls[callIndex][1] as string[];
  const vfIndex = args.indexOf("-vf");
  return vfIndex === -1 ? "" : (args[vfIndex + 1] ?? "");
}

describe("FfmpegService.overlayCaptions routing (B2)", () => {
  let service: FfmpegService;

  beforeEach(() => {
    execFileMock.mockClear();
    service = new FfmpegService();
  });

  it("copies the input when there are no captions", async () => {
    await service.overlayCaptions("/in.mp4", "/out.mp4", [], 10);
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(execFileMock.mock.calls[0][0]).toBe("cp");
  });

  it("keeps unstyled LTR captions on the SRT/libass path", async () => {
    await service.overlayCaptions("/in.mp4", "/out.mp4", [caption({ text: "plain caption" })], 10);
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(vfOf(0)).toContain("subtitles=");
  });

  it("keeps styled LTR captions on the drawtext path", async () => {
    await service.overlayCaptions("/in.mp4", "/out.mp4", [caption({ text: "styled", color: "#FF0000" })], 10);
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(vfOf(0)).toContain("drawtext=");
  });

  it("renders Arabic captions through libass with the bundled fonts", async () => {
    await service.overlayCaptions("/in.mp4", "/out.mp4", [caption({ text: "مرحبا بالعالم" })], 10);

    expect(execFileMock).toHaveBeenCalledTimes(1);
    const vf = vfOf(0);
    expect(vf).toContain("ass=");
    expect(vf).toContain("fontsdir=");
    // drawtext must not see the Arabic caption at all.
    expect(vf).not.toContain("drawtext=");
  });

  it("composites LTR first and Arabic second for mixed documents", async () => {
    await service.overlayCaptions(
      "/in.mp4",
      "/out.mp4",
      [caption({ text: "english caption", color: "#FF0000" }), caption({ text: "نص عربي" })],
      10
    );

    expect(execFileMock).toHaveBeenCalledTimes(2);
    expect(vfOf(0)).toContain("drawtext=");
    expect(vfOf(1)).toContain("ass=");
    // The libass pass consumes the output of the first pass.
    const secondInput = (execFileMock.mock.calls[1][1] as string[])[2];
    expect(secondInput).not.toBe("/in.mp4");
    expect(secondInput).toContain("ltr-captions");
  });

  it("never passes Arabic text to drawtext even when styles are present", async () => {
    await service.overlayCaptions(
      "/in.mp4",
      "/out.mp4",
      [caption({ text: "مرحبا", color: "#FF0000", backgroundEnabled: true, backgroundColor: "#000000" })],
      10
    );

    expect(vfOf(0)).not.toContain("drawtext=");
    expect(vfOf(0)).toContain("ass=");
  });
});
