"use client";

import { memo } from "react";
import { X } from "lucide-react";
import type { StudioAction } from "@spikeclip/shared";
import { describeAction } from "@spikeclip/shared";

const ACTION_ICONS: Record<string, string> = {
  add_captions: "Aa",
  mix_audio: "♪",
  apply_effect: "✦",
  set_speed: "⚡",
  add_overlay: "◻",
  set_transition: "→",
  add_background: "■",
  trim: "✂",
  hook_overlay: "⚡",
};

const ACTION_LABELS: Record<string, string> = {
  add_captions: "Caption",
  mix_audio: "Audio Mix",
  apply_effect: "Effect",
  set_speed: "Speed",
  add_overlay: "Overlay",
  set_transition: "Transition",
  add_background: "Background",
  trim: "Trim",
  hook_overlay: "Hook",
};

interface ActionCardProps {
  action: StudioAction;
  index: number;
  onRemove: (index: number) => void;
}

export const ActionCard = memo(function ActionCard({ action, index, onRemove }: ActionCardProps) {
  return (
    <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-surface border border-hairline text-xs group hover:border-hairline-strong transition-colors">
      <span className="font-mono text-sm w-5 text-center text-muted-foreground shrink-0" aria-hidden="true">
        {ACTION_ICONS[action.action]}
      </span>
      <div className="flex-1 min-w-0">
        <span className="font-medium text-foreground">{ACTION_LABELS[action.action]}</span>
        <span className="block text-muted-foreground text-[11px] truncate">
          {describeAction(action)}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onRemove(index)}
        className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 p-1 hover:bg-surface-hover rounded-sm text-muted-foreground hover:text-destructive transition-opacity cursor-pointer"
        aria-label="Remove action"
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </div>
  );
});
