"use client";

import { memo, useCallback, useEffect, useState } from "react";
import { Undo2, Redo2, Trash2, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionCard } from "./ActionCard";
import type { StudioAction } from "@spikeclip/shared";

interface ActionListPanelProps {
  actions: StudioAction[];
  onRemoveAction: (index: number) => void;
  onClearAll?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExport?: () => void;
  isExporting?: boolean;
  sceneLabel?: string;
}

export const ActionListPanel = memo(function ActionListPanel({
  actions,
  onRemoveAction,
  onClearAll,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExport,
  isExporting = false,
  sceneLabel,
}: ActionListPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (actions.length === 0 && confirmClear) {
      setConfirmClear(false);
    }
  }, [actions.length, confirmClear]);

  const handleConfirmClear = useCallback(() => {
    if (onClearAll) {
      onClearAll();
    } else {
      for (let i = actions.length - 1; i >= 0; i--) {
        onRemoveAction(i);
      }
    }
    setConfirmClear(false);
  }, [actions.length, onClearAll, onRemoveAction]);

  return (
    <div className="flex flex-col h-full bg-background">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-hairline">
        <div className="flex flex-col min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-medium tracking-tight">Actions</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {actions.length}
            </span>
          </div>
          {sceneLabel && (
            <span className="text-[11px] font-mono tabular-nums text-muted-foreground truncate">
              {sceneLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl/⌘+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl/⌘+Shift+Z)"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {actions.length > 0 && !confirmClear && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              onClick={() => setConfirmClear(true)}
              aria-label="Clear all actions"
              title="Clear all"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {confirmClear && actions.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-hairline bg-destructive/5 px-3 py-2 text-xs">
          <span className="text-destructive font-medium">Clear all?</span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={handleConfirmClear}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1.5">
        {actions.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center text-muted-foreground py-8">
            <p className="text-xs font-medium text-foreground/80">No actions applied yet</p>
            <p className="text-[11px] mt-1 max-w-[180px] leading-relaxed">
              Use the AI editor chat to describe edits and build your render stack.
            </p>
          </div>
        ) : (
          actions.map((action, i) => (
            <ActionCard key={`${action.action}-${i}`} action={action} index={i} onRemove={onRemoveAction} />
          ))
        )}
      </div>

      {onExport && (
        <div className="px-3 py-3 border-t border-hairline bg-surface-2/40">
          <Button
            onClick={onExport}
            disabled={isExporting || actions.length === 0}
            className="w-full"
            size="sm"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Exporting...
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Clip
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
});
