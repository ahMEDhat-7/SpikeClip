"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, RefreshCw, BarChart3, Download, Pencil } from "lucide-react";

interface SceneItem {
  id: string;
  sourceId: string;
  startTime: number;
  endTime: number;
  duration: number;
  score: number | null;
  rank: number | null;
  status: string;
}

interface SceneResultsProps {
  scenes: SceneItem[];
  loading?: boolean;
  onRefresh?: () => void;
  onSelectScene?: (scene: SceneItem) => void;
  onOpenEditor?: (scene: SceneItem) => void;
  selectedSceneIds?: Set<string>;
  onToggleScene?: (sceneId: string) => void;
  onExport?: (sceneIds: string[]) => Promise<void>;
  exporting?: boolean;
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function getScoreColor(score: number | null): string {
  if (score === null) return "text-muted-foreground";
  if (score >= 0.8) return "text-success";
  if (score >= 0.6) return "text-warning";
  return "text-primary";
}

export function SceneResults({
  scenes,
  loading = false,
  onRefresh,
  onSelectScene,
  onOpenEditor,
  selectedSceneIds = new Set(),
  onToggleScene,
  onExport,
  exporting = false,
}: SceneResultsProps) {
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="text-base font-semibold tabular-nums">
          Scenes ({scenes.length})
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {onRefresh && (
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={loading} aria-label="Refresh scenes">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </Button>
          )}
          {onOpenEditor && selectedSceneIds.size === 1 && (
            <Button variant="outline" size="sm" onClick={() => {
              const scene = scenes.find((s) => selectedSceneIds.has(s.id));
              if (scene) onOpenEditor(scene);
            }}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>
          )}
          {onExport && selectedSceneIds.size > 0 && (
            <Button size="sm" onClick={() => onExport(Array.from(selectedSceneIds))} disabled={exporting}>
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Export {selectedSceneIds.size} Clip{selectedSceneIds.size !== 1 ? "s" : ""}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : scenes.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-hairline py-10 text-center">
            <BarChart3 className="h-7 w-7 text-muted-foreground/70" aria-hidden="true" />
            <p className="mt-2.5 text-sm text-muted-foreground">No scenes generated yet</p>
          </div>
        ) : (
          <div className="space-y-2">
            {selectedSceneIds.size > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {selectedSceneIds.size} selected for export
              </p>
            )}
            <div className="divide-y divide-hairline border-t border-b border-hairline">
              {scenes.map((scene) => {
                const isSelected = selectedSceneIds.has(scene.id);
                const activate = () => {
                  if (onToggleScene) {
                    onToggleScene(scene.id);
                  } else {
                    onSelectScene?.(scene);
                  }
                };
                return (
                  <div
                    key={scene.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={onToggleScene ? isSelected : undefined}
                    className={`flex items-center gap-3 px-2 py-2.5 transition-colors duration-150 cursor-pointer ${
                      isSelected
                        ? "bg-primary/5"
                        : "hover:bg-surface-hover"
                    }`}
                    onClick={activate}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        activate();
                      }
                    }}
                  >
                    {onToggleScene && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleScene(scene.id)}
                        aria-label={`Select scene ${scene.rank ?? ""}`.trim()}
                        className="h-4 w-4 shrink-0 rounded border-hairline-strong accent-primary cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                      />
                    )}
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface font-mono text-xs font-medium text-foreground tabular-nums">
                      {scene.rank ?? "-"}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium font-mono tabular-nums">
                        {formatTime(scene.startTime)} – {formatTime(scene.endTime)}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {scene.duration.toFixed(1)}s
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <p className={`text-sm font-mono font-medium tabular-nums ${getScoreColor(scene.score)}`}>
                        {scene.score !== null ? (scene.score * 100).toFixed(0) : "-"}%
                      </p>
                      {onOpenEditor && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          aria-label={`Edit scene ${scene.rank ?? ""}`.trim()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenEditor(scene);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
