"use client";

/**
 * The project's centre of gravity (C3, C9, C10): every discovered moment as a
 * portrait card with its heat, time range, why it was picked and what
 * happened to its clip. Edit only appears when a clip exists; otherwise the
 * card offers "Make clip" — no more dead-end editor (B5).
 */
import { useMemo, useState } from "react";
import {
  Check,
  Download,
  Flame,
  Loader2,
  Pencil,
  Play,
  Scissors,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import type { GeneratedClip, ProjectScene, ProjectSource } from "@/domain/ports/project-api.port";
import { PLATFORMS, type PlatformId } from "@/domain/entities/platform";
import { clipName, formatDuration, formatRange, heatLevel, scorePercent } from "@/lib/status";
import { cn } from "@/lib/utils";
import { HeatStrip } from "./HeatStrip";
import { DISCOVERY_LABEL, momentInsight } from "./moment-utils";

const HEAT_TEXT = ["text-heat-0", "text-heat-1", "text-heat-2", "text-heat-3", "text-heat-4"] as const;
const HEAT_BG = ["bg-heat-0", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"] as const;
const ACTIVE_CLIP = new Set(["pending", "queued", "processing", "running", "rendering"]);

export interface MomentBoardProps {
  readonly scenes: readonly ProjectScene[];
  readonly sources: readonly ProjectSource[];
  readonly clips: readonly GeneratedClip[];
  readonly selectedIds: ReadonlySet<string>;
  readonly onToggle: (sceneId: string) => void;
  readonly onSelectAll: (sceneIds: string[]) => void;
  readonly onClear: () => void;
  readonly onMakeClips: (sceneIds: string[]) => void;
  readonly onEdit: (clipId: string) => void;
  readonly onDownload: (clipId: string) => void;
  readonly exporting: boolean;
  readonly platform: PlatformId;
  readonly onPlatformChange: (platform: PlatformId) => void;
  readonly captionLanguages: readonly string[];
}

function latestClipFor(sceneId: string, clips: readonly GeneratedClip[]): GeneratedClip | undefined {
  return clips
    .filter((clip) => clip.sceneId === sceneId)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
}

function MomentCard({
  scene,
  source,
  clip,
  selected,
  focused,
  captionLanguages,
  exporting,
  onToggle,
  onMake,
  onEdit,
  onDownload,
}: {
  scene: ProjectScene;
  source: ProjectSource | undefined;
  clip: GeneratedClip | undefined;
  selected: boolean;
  focused: boolean;
  captionLanguages: readonly string[];
  exporting: boolean;
  onToggle: () => void;
  onMake: () => void;
  onEdit: () => void;
  onDownload: () => void;
}) {
  const pct = scorePercent(scene.score);
  const level = heatLevel(pct);
  const insight = momentInsight(scene);
  const name = clipName(scene.rank, scene.startTime, scene.endTime);
  const clipActive = clip !== undefined && ACTIVE_CLIP.has(clip.status);
  const rejected = scene.status === "rejected";

  return (
    <li
      id={`moment-${scene.id}`}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-surface transition-[border-color,box-shadow]",
        selected ? "border-primary/70 shadow-[0_0_0_1px_var(--color-primary)]" : "border-hairline hover:border-foreground/20",
        focused && "ring-2 ring-ring ring-offset-2 ring-offset-background",
        rejected && "opacity-60",
      )}
      data-testid="moment-card"
    >
      {/* Portrait preview: the output is 9:16, so the card is too (C10). */}
      <div className="relative aspect-[9/16] max-h-80 w-full overflow-hidden bg-muted">
        {source?.thumbnailUrl ? (
          <img
            src={source.thumbnailUrl}
            alt=""
            className="absolute inset-0 h-full w-full scale-[1.35] object-cover"
            loading="lazy"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <Play className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-black/30" aria-hidden="true" />

        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-bold text-white tabular",
              HEAT_BG[level],
            )}
            title="Heat score — how strongly viewers reacted"
          >
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
            {pct ?? "–"}
            <span className="sr-only"> heat</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onToggle}
          aria-pressed={selected}
          aria-label={`${selected ? "Deselect" : "Select"} ${name}`}
          className={cn(
            "absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
            selected ? "border-primary bg-primary text-primary-foreground" : "border-white/70 bg-black/30 text-transparent hover:text-white/80",
          )}
        >
          <Check className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="absolute inset-x-0 bottom-0 space-y-1.5 p-3 text-white">
          <div className="flex flex-wrap gap-1" aria-label="Caption languages">
            {captionLanguages.map((lang) => (
              <span
                key={lang}
                className={cn(
                  "rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur",
                  lang === "AR" && "font-arabic",
                )}
              >
                {lang === "AR" ? "عربي" : lang === "AUTO" ? "Auto" : lang}
              </span>
            ))}
          </div>
          <p className="text-sm font-semibold leading-tight">{name}</p>
          <p className="text-xs text-white/75 tabular">{formatDuration(scene.duration)}</p>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide", HEAT_TEXT[Math.max(level, 2)])}>
            {insight.discovery === "semantic" ? <Sparkles className="h-3 w-3" aria-hidden="true" /> : <Flame className="h-3 w-3" aria-hidden="true" />}
            {DISCOVERY_LABEL[insight.discovery]}
          </span>
          {insight.tightened && <span className="text-[11px] text-muted-foreground">· cuts tightened</span>}
        </div>
        {insight.explanation && (
          <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground" title={insight.explanation}>
            {insight.explanation}
          </p>
        )}

        <div className="mt-auto space-y-2 pt-1">
          {rejected ? (
            <StatusPill status="skipped" label="Dropped by quality check" />
          ) : clip !== undefined ? (
            <StatusPill status={clip.status} progress={clip.progress} />
          ) : null}
          {clip?.status === "failed" && clip.errorMessage && (
            <p className="line-clamp-2 break-words text-[11px] text-danger" title={clip.errorMessage}>
              {clip.errorMessage}
            </p>
          )}

          <div className="flex gap-1.5">
            {clip === undefined || clip.status === "failed" ? (
              <Button
                size="sm"
                variant={clip?.status === "failed" ? "outline" : "default"}
                className="h-9 flex-1"
                onClick={onMake}
                disabled={exporting || rejected}
              >
                <Scissors className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {clip?.status === "failed" ? "Try again" : "Make clip"}
              </Button>
            ) : (
              <Button size="sm" variant="outline" className="h-9 flex-1" onClick={onEdit} disabled={clipActive}>
                {clipActive ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                Edit
              </Button>
            )}
            {clip?.status === "completed" && (
              <Button
                size="icon"
                variant="secondary"
                className="h-9 w-9 shrink-0"
                onClick={onDownload}
                aria-label={`Download ${name}`}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

export function MomentBoard({
  scenes,
  sources,
  clips,
  selectedIds,
  onToggle,
  onSelectAll,
  onClear,
  onMakeClips,
  onEdit,
  onDownload,
  exporting,
  platform,
  onPlatformChange,
  captionLanguages,
}: MomentBoardProps) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<string>("all");

  const sorted = useMemo(() => {
    const filtered = sourceFilter === "all" ? scenes : scenes.filter((s) => s.sourceId === sourceFilter);
    return [...filtered].sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      return (b.score ?? 0) - (a.score ?? 0);
    });
  }, [scenes, sourceFilter]);

  const sourcesWithScenes = sources.filter((s) => scenes.some((scene) => scene.sourceId === s.id));
  const stripSource =
    sourceFilter !== "all" ? sources.find((s) => s.id === sourceFilter) : sourcesWithScenes.length === 1 ? sourcesWithScenes[0] : undefined;
  const selectedCount = sorted.filter((s) => selectedIds.has(s.id)).length;

  const focusMoment = (id: string) => {
    setFocusedId(id);
    document.getElementById(`moment-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  if (scenes.length === 0) {
    return (
      <section aria-labelledby="moments-title" className="rounded-2xl border border-dashed border-hairline bg-surface/40 p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
          <Flame className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 id="moments-title" className="text-lg font-semibold">
          Moments will appear here
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          Add a source and press Make clips. SpikeClip reads where viewers rewatch, then picks and ranks the strongest moments.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="moments-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="moments-title" className="text-lg font-semibold">
            Moments <span className="text-muted-foreground tabular">({sorted.length})</span>
          </h2>
          <p className="text-xs text-muted-foreground">Ranked by heat. Pick the ones you want as clips.</p>
        </div>
        {sourcesWithScenes.length > 1 && (
          <select
            aria-label="Filter moments by source"
            className="h-9 max-w-[16rem] rounded-lg border border-input bg-background px-2 text-sm"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="all">All sources</option>
            {sourcesWithScenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title ?? s.youtubeUrl}
              </option>
            ))}
          </select>
        )}
      </div>

      {stripSource && (
        <HeatStrip
          moments={sorted.filter((s) => s.sourceId === stripSource.id)}
          duration={stripSource.duration}
          activeId={focusedId}
          onSelect={focusMoment}
        />
      )}

      {/* Sticky action bar: selection + platform + make (C3, B13). */}
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-background/90 p-2 backdrop-blur lg:top-2">
        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={() => (selectedCount === sorted.length ? onClear() : onSelectAll(sorted.map((s) => s.id)))}
        >
          {selectedCount === sorted.length ? "Clear selection" : "Select all"}
        </Button>
        <div role="radiogroup" aria-label="Target platform" className="flex flex-wrap gap-1">
          {PLATFORMS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={platform === p.id}
              onClick={() => onPlatformChange(p.id)}
              title={p.description}
              className={cn(
                "h-9 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                platform === p.id ? "border-foreground/30 bg-foreground text-background" : "border-hairline text-muted-foreground hover:text-foreground",
              )}
            >
              {p.name}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          className="ml-auto h-9"
          disabled={selectedCount === 0 || exporting}
          onClick={() => onMakeClips(sorted.filter((s) => selectedIds.has(s.id)).map((s) => s.id))}
        >
          {exporting ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Scissors className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          )}
          Make {selectedCount > 0 ? selectedCount : ""} clip{selectedCount === 1 ? "" : "s"}
        </Button>
      </div>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {sorted.map((scene) => {
          const clip = latestClipFor(scene.id, clips);
          return (
            <MomentCard
              key={scene.id}
              scene={scene}
              source={sources.find((s) => s.id === scene.sourceId)}
              clip={clip}
              selected={selectedIds.has(scene.id)}
              focused={focusedId === scene.id}
              captionLanguages={captionLanguages}
              exporting={exporting}
              onToggle={() => onToggle(scene.id)}
              onMake={() => onMakeClips([scene.id])}
              onEdit={() => clip && onEdit(clip.id)}
              onDownload={() => clip && onDownload(clip.id)}
            />
          );
        })}
      </ul>
    </section>
  );
}
