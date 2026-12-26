"use client";

import { useMemo, useState } from "react";
import { Play } from "lucide-react";

interface SceneItem {
  id: string;
  label: string;
  title: string;
  timeRange: string;
  duration: string;
  platform: string;
  score: string;
  startIndex: number;
  endIndex: number;
  accentClass: string;
}

const TOTAL_SECONDS = 754; // 12:34
const BAR_COUNT = 60;

const SCENES: SceneItem[] = [
  {
    id: "scene-1",
    label: "Scene 01",
    title: "Opening hook",
    timeRange: "02:30 – 03:46",
    duration: "36s",
    platform: "YouTube Shorts",
    score: "0.94",
    startIndex: 12,
    endIndex: 18,
    accentClass: "bg-muted-foreground/45",
  },
  {
    id: "scene-2",
    label: "Scene 02",
    title: "Core demonstration",
    timeRange: "07:20 – 08:48",
    duration: "42s",
    platform: "TikTok",
    score: "0.89",
    startIndex: 35,
    endIndex: 42,
    accentClass: "bg-muted-foreground/35",
  },
  {
    id: "scene-3",
    label: "Scene 03",
    title: "Closing takeaway",
    timeRange: "10:28 – 11:44",
    duration: "28s",
    platform: "Instagram Reels",
    score: "0.85",
    startIndex: 50,
    endIndex: 56,
    accentClass: "bg-muted-foreground/25",
  },
];

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function HeroVisual() {
  const [selectedId, setSelectedId] = useState<string>(SCENES[0].id);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const bars = useMemo(() => {
    return Array.from({ length: BAR_COUNT }, (_, i) => {
      const wave = Math.sin(i * 0.28) * 0.24 + 0.34;
      const micro = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const noise = Math.abs(micro) * 0.14;
      const inScene = SCENES.find((s) => i >= s.startIndex && i <= s.endIndex);
      const peakBoost = inScene
        ? 0.36 - Math.abs(i - (inScene.startIndex + inScene.endIndex) / 2) * 0.04
        : 0;
      const value = Math.min(0.98, Math.max(0.14, wave + noise + peakBoost));
      const seconds = Math.round((i / (BAR_COUNT - 1)) * TOTAL_SECONDS);
      return { index: i, value, seconds, sceneId: inScene?.id ?? null };
    });
  }, []);

  const activeScene = SCENES.find((s) => s.id === selectedId) ?? SCENES[0];
  const hoveredBar = hoveredIndex !== null ? bars[hoveredIndex] : null;

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="rounded-[10px] border border-hairline bg-card overflow-hidden">
        {/* Minimal console top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-hairline bg-surface-2/70">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground truncate">
              Building a Sustainable Creator Workflow
            </p>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              12:34 duration · 1.2M views · 3 peak moments
            </p>
          </div>
          <div className="flex items-center gap-5 shrink-0 font-mono tabular-nums text-xs text-muted-foreground">
            <div>
              <span className="text-foreground font-semibold">{activeScene.score}</span>{" "}
              <span>peak</span>
            </div>
            <div className="h-3.5 w-px bg-hairline" aria-hidden="true" />
            <div>
              <span className="text-foreground font-semibold">{activeScene.duration}</span>{" "}
              <span>selected</span>
            </div>
          </div>
        </div>

        {/* Interactive heatmap viewport */}
        <div className="p-4 sm:p-6 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">Audience replay intensity</span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {hoveredBar
                  ? `${formatTime(hoveredBar.seconds)} · ${hoveredBar.value.toFixed(2)} intensity`
                  : `${activeScene.label} · ${activeScene.timeRange}`}
              </span>
            </div>

            <div
              className="flex items-end gap-[2px] sm:gap-[3px] h-24 sm:h-28 pt-2 pb-1 px-1.5 rounded-md border border-hairline/70 bg-surface-2/60"
              role="group"
              aria-label="Interactive YouTube replay intensity heatmap"
              onMouseLeave={() => setHoveredIndex(null)}
            >
              {bars.map((bar) => {
                const isSelected = bar.sceneId === selectedId;
                const isAnyScene = bar.sceneId !== null;
                const isHovered = hoveredIndex === bar.index;

                return (
                  <button
                    key={bar.index}
                    type="button"
                    onMouseEnter={() => setHoveredIndex(bar.index)}
                    onFocus={() => setHoveredIndex(bar.index)}
                    onBlur={() => setHoveredIndex(null)}
                    onClick={() => {
                      if (bar.sceneId) setSelectedId(bar.sceneId);
                    }}
                    aria-label={`${formatTime(bar.seconds)}, intensity ${bar.value.toFixed(2)}${bar.sceneId ? ", select scene" : ""}`}
                    className="flex-1 h-full flex items-end focus:outline-none group cursor-pointer"
                  >
                    <span
                      className={`w-full rounded-[2px] transition-opacity duration-150 ${
                        isSelected || isHovered
                          ? "bg-primary opacity-100"
                          : isAnyScene
                          ? "bg-primary/55 group-hover:opacity-100"
                          : "bg-foreground/15 group-hover:bg-foreground/35"
                      }`}
                      style={{ height: `${Math.round(bar.value * 100)}%` }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-muted-foreground">
              <span>0:00</span>
              <span>4:10</span>
              <span>8:20</span>
              <span>12:34</span>
            </div>
          </div>

          {/* Selectable scene strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {SCENES.map((scene) => {
              const active = scene.id === selectedId;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setSelectedId(scene.id)}
                  aria-pressed={active}
                  className={`text-start rounded-md border p-3.5 transition-colors duration-150 cursor-pointer ${
                    active
                      ? "border-primary/60 bg-primary/[0.05]"
                      : "border-hairline bg-card hover:bg-surface-hover"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-medium ${
                        active ? "text-primary" : "text-foreground"
                      }`}
                    >
                      {scene.label}
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {scene.score}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <div
                      className={`h-12 w-8 shrink-0 rounded-[4px] ${scene.accentClass} flex items-center justify-center border border-hairline`}
                    >
                      <Play className="h-3 w-3 text-foreground/70" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">
                        {scene.title}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums truncate mt-0.5">
                        {scene.duration} · {scene.platform}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
