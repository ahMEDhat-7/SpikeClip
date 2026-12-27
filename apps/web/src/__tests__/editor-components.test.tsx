import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CaptionCue, NormCropRect, VideoSegment } from "@spikeclip/shared";
import { CaptionCueTable } from "@/presentation/components/editor/CaptionCueTable";
import { CropControls } from "@/presentation/components/editor/CropControls";
import { SegmentControls } from "@/presentation/components/editor/SegmentControls";

/**
 * B7 — editor component behaviour: every mutation is a typed callback and
 * direction is a cue property, never inferred from the UI locale.
 */

const arCue: CaptionCue = {
  id: "cue-0000",
  startMs: 0,
  endMs: 1500,
  text: "مرحبا بالعالم",
  language: "ar",
  direction: "rtl",
  styleId: "style-default",
};

const enCue: CaptionCue = {
  id: "cue-0001",
  startMs: 1500,
  endMs: 3200,
  text: "welcome to the show",
  language: "en",
  direction: "ltr",
  styleId: "style-default",
};

describe("CaptionCueTable", () => {
  const noop = () => undefined;

  it("renders each cue with its own direction and an RTL/LTR badge", () => {
    renderWithIntl(
      <CaptionCueTable
        cues={[arCue, enCue]}
        onTextChange={noop}
        onTimingChange={noop}
        onDelete={noop}
        onAdd={noop}
      />,
    );
    const arabic = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    const english = screen.getByLabelText("Caption text 2") as HTMLInputElement;
    expect(arabic.getAttribute("dir")).toBe("rtl");
    expect(english.getAttribute("dir")).toBe("ltr");
    expect(arabic.value).toBe("مرحبا بالعالم");
    expect(screen.getByText("RTL")).toBeTruthy();
    expect(screen.getByText("LTR")).toBeTruthy();
  });

  it("commits text on blur only when it actually changed", () => {
    const onTextChange = jest.fn();
    renderWithIntl(
      <CaptionCueTable
        cues={[arCue]}
        onTextChange={onTextChange}
        onTimingChange={noop}
        onDelete={noop}
        onAdd={noop}
      />,
    );
    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "مرحبا" } });
    expect(onTextChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onTextChange).toHaveBeenCalledWith("cue-0000", "مرحبا");
  });

  it("never commits an empty caption", () => {
    const onTextChange = jest.fn();
    renderWithIntl(
      <CaptionCueTable
        cues={[arCue]}
        onTextChange={onTextChange}
        onTimingChange={noop}
        onDelete={noop}
        onAdd={noop}
      />,
    );
    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);
    expect(onTextChange).not.toHaveBeenCalled();
  });

  it("emits millisecond timings from the second-based inputs", () => {
    const onTimingChange = jest.fn();
    renderWithIntl(
      <CaptionCueTable
        cues={[arCue]}
        onTextChange={noop}
        onTimingChange={onTimingChange}
        onDelete={noop}
        onAdd={noop}
      />,
    );
    fireEvent.change(screen.getByLabelText("Caption 1 end seconds"), {
      target: { value: "2.5" },
    });
    expect(onTimingChange).toHaveBeenCalledWith("cue-0000", 0, 2500);
  });

  it("deletes a cue and offers an add action", () => {
    const onDelete = jest.fn();
    const onAdd = jest.fn();
    renderWithIntl(
      <CaptionCueTable
        cues={[arCue]}
        onTextChange={noop}
        onTimingChange={noop}
        onDelete={onDelete}
        onAdd={onAdd}
      />,
    );
    fireEvent.click(screen.getByLabelText("Delete caption 1"));
    expect(onDelete).toHaveBeenCalledWith("cue-0000");
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("shows an empty state with the add action", () => {
    const onAdd = jest.fn();
    renderWithIntl(
      <CaptionCueTable
        cues={[]}
        onTextChange={noop}
        onTimingChange={noop}
        onDelete={noop}
        onAdd={onAdd}
      />,
    );
    expect(screen.getByTestId("cues-empty")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});

describe("CropControls", () => {
  // 1920×1080 source: a 9:16 crop is 0.3164 wide × 1.0 tall on the 4-dp grid.
  const sourceCrop: NormCropRect = { x: 0.3418, y: 0, width: 0.3164, height: 1 };

  it("keeps the displayed frame 9:16 while the aspect lock is on", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <CropControls
        crop={sourceCrop}
        sourceWidth={1920}
        sourceHeight={1080}
        onChange={onChange}
      />,
    );
    // Locked by default.
    expect(screen.getByRole("button", { name: "9:16 locked" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Width"), { target: { value: "0.3" } });
    // 0.3 × 1920 px = 576 px wide → 1024 px tall → 1024/1080 = 0.9481.
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ width: 0.3, height: 0.9481 }),
    );
  });

  it("decouples width and height when unlocked", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <CropControls
        crop={sourceCrop}
        sourceWidth={1920}
        sourceHeight={1080}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "9:16 locked" }));
    expect(screen.getByRole("button", { name: "Free crop" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Width"), { target: { value: "0.4" } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ width: 0.4, height: sourceCrop.height }),
    );
  });

  it("keeps the rectangle inside the normalized frame", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <CropControls
        crop={{ x: 0.9, y: 0.9, width: 0.3164, height: 1 }}
        sourceWidth={1920}
        sourceHeight={1080}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText("X"), { target: { value: "0.95" } });
    const next = onChange.mock.calls[0][0] as NormCropRect;
    expect(next.x + next.width).toBeLessThanOrEqual(1);
    expect(next.y + next.height).toBeLessThanOrEqual(1);
  });
});

describe("SegmentControls", () => {
  const segment: VideoSegment = {
    id: "seg-1",
    sourceStartMs: 0,
    sourceEndMs: 60_000,
    durationMs: 60_000,
    timelineStartMs: 0,
  };

  it("commits a valid range in milliseconds", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <SegmentControls segment={segment} sourceDurationMs={120_000} onChange={onChange} />,
    );
    fireEvent.change(screen.getByLabelText("End (s)"), { target: { value: "25" } });
    expect(onChange).toHaveBeenCalledWith(0, 25_000);
  });

  it("rejects an end that is not after the start", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <SegmentControls segment={segment} sourceDurationMs={120_000} onChange={onChange} />,
    );
    fireEvent.change(screen.getByLabelText("Start (s)"), { target: { value: "70" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("segment-error")).toBeTruthy();
  });

  it("rejects an end beyond the source duration", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <SegmentControls segment={segment} sourceDurationMs={60_000} onChange={onChange} />,
    );
    fireEvent.change(screen.getByLabelText("End (s)"), { target: { value: "90" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("segment-error")).toBeTruthy();
  });
});
