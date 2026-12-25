"use client";

import { useState, useCallback } from "react";
import { ScoredBlock, HeatmapSpike } from "@/domain/entities/job";
import { EditableScene, useSceneEditor } from "@/application/hooks/use-scene-editor";
import { HeatmapChart } from "@/presentation/components/heatmap/HeatmapChart";
import { EditableSceneCard } from "./EditableSceneCard";
import { Button } from "@/components/ui/button";
import { Plus, RotateCcw, Scissors, Loader2 } from "lucide-react";
import { formatTime } from "@/lib/format";

interface SceneEditorProps {
  heatmap: HeatmapSpike[];
  suggestedScenes: ScoredBlock[];
  scenesLimit: number;
  onSceneSelect?: (index: number) => void;
  onScenesChange?: (scenes: EditableScene[]) => void;
  showExport?: boolean;
  onExport?: (scenes: Array<{ start_time: number; end_time: number; peak_intensity?: number }>) => void;
  isExporting?: boolean;
}

export function SceneEditor({
  heatmap,
  suggestedScenes,
  scenesLimit,
  showExport = false,
  onExport,
  isExporting = false,
  onSceneSelect,
  onScenesChange,
}: SceneEditorProps) {
  const {
    scenes,
    addMode,
    addStart,
    canAddMore,
    totalDuration,
    startAddScene,
    finishAddScene,
    cancelAddScene,
    updateSceneTime,
    removeScene,
    resetToSuggestions,
  } = useSceneEditor(suggestedScenes, scenesLimit, onScenesChange);

  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [pickingStart, setPickingStart] = useState(false);

  const handleChartClick = useCallback(
    (time: number) => {
      if (!canAddMore && addMode === "idle") return;
      if (addMode === "idle") {
        setPickingStart(false);
        startAddScene(time);
      } else {
        finishAddScene(time);
      }
    },
    [addMode, canAddMore, startAddScene, finishAddScene]
  );

  const handleChartMouseMove = useCallback((time: number | null) => {
    setHoverTime(time);
  }, []);

  const handleDragCreate = useCallback(
    (startTime: number, endTime: number) => {
      if (!canAddMore) return;
      const start = Math.min(startTime, endTime);
      const end = Math.max(startTime, endTime);
      if (end - start < 1) return;

      const newScene: EditableScene = {
        start_time: start,
        end_time: end,
        peak_intensity: 0,
        score: 0,
        isCustom: true,
      };

      const updated = [...scenes, newScene].sort((a, b) => a.start_time - b.start_time);
      onScenesChange?.(updated);
    },
    [canAddMore, scenes, onScenesChange]
  );

  const handleExport = useCallback(() => {
    if (!onExport) return;
    onExport(
      scenes.map((s) => ({
        start_time: s.start_time,
        end_time: s.end_time,
        peak_intensity: s.peak_intensity > 0 ? s.peak_intensity : undefined,
      }))
    );
  }, [scenes, onExport]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-baseline gap-2.5">
          <h3 className="text-base font-semibold tracking-tight">Replay Intensity & Scenes</h3>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {scenes.length}/{scenesLimit}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {addMode === "waiting_for_end" || pickingStart ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPickingStart(false);
                cancelAddScene();
              }}
            >
              Cancel
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (hoverTime !== null) {
                    startAddScene(hoverTime);
                  } else {
                    setPickingStart(true);
                  }
                }}
                disabled={!canAddMore}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Scene
              </Button>
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                or click & drag chart
              </span>
            </>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setPickingStart(false);
              resetToSuggestions();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        </div>
      </div>

      {pickingStart && addMode === "idle" && (
        <div className="rounded-md border border-hairline bg-surface-2 px-3 py-2 text-xs text-muted-foreground">
          Click anywhere on the heatmap chart to set the start timestamp.
        </div>
      )}

      {addMode === "waiting_for_end" && (
        <div className="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs font-mono tabular-nums text-success">
          Click the chart to set the end time (start: {formatTime(addStart ?? 0)})
        </div>
      )}

      <div className="w-full h-[220px] sm:h-[280px] rounded-[10px] border border-hairline bg-card p-3 sm:p-4">
        <HeatmapChart
          heatmap={heatmap}
          scenes={scenes.map((s) => ({
            start_time: s.start_time,
            end_time: s.end_time,
            duration: s.end_time - s.start_time,
            peak_intensity: s.peak_intensity,
            avg_intensity: 0,
            score: s.score,
            confidence: "high" as const,
            capped: false,
          }))}
          interactive={canAddMore || addMode === "waiting_for_end"}
          addStartMarker={addMode === "waiting_for_end" ? addStart : null}
          hoverTime={hoverTime}
          onChartClick={handleChartClick}
          onChartMouseMove={handleChartMouseMove}
          onDragCreate={handleDragCreate}
        />
      </div>

      {scenes.length > 0 && (
        <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-card overflow-hidden">
          {scenes.map((scene, i) => (
            <div
              key={`${scene.start_time}-${scene.end_time}-${i}`}
              onClick={() => onSceneSelect?.(i)}
            >
              <EditableSceneCard
                scene={scene}
                index={i}
                onUpdate={updateSceneTime}
                onRemove={removeScene}
              />
            </div>
          ))}
        </div>
      )}

      {showExport && scenes.length > 0 && (
        <div className="flex flex-col items-start justify-between gap-3 border-t border-hairline pt-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground">
            <span className="text-foreground font-medium">{scenes.length} clips</span>
            <span aria-hidden="true">·</span>
            <span>{totalDuration.toFixed(1)}s total</span>
          </div>
          <Button size="sm" onClick={handleExport} disabled={isExporting || scenes.length === 0}>
            {isExporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Exporting...
              </>
            ) : (
              <>
                <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                Export {scenes.length} Clips
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
