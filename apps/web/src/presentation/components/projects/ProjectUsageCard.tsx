"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatFileSize } from "@/lib/format";
import {
  getProjectUsage,
  UsageApiError,
  type ProjectUsageReport,
} from "@/lib/usage";
import { RefreshCw, Coins, AudioLines, Clapperboard, HardDrive, Package } from "lucide-react";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; report: ProjectUsageReport };

/**
 * FR-019 per-project usage and cost visibility.
 *
 * Every figure on this card is read-only telemetry computed server-side from
 * persisted rows — it never gates an action (quotas only exist once a billing
 * policy does). The cost is an *estimate* from a versioned table, labelled as
 * such; `totalBytes` arrives as a BigInt-safe string and is only converted
 * for display (realistic storage sizes are far below 2^53).
 */
export function ProjectUsageCard({ projectId }: { projectId: string }) {
  const t = useTranslations("workspace.usage");
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const report = await getProjectUsage(projectId);
      setState({ status: "ready", report });
    } catch (err) {
      const message =
        err instanceof UsageApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : t("loadFailed");
      setState({ status: "error", message });
    }
  }, [projectId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label={t("refreshAria")}>
          <RefreshCw className={`h-3.5 w-3.5 ${state.status === "loading" ? "animate-spin" : ""}`} />
        </Button>
      </CardHeader>
      <CardContent>
        {state.status === "loading" && (
          <Skeleton className="h-24 w-full rounded-lg" />
        )}

        {state.status === "error" && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {t("retry")}
            </Button>
          </div>
        )}

        {state.status === "ready" && <UsageBody report={state.report} />}
      </CardContent>
    </Card>
  );
}

function UsageBody({ report }: { report: ProjectUsageReport }) {
  const t = useTranslations("workspace.usage");
  const costDollars = report.estimatedCost.totalMicros / 1_000_000;
  const storageBytes = Number(report.storage.totalBytes);
  const renderMinutes = Math.round((report.renders.processingMs / 60_000) * 100) / 100;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline sm:grid-cols-4">
        <Stat
          icon={<AudioLines className="h-3.5 w-3.5" aria-hidden="true" />}
          label={t("transcription")}
          value={t("runsCount", { count: report.transcription.count })}
          sub={t("minutesAnalyzed", { minutes: report.transcription.minutes })}
        />
        <Stat
          icon={<Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />}
          label={t("renders")}
          value={`${report.renders.count}`}
          sub={t("rendersBreakdown", { succeeded: report.renders.succeeded, failed: report.renders.failed })}
        />
        <Stat
          icon={<HardDrive className="h-3.5 w-3.5" aria-hidden="true" />}
          label={t("storage")}
          value={formatFileSize(storageBytes)}
          sub={t("kindsCount", { count: report.storage.byKind.length })}
        />
        <Stat
          icon={<Package className="h-3.5 w-3.5" aria-hidden="true" />}
          label={t("exports")}
          value={`${report.exports.completed}/${report.exports.count}`}
          sub={formatFileSize(report.exports.bytes)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <Coins className="h-3.5 w-3.5" aria-hidden="true" />
        <span>
          {t("estimatedCost")}{" "}
          <span className="font-mono font-medium text-foreground">
            ${costDollars.toFixed(costDollars < 0.01 && costDollars > 0 ? 4 : 2)}
          </span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono">{t("estimateTable", { version: report.estimatedCost.version })}</span>
      </div>

      {report.transcription.byProvider.length > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {t("asr")}{" "}
          {report.transcription.byProvider
            .map((p) => t("providerUsage", { provider: p.provider, model: p.model, count: p.count, minutes: p.minutes }))
            .join(" · ")}
        </p>
      )}
      {report.renders.processingMs > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {t("renderTime", { renderMinutes, outputMinutes: report.renders.outputMinutes })}
        </p>
      )}
      {report.storage.byKind.length > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {report.storage.byKind
            .map((k) => t("storageKind", { kind: k.kind, size: formatFileSize(Number(k.bytes)), count: k.count }))
            .join(" · ")}
        </p>
      )}
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="space-y-1 bg-surface/40 p-3.5">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </div>
      <p className="font-mono text-lg font-semibold leading-none tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{sub}</p>
    </div>
  );
}
