"use client";

/**
 * B7 — clip range controls for the native clip editor.
 *
 * Edits the single video segment (`SetClipRange`, D2: exactly one segment on
 * timeline 0). Start/end are shown in seconds because that is how the rest of
 * the product speaks about time, but they are stored in milliseconds on the
 * 4-dp millisecond grid the shared schema validates.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { VideoSegment } from "@spikeclip/shared";
import { Input } from "@/components/ui/input";

export interface SegmentControlsProps {
  readonly segment: VideoSegment;
  readonly sourceDurationMs: number;
  readonly onChange: (sourceStartMs: number, sourceEndMs: number) => void;
  readonly disabled?: boolean;
}

const toSeconds = (ms: number): string => (Math.round(ms) / 1000).toFixed(3);

export function SegmentControls({
  segment,
  sourceDurationMs,
  onChange,
  disabled = false,
}: SegmentControlsProps) {
  const t = useTranslations("workspace.editor");
  const [start, setStart] = useState(() => toSeconds(segment.sourceStartMs));
  const [end, setEnd] = useState(() => toSeconds(segment.sourceEndMs));
  const [error, setError] = useState<string | null>(null);

  // Re-sync when the segment changes underneath us (seed, revision load).
  useEffect(() => {
    setStart(toSeconds(segment.sourceStartMs));
    setEnd(toSeconds(segment.sourceEndMs));
    setError(null);
  }, [segment.sourceStartMs, segment.sourceEndMs]);

  const commit = (nextStart: string, nextEnd: string): void => {
    const startMs = Math.round(Number(nextStart) * 1000);
    const endMs = Math.round(Number(nextEnd) * 1000);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      setError(t("segmentErrorNumber"));
      return;
    }
    if (startMs < 0) {
      setError(t("segmentErrorNegative"));
      return;
    }
    if (endMs <= startMs) {
      setError(t("segmentErrorOrder"));
      return;
    }
    if (endMs > sourceDurationMs) {
      setError(t("segmentErrorMax", { duration: toSeconds(sourceDurationMs) }));
      return;
    }
    setError(null);
    onChange(startMs, endMs);
  };

  const durationSeconds = (segment.sourceEndMs - segment.sourceStartMs) / 1000;

  return (
    <div className="space-y-3" data-testid="segment-controls">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="segment-start">
            {t("segmentStart")}
          </label>
          <Input
            id="segment-start"
            type="number"
            min={0}
            step={0.1}
            value={start}
            onChange={(event) => {
              setStart(event.target.value);
              commit(event.target.value, end);
            }}
            disabled={disabled}
            className="h-9 font-mono tabular-nums"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="segment-end">
            {t("segmentEnd")}
          </label>
          <Input
            id="segment-end"
            type="number"
            min={0}
            step={0.1}
            value={end}
            onChange={(event) => {
              setEnd(event.target.value);
              commit(start, event.target.value);
            }}
            disabled={disabled}
            className="h-9 font-mono tabular-nums"
          />
        </div>
        <div className="space-y-1 col-span-2 sm:col-span-1">
          <span className="text-xs font-medium text-muted-foreground">{t("segmentDuration")}</span>
          <p className="flex h-9 items-center rounded-md border border-hairline bg-surface/50 px-3 font-mono text-sm tabular-nums">
            {durationSeconds.toFixed(3)}
          </p>
        </div>
      </div>
      {error !== null && (
        <p className="text-sm text-destructive" role="alert" data-testid="segment-error">
          {error}
        </p>
      )}
    </div>
  );
}
