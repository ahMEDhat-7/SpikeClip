import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center whitespace-nowrap rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground",
        secondary:
          "border-hairline bg-surface text-foreground",
        destructive:
          "border-transparent bg-destructive/10 text-destructive",
        outline: "border-hairline text-muted-foreground",
        "stage-understand":
          "border-transparent bg-stage-understand text-foreground",
        "stage-discover":
          "border-transparent bg-stage-discover text-foreground",
        "stage-compose":
          "border-transparent bg-stage-compose text-foreground",
        "stage-deliver":
          "border-transparent bg-stage-deliver text-foreground",
                hairline:
          "border-hairline bg-transparent text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
