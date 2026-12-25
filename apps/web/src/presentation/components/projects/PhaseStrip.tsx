import { Check, Loader2, X } from "lucide-react";
import { PHASES, type PhaseId, type PhaseState } from "@/lib/pipeline-phases";
import { cn } from "@/lib/utils";

const STATE_WORD: Record<PhaseState, string> = {
  waiting: "waiting",
  active: "in progress",
  done: "done",
  failed: "failed",
  manual: "manual step",
};

/** Four-phase production indicator (C2). Icon + word, never colour alone. */
export function PhaseStrip({
  states,
  className,
}: {
  readonly states: Record<PhaseId, PhaseState>;
  readonly className?: string;
}) {
  return (
    <ol className={cn("grid grid-cols-4 gap-1.5", className)} aria-label="Production phases">
      {PHASES.map((phase) => {
        const state = states[phase.id];
        return (
          <li key={phase.id} className="min-w-0" data-phase={phase.id} data-state={state}>
            <div
              className={cn(
                "h-1.5 overflow-hidden rounded-full bg-muted",
                state === "done" && "bg-success",
                state === "failed" && "bg-danger",
              )}
            >
              {state === "active" && <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />}
            </div>
            <p
              className={cn(
                "mt-1.5 flex items-center gap-1 truncate text-[11px] font-medium",
                state === "waiting" || state === "manual" ? "text-muted-foreground" : "text-foreground",
              )}
              title={phase.hint}
            >
              {state === "done" && <Check className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />}
              {state === "active" && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary-text" aria-hidden="true" />}
              {state === "failed" && <X className="h-3 w-3 shrink-0 text-danger" aria-hidden="true" />}
              <span className="truncate">{phase.label}</span>
              <span className="sr-only">: {STATE_WORD[state]}</span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}
