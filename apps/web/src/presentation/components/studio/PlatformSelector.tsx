"use client";

import { Platform, PLATFORMS } from "@/domain/entities/platform";
import { Card, CardContent } from "@/components/ui/card";
import { Youtube, Instagram, Music2, Check } from "lucide-react";

const ICONS: Record<string, React.ElementType> = {
  Youtube,
  Instagram,
  Music2,
};

interface PlatformSelectorProps {
  selected: Platform | null;
  onSelect: (platform: Platform) => void;
}

export function PlatformSelector({ selected, onSelect }: PlatformSelectorProps) {
  return (
    <div className="space-y-3">
      <h2 className="text-base font-semibold tracking-tight">Choose Platform</h2>

      <div className="grid gap-3 sm:grid-cols-3">
        {PLATFORMS.map((p) => {
          const Icon = ICONS[p.icon] ?? Music2;
          const isSelected = selected?.id === p.id;

          return (
            <Card
              key={p.id}
              role="button"
              aria-pressed={isSelected}
              className={`cursor-pointer transition-[border-color,background-color] duration-150 ${
                isSelected
                  ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                  : "hover:border-hairline-strong hover:bg-surface/40"
              }`}
              onClick={() => onSelect(p)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(p);
                }
              }}
            >
              <CardContent className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-surface border border-hairline">
                    <Icon className="h-4 w-4 text-foreground/80" aria-hidden="true" />
                  </div>
                  {isSelected && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-medium">{p.name}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{p.description}</p>
                </div>

                <div className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                  <span className="font-mono text-foreground/80">{p.aspectRatio}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">max {p.maxDuration}s</span>
                </div>

                {isSelected && (
                  <p className="text-xs text-primary font-medium">
                    This will crop your video to {p.aspectRatio}
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
