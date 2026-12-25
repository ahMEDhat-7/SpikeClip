"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
            : "Could not load usage";
      setState({ status: "error", message });
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Usage</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh usage">
          <RefreshCw className={`h-3.5 w-3.5 ${state.status === "loading" ? "animate-spin" : ""}`} />
        </Button>
      </CardHeader>
      <CardContent>
        {state.status === "loading" && (
          <div className="h-24 bg-muted rounded-lg animate-pulse" aria-busy="true" />
        )}

        {state.status === "error" && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        )}

        {state.status === "ready" && <UsageBody report={state.report} />}
      </CardContent>
    </Card>
  );
}

function UsageBody({ report }: { report: ProjectUsageReport }) {
  const costDollars = report.estimatedCost.totalMicros / 1_000_000;
  const storageBytes = Number(report.storage.totalBytes);
  const renderMinutes = Math.round((report.renders.processingMs / 60_000) * 100) / 100;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px overflow-hidden rounded-[8px] border border-hairline bg-hairline">
        <Stat
          icon={<AudioLines className="h-3.5 w-3.5" aria-hidden="true" />}
          label="Transcription"
          value={`${report.transcription.count} run${report.transcription.count === 1 ? "" : "s"}`}
          sub={`${report.transcription.minutes} min analyzed`}
        />
        <Stat
          icon={<Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />}
          label="Renders"
          value={`${report.renders.count}`}
          sub={`${report.renders.succeeded} ok · ${report.renders.failed} failed`}
        />
        <Stat
          icon={<HardDrive className="h-3.5 w-3.5" aria-hidden="true" />}
          label="Storage"
          value={formatFileSize(storageBytes)}
          sub={`${report.storage.byKind.length} kind${report.storage.byKind.length === 1 ? "" : "s"}`}
        />
        <Stat
          icon={<Package className="h-3.5 w-3.5" aria-hidden="true" />}
          label="Exports"
          value={`${report.exports.completed}/${report.exports.count}`}
          sub={formatFileSize(report.exports.bytes)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <Coins className="h-3.5 w-3.5" aria-hidden="true" />
        <span>
          Estimated cost:{" "}
          <span className="font-mono font-medium text-foreground">
            ${costDollars.toFixed(costDollars < 0.01 && costDollars > 0 ? 4 : 2)}
          </span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono">estimate table {report.estimatedCost.version}</span>
      </div>

      {report.transcription.byProvider.length > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          ASR:{" "}
          {report.transcription.byProvider
            .map((p) => `${p.provider}/${p.model} (${p.count}×, ${p.minutes} min)`)
            .join(" · ")}
        </p>
      )}
      {report.renders.processingMs > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          Render processing time: {renderMinutes} min · output{" "}
          {report.renders.outputMinutes} min
        </p>
      )}
      {report.storage.byKind.length > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {report.storage.byKind
            .map((k) => `${k.kind}: ${formatFileSize(Number(k.bytes))} (${k.count})`)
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
    <div className="bg-surface/40 p-3.5 space-y-1">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </div>
      <p className="text-lg font-semibold font-mono leading-none tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{sub}</p>
    </div>
  );
}
