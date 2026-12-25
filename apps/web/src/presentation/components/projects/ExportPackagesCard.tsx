"use client";

/**
 * S-C (C7) — export package dialog (FR-017).
 *
 * Lists the project's ZIP packages (status, clip counts, bytes), creates a
 * package from QA-validated renders, and opens the short-lived signed URL
 * issued by `POST /projects/:id/exports/:exportId/download`. Packaging runs in
 * the export-package worker — the card only ever enqueues and re-reads.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Package, Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useProjectApi } from "@/application/providers/api-provider";
import type { ExportPackageView } from "@/domain/ports/project-api.port";
import { formatFileSize } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";

const POLL_INTERVAL_MS = 3000;
/** `EXPORT_PACKAGE_STATUSES` = queued | running | ready | failed. */
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["queued", "running"]);

function statusClass(status: string): string {
  if (status === "ready") return "text-success";
  if (status === "failed") return "text-destructive";
  if (ACTIVE_STATUSES.has(status)) return "text-primary";
  return "text-muted-foreground";
}

export function ExportPackagesCard({
  projectId,
  hasCompletedClips,
}: {
  projectId: string;
  hasCompletedClips: boolean;
}) {
  const projectApi = useProjectApi();
  const [packages, setPackages] = useState<ExportPackageView[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await projectApi.listExports(projectId);
      setPackages(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load export packages");
    } finally {
      setLoading(false);
    }
  }, [projectApi, projectId]);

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
    setCreating(true);
    try {
      await projectApi.createExport(projectId);
      toastSuccess("Export package queued");
      await refresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to create export package");
    } finally {
      setCreating(false);
    }
  };

  const handleDownload = async (exportId: string) => {
    setDownloadingId(exportId);
    try {
      const signed = await projectApi.downloadExport(projectId, exportId);
      window.open(signed.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to issue download link");
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2 text-base">
          <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Export packages
        </CardTitle>
        <Button
          type="button"
          size="sm"
          onClick={() => void handleCreate()}
          disabled={creating || !hasCompletedClips}
          title={
            hasCompletedClips
              ? undefined
              : "Export packages include QA-validated renders — render at least one clip first."
          }
          aria-label="Create export package"
        >
          {creating ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          )}
          Create package
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasCompletedClips && (
          <p className="text-xs text-muted-foreground">
            Export packages include QA-validated renders — render at least one clip first.
          </p>
        )}
        {error !== null && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading packages…
          </div>
        ) : packages.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">No packages yet.</p>
        ) : (
          <ul className="divide-y divide-hairline border-t border-b border-hairline">
            {packages.map((pkg) => (
              <li
                key={pkg.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center"
                data-testid="export-package"
                data-status={pkg.status}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium font-mono">
                    Package {pkg.id.slice(0, 8)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {pkg.includedCount}/{pkg.clipCount} clips included
                    {pkg.bytes !== null ? ` · ${formatFileSize(pkg.bytes)}` : ""} ·{" "}
                    {new Date(pkg.createdAt).toLocaleString()}
                  </p>
                  {pkg.errorMessage !== null && (
                    <p className="mt-1 break-words whitespace-pre-wrap text-xs text-destructive">
                      {pkg.errorMessage}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
                  <span className={`text-xs font-medium capitalize ${statusClass(pkg.status)}`}>
                    {pkg.status}
                  </span>
                  {pkg.status === "ready" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleDownload(pkg.id)}
                      disabled={downloadingId === pkg.id}
                      aria-label={`Download package ${pkg.id.slice(0, 8)}`}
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
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
