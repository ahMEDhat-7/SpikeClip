"use client";

/**
 * B7 — crop controls for the native clip editor.
 *
 * The crop is a normalized rectangle on the 4-dp grid (shared
 * `NormCropRectSchema`, invariant `CROP_GRID`). With the aspect lock on (the
 * default), width and height are coupled so the *displayed* frame stays 9:16
 * for the actual source dimensions — the normalized ratio alone is not the
 * output aspect, because the source may not be square-pixel 1:1.
 */
import { useState } from "react";
import type { NormCropRect } from "@spikeclip/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface CropControlsProps {
  readonly crop: NormCropRect;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly onChange: (crop: NormCropRect) => void;
  readonly disabled?: boolean;
}

const TARGET_ASPECT = 9 / 16;
const grid = (value: number): number => Math.round(value * 10_000) / 10_000;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Height (normalized) that keeps the cropped frame at 9:16 for this source. */
function heightForWidth(width: number, sourceWidth: number, sourceHeight: number): number {
  const displayHeight = (width * sourceWidth) / TARGET_ASPECT;
  return displayHeight / sourceHeight;
}

/** Width (normalized) that keeps the cropped frame at 9:16 for this source. */
function widthForHeight(height: number, sourceWidth: number, sourceHeight: number): number {
  const displayWidth = height * sourceHeight * TARGET_ASPECT;
  return displayWidth / sourceWidth;
}

function quantize(rect: NormCropRect): NormCropRect {
  return {
    x: grid(rect.x),
    y: grid(rect.y),
    width: grid(rect.width),
    height: grid(rect.height),
  };
}

/** Fit the rect into [0,1] on both axes without changing its size. */
function fitInside(rect: NormCropRect): NormCropRect {
  return {
    ...rect,
    x: clamp01(Math.min(rect.x, 1 - rect.width)),
    y: clamp01(Math.min(rect.y, 1 - rect.height)),
  };
}

export function CropControls({
  crop,
  sourceWidth,
  sourceHeight,
  onChange,
  disabled = false,
}: CropControlsProps) {
  const [locked, setLocked] = useState(true);

  const applyWidth = (rawWidth: number): void => {
    if (!Number.isFinite(rawWidth) || rawWidth <= 0) return;
    const width = Math.min(1, rawWidth);
    const next: NormCropRect = locked
      ? { ...crop, width, height: clamp01(heightForWidth(width, sourceWidth, sourceHeight)) }
      : { ...crop, width };
    onChange(quantize(fitInside(next)));
  };

  const applyHeight = (rawHeight: number): void => {
    if (!Number.isFinite(rawHeight) || rawHeight <= 0) return;
    const height = Math.min(1, rawHeight);
    const next: NormCropRect = locked
      ? { ...crop, height, width: clamp01(widthForHeight(height, sourceWidth, sourceHeight)) }
      : { ...crop, height };
    onChange(quantize(fitInside(next)));
  };

  const applyOffset = (axis: "x" | "y", rawValue: number): void => {
    if (!Number.isFinite(rawValue)) return;
    onChange(quantize(fitInside({ ...crop, [axis]: clamp01(rawValue) })));
  };

  const field = (axis: "x" | "y" | "width" | "height", label: string, onCommit: (v: number) => void) => (
    <div key={axis} className="space-y-1">
      <label
        className="text-xs font-medium text-muted-foreground"
        htmlFor={`crop-${axis}`}
      >
        {label}
      </label>
      <Input
        id={`crop-${axis}`}
        type="number"
        min={axis === "width" || axis === "height" ? 0.01 : 0}
        max={1}
        step={0.0001}
        value={crop[axis]}
        onChange={(event) => onCommit(Number(event.target.value))}
        disabled={disabled}
        className="h-9 font-mono tabular-nums"
      />
    </div>
  );

  return (
    <div className="space-y-3" data-testid="crop-controls">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Normalized crop on a 0–1 grid (4 decimal places).
        </p>
        <Button
          type="button"
          variant={locked ? "default" : "outline"}
          size="sm"
          onClick={() => setLocked((value) => !value)}
          disabled={disabled}
          aria-pressed={locked}
        >
          {locked ? "9:16 locked" : "Free crop"}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {field("x", "X", (value) => applyOffset("x", value))}
        {field("y", "Y", (value) => applyOffset("y", value))}
        {field("width", "Width", applyWidth)}
        {field("height", "Height", applyHeight)}
      </div>
      <p className="text-xs text-muted-foreground font-mono tabular-nums">
        Output: 1080×1920 (9:16) · Source: {sourceWidth}×{sourceHeight}
      </p>
    </div>
  );
}
