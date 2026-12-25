"use client";

import { Button } from "@/components/ui/button";
import { Trash2, GripVertical } from "lucide-react";
import { EditableScene } from "@/application/hooks/use-scene-editor";
import { formatTime, parseTimeInput } from "@/lib/format";

interface EditableSceneCardProps {
  scene: EditableScene;
  index: number;
  onUpdate: (index: number, field: "start_time" | "end_time", time: number) => void;
  onRemove: (index: number) => void;
}

export function EditableSceneCard({ scene, index, onUpdate, onRemove }: EditableSceneCardProps) {
  const duration = Math.max(0, scene.end_time - scene.start_time);

  return (
    <div className="flex flex-col gap-3 px-3.5 py-3 transition-colors hover:bg-surface-hover/50 sm:flex-row sm:items-center">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <GripVertical className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0" aria-hidden="true" />
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface font-mono text-[11px] font-medium tabular-nums text-foreground">
          {index + 1}
        </span>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums min-w-0">
          <span
            className={`font-sans text-xs font-medium ${
              scene.isCustom ? "text-success" : "text-warning"
            }`}
          >
            {scene.isCustom ? "Custom" : "Suggested"}
          </span>
          <span className="text-muted-foreground">{duration.toFixed(1)}s</span>
          {scene.peak_intensity > 0 && (
            <span className="text-foreground/80">
              {(scene.peak_intensity * 100).toFixed(0)}% peak
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 sm:justify-end shrink-0">
        <div className="flex items-center gap-1.5">
          <label
            htmlFor={`scene-start-${index}`}
            className="text-[11px] text-muted-foreground"
          >
            Start
          </label>
          <input
            id={`scene-start-${index}`}
            type="text"
            defaultValue={formatTime(scene.start_time)}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              const t = parseTimeInput(e.target.value);
              if (t !== null) onUpdate(index, "start_time", t);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="h-8 w-[4.5rem] rounded-md border border-input bg-card px-2 font-mono text-xs tabular-nums focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
          />
          <span className="text-xs text-muted-foreground" aria-hidden="true">
            →
          </span>
          <label
            htmlFor={`scene-end-${index}`}
            className="text-[11px] text-muted-foreground"
          >
            End
          </label>
          <input
            id={`scene-end-${index}`}
            type="text"
            defaultValue={formatTime(scene.end_time)}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              const t = parseTimeInput(e.target.value);
              if (t !== null) onUpdate(index, "end_time", t);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="h-8 w-[4.5rem] rounded-md border border-input bg-card px-2 font-mono text-xs tabular-nums focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
          />
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
          aria-label={`Remove scene ${index + 1}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(index);
          }}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
