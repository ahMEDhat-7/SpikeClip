"use client";

/**
 * S-C (C7) — export package dialog (FR-017).
 *
 * Lists the project's ZIP packages (status, clip counts, bytes), creates a
 * package from QA-validated renders, and opens the short-lived signed URL
 * issued by `POST /projects/:id/exports/:exportId/download`. Packaging runs in
 * the export-package worker — the card only ever enqueues and re-reads.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Package, Download, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import { useProjectApi } from "@/application/providers/api-provider";
import type { ExportPackageView } from "@/domain/ports/project-api.port";
import { formatDate } from "@/i18n/format";
import type { AppLocale } from "@/i18n/routing";
import { formatFileSize } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";

const POLL_INTERVAL_MS = 3000;
/** `EXPORT_PACKAGE_STATUSES` = queued | running | ready | failed. */
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["queued", "running"]);

export function ExportPackagesCard({
  projectId,
  hasCompletedClips,
}: {
  projectId: string;
  hasCompletedClips: boolean;
}) {
  const t = useTranslations("workspace.packages");
  const locale = useLocale() as AppLocale;
  const projectApi = useProjectApi();
  const [packages, setPackages] = useState<ExportPackageView[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const creatingRef = useRef(false);
  const downloadingRef = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    try {
      const list = await projectApi.listExports(projectId);
      setPackages(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [projectApi, projectId, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll while any package is still being assembled.
  const hasActive = packages.some((pkg) => ACTIVE_STATUSES.has(pkg.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = setTimeout(() => void refresh(), POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [hasActive, refresh]);

  const handleCreate = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      await projectApi.createExport(projectId);
      toastSuccess(t("toastQueued"));
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastCreateFailed"));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleDownload = async (exportId: string) => {
    if (downloadingRef.current.has(exportId)) return;
    downloadingRef.current.add(exportId);
    setDownloadingId(exportId);
    try {
      const signed = await projectApi.downloadExport(projectId, exportId);
      window.open(signed.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastDownloadFailed"));
    } finally {
      downloadingRef.current.delete(exportId);
      setDownloadingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2 text-base">
          <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {t("title")}
        </CardTitle>
        <Button
          type="button"
          size="sm"
          onClick={() => void handleCreate()}
          disabled={creating || !hasCompletedClips}
          title={hasCompletedClips ? undefined : t("hint")}
          aria-label={t("createAria")}
        >
          {creating ? (
            <Loader2 className="me-1 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="me-1 h-4 w-4" aria-hidden="true" />
          )}
          {t("create")}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasCompletedClips && (
          <p className="text-xs text-muted-foreground">{t("hint")}</p>
        )}
        {error !== null && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <div className="space-y-2 py-2" aria-busy="true">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        ) : packages.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-hairline border-y border-hairline">
            {packages.map((pkg) => {
              const shortId = pkg.id.slice(0, 8);
              return (
                <li
                  key={pkg.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center"
                  data-testid="export-package"
                  data-status={pkg.status}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm font-medium">
                      {t("packageLabel", { id: shortId })}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {t("included", { included: pkg.includedCount, total: pkg.clipCount })}
                      {pkg.bytes !== null ? ` · ${formatFileSize(pkg.bytes)}` : ""} ·{" "}
                      {formatDate(locale, new Date(pkg.createdAt), { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                    {pkg.errorMessage !== null && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs text-destructive">
                        {pkg.errorMessage}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3 self-start sm:self-auto">
                    <StatusPill status={pkg.status} />
                    {pkg.status === "ready" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDownload(pkg.id)}
                        disabled={downloadingId === pkg.id}
                        aria-label={t("downloadAria", { id: shortId })}
                      >
                        {downloadingId === pkg.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
