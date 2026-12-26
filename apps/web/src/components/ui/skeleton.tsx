import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Skeleton — a structural placeholder that mirrors the final layout (§5.10).
 * Shimmer is 1.2s and becomes static under prefers-reduced-motion.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      className={cn("skeleton-shimmer rounded-md", className)}
      {...props}
    />
  );
}

export { Skeleton };
