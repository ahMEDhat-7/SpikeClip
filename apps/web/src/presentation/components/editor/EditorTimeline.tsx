"use client";

/**
 * Clip timeline (C10): the clip's length, caption cues as blocks and a
 * playhead. Clicking the track or a cue seeks the preview.
 */
import { useTranslations } from "next-intl";
import type { CaptionCue } from "@spikeclip/shared";
import { formatClipTime } from "@/lib/status";
import { cn } from "@/lib/utils";

export interface EditorTimelineProps {
  readonly durationMs: number;
  readonly cues: readonly CaptionCue[];
  readonly playheadMs: number;
  readonly activeCueId?: string;
  readonly onSeek: (timelineMs: number) => void;
}

export function EditorTimeline({ durationMs, cues, playheadMs, activeCueId, onSeek }: EditorTimelineProps) {
  const t = useTranslations("workspace.editor");
  const total = Math.max(durationMs, 1);
  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / total) * 100))}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-1.5" data-testid="editor-timeline">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular">
        <span>{t("timeline")}</span>
        <span>
          {formatClipTime(playheadMs / 1000)} / {formatClipTime(total / 1000)}
        </span>
      </div>
      <div
        className="relative h-16 cursor-pointer select-none overflow-hidden rounded-lg border border-hairline bg-muted/30"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onSeek(((e.clientX - rect.left) / rect.width) * total);
        }}
        role="presentation"
      >
        {/* Video track */}
        <div className="absolute inset-x-0 top-2 h-5 rounded bg-gradient-to-r from-primary/25 via-heat-3/25 to-primary/25" aria-hidden="true" />
        {/* Caption track */}
        <ol className="absolute inset-x-0 bottom-2 h-6" aria-label={t("timelineCuesAria")}>
          {cues.map((cue, index) => (
            <li key={cue.id} className="absolute inset-y-0" style={{ left: pct(cue.startMs), width: `calc(${pct(cue.endMs - cue.startMs)} - 2px)` }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(cue.startMs);
                }}
                className={cn(
                  "h-full w-full truncate rounded px-1 text-start text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeCueId === cue.id ? "bg-primary text-primary-foreground" : "bg-foreground/15 text-foreground/80 hover:bg-foreground/25",
                )}
                dir={cue.direction}
                aria-label={t("timelineCueAria", { index: index + 1, time: formatClipTime(cue.startMs / 1000) })}
              >
                {cue.text}
              </button>
            </li>
          ))}
        </ol>
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground" style={{ left: pct(playheadMs) }} aria-hidden="true">
          <div className="-ms-1 h-2 w-2.5 rounded-b bg-foreground" />
        </div>
      </div>
      <div className="flex justify-between text-caption text-muted-foreground tabular" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t}>{formatClipTime((total * t) / 1000)}</span>
        ))}
      </div>
    </div>
  );
}
