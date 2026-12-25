"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Play, Plus, Clock, Eye, ThumbsUp } from "lucide-react";

interface VideoCardProps {
  video: {
    id: string;
    title: string;
    thumbnailUrl: string;
    duration: string;
    publishedAt: string;
    viewCount: string;
    likeCount: string;
    privacyStatus?: string;
  };
  onAdd?: (videoId: string) => void;
  onRemove?: (videoId: string) => void;
  isAdded?: boolean;
  showAddButton?: boolean;
}

function formatDuration(duration: string): string {
  const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return duration;
  const hours = match[1] ? parseInt(match[1]) : 0;
  const minutes = match[2] ? parseInt(match[2]) : 0;
  const seconds = match[3] ? parseInt(match[3]) : 0;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatCount(count: string): string {
  const num = parseInt(count) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toString();
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function VideoCard({
  video,
  onAdd,
  onRemove,
  isAdded = false,
  showAddButton = true,
}: VideoCardProps) {
  const [imageError, setImageError] = useState(false);

  return (
    <div className="group relative overflow-hidden rounded-[10px] border border-hairline bg-card transition-colors duration-150 hover:border-hairline-strong">
      <div className="relative aspect-video overflow-hidden bg-surface">
        {video.thumbnailUrl && !imageError ? (
          <img
            src={video.thumbnailUrl}
            alt={video.title}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-surface">
            <Play className="h-7 w-7 text-muted-foreground/60" aria-hidden="true" />
          </div>
        )}
        <div className="absolute bottom-2 right-2 rounded-[4px] bg-black/80 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-white">
          {formatDuration(video.duration)}
        </div>
        {video.privacyStatus && video.privacyStatus !== "public" && (
          <span
            className={`absolute top-2 left-2 rounded-[4px] bg-black/80 px-1.5 py-0.5 text-[11px] font-medium capitalize ${
              video.privacyStatus === "private" ? "text-rose-300" : "text-white/90"
            }`}
          >
            {video.privacyStatus}
          </span>
        )}
      </div>

      <div className="p-3 space-y-2.5">
        <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
          {video.title}
        </h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground font-mono tabular-nums">
          <span className="flex items-center gap-1">
            <Eye className="h-3 w-3" aria-hidden="true" />
            {formatCount(video.viewCount)}
          </span>
          <span className="flex items-center gap-1">
            <ThumbsUp className="h-3 w-3" aria-hidden="true" />
            {formatCount(video.likeCount)}
          </span>
          <span className="flex items-center gap-1">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {formatDate(video.publishedAt)}
          </span>
        </div>

        {showAddButton && (
          <div className="pt-0.5">
            {isAdded ? (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => onRemove?.(video.id)}
              >
                Remove
              </Button>
            ) : (
              <Button
                size="sm"
                className="w-full"
                onClick={() => onAdd?.(video.id)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Source
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
