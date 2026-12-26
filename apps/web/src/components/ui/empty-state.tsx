import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  /** Icon shown in the 48px tile (primary/10 background). */
  icon?: LucideIcon;
  title: string;
  /** Guidance copy, written as the next step (max 44ch). */
  description?: React.ReactNode;
  /** Primary action (usually a Button). */
  action?: React.ReactNode;
  /** Optional secondary link or button. */
  secondaryAction?: React.ReactNode;
  className?: string;
}

/**
 * EmptyState (§5.10) — icon tile 48, title 18/600, body 15 muted, one primary
 * action and an optional secondary link.
 */
function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "mx-auto flex max-w-md flex-col items-center px-4 py-12 text-center",
        className
      )}
    >
      {Icon ? (
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
      ) : null}
      <h2 className="text-h2 text-foreground">{title}</h2>
      {description ? (
        <p className="mt-2 max-w-[44ch] text-body text-muted-foreground">{description}</p>
      ) : null}
      {action || secondaryAction ? (
        <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}

export { EmptyState };
