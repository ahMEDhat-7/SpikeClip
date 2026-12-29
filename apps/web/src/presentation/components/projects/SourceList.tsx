"use client";

/**
 * Compact source rows for the project rail: thumbnail, title, length, status
 * pills and the rights state. Every icon button carries a name and a 40px+
 * target (B12, B29). "Quick scan" is the legacy heatmap-only analysis, named
 * honestly so it no longer competes with the automatic pipeline (C1).
 */
import { ExternalLink, Loader2, Play, ShieldAlert, ShieldCheck, Sparkles, Trash2, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import { formatNumber } from "@/i18n/format";
import type { AppLocale } from "@/i18n/routing";
import { formatClipTime } from "@/lib/status";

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
  onUploadMedia?: (sourceId: string, file: File) => void;
  onCancelUpload?: () => void;
  generatingSourceId?: string | null;
  confirmingRightsSourceId?: string | null;
  uploadingSourceId?: string | null;
  uploadProgress?: number;
  /** Kept for API compatibility; the list is always the compact layout now. */
  compact?: boolean;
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
  const t = useTranslations("workspace.sources");
  if (source.rightsConfirmed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-success/25 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
        {t("rights")}
      </span>
    );
  }
  if (!onConfirmRights) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
        {t("needsRights")}
      </span>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 border-warning/40 text-warning hover:bg-warning/10"
      disabled={confirmingRightsSourceId === source.id}
      onClick={() => onConfirmRights(source.id)}
    >
      {confirmingRightsSourceId === source.id ? (
        <Loader2 className="me-1 h-3 w-3 animate-spin" aria-hidden="true" />
      ) : (
        <ShieldAlert className="me-1 h-3 w-3" aria-hidden="true" />
      )}
      {t("confirmRights")}
    </Button>
  );
}

export function SourceList({
  sources,
  onRemove,
  onGenerateScenes,
  onConfirmRights,
  onUploadMedia,
  onCancelUpload,
  generatingSourceId,
  confirmingRightsSourceId,
  uploadingSourceId,
  uploadProgress = 0,
}: SourceListProps) {
  const t = useTranslations("workspace.sources");
  const locale = useLocale() as AppLocale;

  const formatViews = (count: number | null): string | null => {
    if (!count) return null;
    const compact =
      count >= 1_000_000
        ? `${formatNumber(locale, count / 1_000_000, { maximumFractionDigits: 1 })}M`
        : count >= 1_000
          ? `${formatNumber(locale, count / 1_000, { maximumFractionDigits: 1 })}K`
          : formatNumber(locale, count);
    return t("viewsCompact", { value: compact });
  };

  if (sources.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-hairline px-4 py-6 text-center">
        <p className="text-sm font-medium">{t("noSourcesTitle")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("noSourcesBody")}</p>
      </div>
    );
  }

  return (
    <ul className="space-y-2" aria-busy={Boolean(generatingSourceId || uploadingSourceId)}>
      {sources.map((source) => {
        const title = source.title ?? t("untitled");
        const analyzing = source.sourceStatus === "analyzing";
        const analyzed = source.sourceStatus === "completed";
        const meta = [formatClipTime(source.duration), formatViews(source.viewCount)].filter(Boolean).join(" · ");
        return (
          <li key={source.id} className="rounded-xl border border-hairline bg-background/40 p-2.5">
            <div className="flex gap-3">
              {source.thumbnailUrl ? (
                <img
                  src={source.thumbnailUrl}
                  alt=""
                  className="h-14 w-24 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <div className="flex h-14 w-24 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <Play className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-medium leading-snug" title={title}>
                  {title}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular">{meta}</p>
              </div>
              <div className="flex shrink-0 flex-col gap-0.5">
                <Button variant="ghost" size="icon" className="h-9 w-9" asChild>
                  <a href={source.youtubeUrl} target="_blank" rel="noopener noreferrer" aria-label={t("openOnYouTube", { title })}>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </Button>
                {onRemove && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-muted-foreground hover:text-danger"
                    onClick={() => onRemove(source.id)}
                    aria-label={t("removeAria", { title: source.title ?? "" }).trim()}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusPill
                status={source.mediaStatus === "not_downloaded" ? "pending" : source.mediaStatus}
                label={source.mediaStatus === "not_downloaded" ? t("notFetched") : undefined}
              />
              <RightsIndicator
                source={source}
                onConfirmRights={onConfirmRights}
                confirmingRightsSourceId={confirmingRightsSourceId}
              />
              {source.rightsConfirmed && source.mediaStatus !== "available" && onUploadMedia && (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-8"
                  disabled={uploadingSourceId === source.id}
                >
                  <label className="cursor-pointer">
                    {uploadingSourceId === source.id ? (
                      <Loader2 className="me-1 h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="me-1 h-3 w-3" aria-hidden="true" />
                    )}
                    {t("uploadOriginal")}
                    <input
                      type="file"
                      className="sr-only"
                      accept="video/mp4,video/quicktime,video/x-m4v,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv"
                      disabled={uploadingSourceId === source.id}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) onUploadMedia(source.id, file);
                        event.currentTarget.value = "";
                      }}
                    />
                  </label>
                </Button>
              )}
              {analyzing && <StatusPill status="analyzing" label={t("scanning")} />}
              {analyzed && <StatusPill status="completed" label={t("scanned")} />}
              {uploadingSourceId === source.id && (
                <div className="mt-2 w-full" role="status" aria-live="polite">
                  <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t("uploadingOriginal")}</span>
                    <span className="tabular-nums">{Math.round(uploadProgress)}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={t("uploadingOriginal")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(uploadProgress)}
                    className="h-1.5 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-150"
                      style={{ width: `${Math.max(0, Math.min(100, uploadProgress))}%` }}
                    />
                  </div>
                  {onCancelUpload && (
                    <Button type="button" variant="ghost" size="sm" className="mt-1 h-8" onClick={onCancelUpload}>
                      {t("cancelUpload")}
                    </Button>
                  )}
                </div>
              )}
              {onGenerateScenes && !analyzing && !analyzed && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ms-auto h-8"
                  disabled={generatingSourceId === source.id}
                  onClick={() => onGenerateScenes(source.id)}
                  title={t("quickScanTitle")}
                >
                  {generatingSourceId === source.id ? (
                    <Loader2 className="me-1 h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="me-1 h-3 w-3" aria-hidden="true" />
                  )}
                  {t("quickScan")}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Structural placeholder for the source rail while the project loads. */
export function SourceListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {[0, 1].map((i) => (
        <Skeleton key={i} className="h-24 w-full rounded-xl" />
      ))}
    </div>
  );
}
