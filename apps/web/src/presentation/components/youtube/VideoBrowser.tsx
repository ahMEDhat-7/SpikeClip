"use client";

import { useState, useEffect, useCallback } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { VideoCard } from "./VideoCard";
import { useYoutubeApi } from "@/application/providers/api-provider";
import { Search, ChevronLeft, ChevronRight, Youtube } from "lucide-react";
import type { YoutubeVideo } from "@/domain/ports/youtube-api.port";

interface VideoBrowserProps {
  onAddVideo?: (videoId: string) => void;
  onRemoveVideo?: (videoId: string) => void;
  addedVideoIds?: Set<string>;
  showAddButton?: boolean;
}

export function VideoBrowser({ onAddVideo, onRemoveVideo, addedVideoIds = new Set(), showAddButton = true }: VideoBrowserProps) {
  const t = useTranslations("workspace.videoBrowser");
  const youtubeApi = useYoutubeApi();
  const [videos, setVideos] = useState<YoutubeVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>();
  const [prevPageTokens, setPrevPageTokens] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const loadVideos = useCallback(async (pageToken?: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await youtubeApi.listVideos({ maxResults: 12, pageToken });
      setVideos(result.items);
      setNextPageToken(result.nextPageToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [youtubeApi, t]);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  const handleNextPage = () => {
    if (nextPageToken) {
      setPrevPageTokens((prev) => [...prev, nextPageToken ?? ""]);
      void loadVideos(nextPageToken);
    }
  };

  const handlePrevPage = () => {
    if (prevPageTokens.length > 0) {
      const tokens = [...prevPageTokens];
      const prevToken = tokens.pop();
      setPrevPageTokens(tokens);
      void loadVideos(prevToken || undefined);
    }
  };

  const filteredVideos = videos.filter((video) =>
    searchQuery ? video.title.toLowerCase().includes(searchQuery.toLowerCase()) : true
  );

  if (loading && videos.length === 0) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-10 w-full rounded-lg" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
        <span className="sr-only">{t("loading")}</span>
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={Youtube}
        title={error}
        action={
          <Button variant="outline" size="sm" onClick={() => void loadVideos()}>
            {t("tryAgain")}
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            placeholder={t("filterPlaceholder")}
            aria-label={t("filterAria")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="ps-8"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label={t("prevPage")}
            disabled={prevPageTokens.length === 0}
            onClick={handlePrevPage}
          >
            <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label={t("nextPage")}
            disabled={!nextPageToken}
            onClick={handleNextPage}
          >
            <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {filteredVideos.length === 0 ? (
        <EmptyState icon={Youtube} title={t("noVideos")} className="py-8" />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredVideos.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              isAdded={addedVideoIds.has(video.id)}
              onAdd={onAddVideo}
              onRemove={onRemoveVideo}
              showAddButton={showAddButton}
            />
          ))}
        </div>
      )}
    </div>
  );
}
