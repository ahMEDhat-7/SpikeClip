"use client";

/**
 * Where the moments sit in the source video, coloured by heat (C3, C9).
 * Each moment is a button so the strip doubles as navigation.
 */
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { formatClipTime, formatRange, heatLevel, scorePercent } from "@/lib/status";

export interface HeatStripMoment {
  readonly id: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly score: number | null;
  readonly rank: number | null;
}

const HEAT_BG = ["bg-heat-0", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"] as const;

export function HeatStrip({
  moments,
  duration,
  activeId,
  onSelect,
  className,
}: {
  readonly moments: readonly HeatStripMoment[];
  readonly duration: number | null;
  readonly activeId?: string | null;
  readonly onSelect?: (id: string) => void;
  readonly className?: string;
}) {
  const t = useTranslations("workspace.moments.heatStrip");
  const total = Math.max(duration ?? 0, ...moments.map((m) => m.endTime), 1);
  return (
    <div className={cn("space-y-1.5", className)}>
      <div
        className="relative h-14 overflow-hidden rounded-lg border border-hairline bg-gradient-to-b from-muted/40 to-muted/10"
        role="group"
        aria-label={t("aria")}
      >
        <div className="absolute inset-x-0 bottom-0 h-px bg-hairline" aria-hidden="true" />
        {moments.map((m) => {
          const pct = scorePercent(m.score);
          const level = heatLevel(pct);
          const left = (m.startTime / total) * 100;
          const width = Math.max(((m.endTime - m.startTime) / total) * 100, 0.8);
          const height = 25 + ((pct ?? 30) / 100) * 75;
          const active = activeId === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelect?.(m.id)}
              className={cn(
                "absolute bottom-0 rounded-t-sm opacity-85 transition-[opacity,transform] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                HEAT_BG[level],
                active && "opacity-100 ring-2 ring-foreground/70",
              )}
              style={{ left: `${left}%`, width: `${width}%`, height: `${height}%` }}
              aria-label={t("momentAria", {
                rank: m.rank ?? "",
                range: formatRange(m.startTime, m.endTime),
                heat: pct !== null ? t("heatSuffix", { pct }) : "",
              })}
              aria-pressed={active}
            />
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular" aria-hidden="true">
        <span>0:00</span>
        <span>{formatClipTime(total / 2)}</span>
        <span>{formatClipTime(total)}</span>
      </div>
    </div>
  );
}
