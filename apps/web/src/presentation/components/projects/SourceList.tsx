"use client";

import { Button } from "@/components/ui/button";
import { Trash2, ExternalLink, Play, Sparkles, Loader2, ShieldCheck } from "lucide-react";

interface SourceItem {
  id: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  sourceStatus: string;
  mediaStatus: string;
  viewCount: number | null;
  rightsConfirmed?: boolean;
}

interface SourceListProps {
  sources: SourceItem[];
  onRemove?: (sourceId: string) => void;
  onGenerateScenes?: (sourceId: string) => void;
  onConfirmRights?: (sourceId: string) => void;
  generatingSourceId?: string | null;
  confirmingRightsSourceId?: string | null;
  compact?: boolean;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function formatCount(count: number | null): string {
  if (!count) return "0";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return count.toString();
}

function getStatusLabel(status: string) {
  switch (status) {
    case "available":
      return <span className="text-xs font-medium text-success">Ready</span>;
    case "downloading":
      return <span className="text-xs font-medium text-foreground">Downloading</span>;
    case "error":
      return <span className="text-xs font-medium text-destructive">Error</span>;
    case "not_downloaded":
      return <span className="text-xs text-muted-foreground">Not downloaded</span>;
    default:
      return <span className="text-xs text-muted-foreground">{status}</span>;
  }
}

function RightsIndicator({
  source,
  onConfirmRights,
  confirmingRightsSourceId,
}: {
  source: SourceItem;
  onConfirmRights?: (sourceId: string) => void;
  confirmingRightsSourceId?: string | null;
}) {
  if (source.rightsConfirmed) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground/80">
        <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        Rights
      </span>
    );
  }
  if (!onConfirmRights) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={confirmingRightsSourceId === source.id}
      onClick={() => onConfirmRights(source.id)}
    >
      {confirmingRightsSourceId === source.id ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      Confirm rights
    </Button>
  );
}

export function SourceList({
  sources,
  onRemove,
  onGenerateScenes,
  onConfirmRights,
  generatingSourceId,
  confirmingRightsSourceId,
  compact = false,
}: SourceListProps) {
  if (sources.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-hairline py-8">
        <p className="text-sm text-muted-foreground">No sources added yet</p>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="divide-y divide-hairline border-t border-b border-hairline">
        {sources.map((source) => (
          <div
            key={source.id}
            className="flex flex-wrap items-center gap-3 py-2.5"
          >
            {source.thumbnailUrl ? (
              <img
                src={source.thumbnailUrl}
                alt={source.title ?? "Video"}
                referrerPolicy="no-referrer"
                className="h-11 w-16 rounded-md object-cover border border-hairline shrink-0"
              />
            ) : (
              <div className="flex h-11 w-16 items-center justify-center rounded-md bg-surface border border-hairline shrink-0">
                <Play className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="truncate text-sm font-medium">{source.title ?? "Untitled"}</p>
              <p className="text-xs text-muted-foreground font-mono tabular-nums">
                {formatDuration(source.duration)}
              </p>
            </div>
            {getStatusLabel(source.mediaStatus)}
            <RightsIndicator
              source={source}
              onConfirmRights={onConfirmRights}
              confirmingRightsSourceId={confirmingRightsSourceId}
            />
            {onGenerateScenes && source.sourceStatus !== "analyzing" && source.sourceStatus !== "completed" && (
              <Button
                variant="outline"
                size="sm"
                disabled={generatingSourceId === source.id}
                onClick={() => onGenerateScenes(source.id)}
              >
                {generatingSourceId === source.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Analyze
              </Button>
            )}
            {source.sourceStatus === "analyzing" && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Analyzing
              </span>
            )}
            {source.sourceStatus === "completed" && (
              <span className="text-xs font-medium text-success">Analyzed</span>
            )}
            {onRemove && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                onClick={() => onRemove(source.id)}
                aria-label={`Remove source ${source.title ?? ""}`.trim()}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="divide-y divide-hairline border-t border-b border-hairline">
      {sources.map((source) => (
        <div key={source.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start">
          {source.thumbnailUrl ? (
            <img
              src={source.thumbnailUrl}
              alt={source.title ?? "Video"}
              referrerPolicy="no-referrer"
              className="h-36 w-full rounded-md object-cover border border-hairline sm:h-20 sm:w-36 sm:shrink-0"
            />
          ) : (
            <div className="flex h-36 w-full items-center justify-center rounded-md bg-surface border border-hairline sm:h-20 sm:w-36 sm:shrink-0">
              <Play className="h-6 w-6 text-muted-foreground/70" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <h3 className="line-clamp-2 text-sm font-medium leading-snug">
                {source.title ?? "Untitled"}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span className="font-mono">{formatDuration(source.duration)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatCount(source.viewCount)} views</span>
                <span aria-hidden="true">·</span>
                {getStatusLabel(source.mediaStatus)}
                {source.sourceStatus === "completed" && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-success font-medium">Analyzed</span>
                  </>
                )}
                {source.sourceStatus === "analyzing" && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-primary font-medium">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      Analyzing
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <RightsIndicator
                source={source}
                onConfirmRights={onConfirmRights}
                confirmingRightsSourceId={confirmingRightsSourceId}
              />
              {onGenerateScenes && source.sourceStatus !== "analyzing" && source.sourceStatus !== "completed" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={generatingSourceId === source.id}
                  onClick={() => onGenerateScenes(source.id)}
                >
                  {generatingSourceId === source.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Analyze
                </Button>
              )}
            </div>
          </div>
          <div className="flex gap-1 sm:flex-col shrink-0">
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" asChild>
              <a href={source.youtubeUrl} target="_blank" rel="noopener noreferrer" aria-label="Open source on YouTube">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
            {onRemove && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                onClick={() => onRemove(source.id)}
                aria-label={`Remove source ${source.title ?? ""}`.trim()}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
