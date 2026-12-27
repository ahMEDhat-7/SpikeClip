"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/i18n/format";
import type { AppLocale } from "@/i18n/routing";
import { History, RefreshCw } from "lucide-react";
import {
  getOrganizationAudit,
  type AuditEventView,
} from "@/lib/organizations";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; events: AuditEventView[] };

/**
 * Organization activity feed (B6, SECURITY-AUTH §12) — owner/admin only.
 *
 * The server already enforces `manageOrganization`; this component is only
 * mounted for those roles as UX. Rows are display-only: the trail is
 * append-only and no action can be performed from here. Invitation tokens
 * never appear in the data (the API excludes them by design).
 */
export function OrganizationAuditFeed({ organizationId }: { organizationId: string }) {
  const t = useTranslations("workspace.audit");
  const locale = useLocale() as AppLocale;
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", events: await getOrganizationAudit(organizationId) });
    } catch (err) {
      setState({
        status: "error",
        message: err instanceof Error ? err.message : t("loadFailed"),
      });
    }
  }, [organizationId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const actionLabel = (action: string): string => {
    const key = `actions.${action.replace(/\./g, "_")}`;
    if (t.has(key)) return t(key);
    const tail = action.split(".").slice(1).join(" ").replace(/_/g, " ");
    const label = tail.length > 0 ? tail : action;
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">{t("title")}</CardTitle>
          </div>
          <CardDescription>{t("description")}</CardDescription>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label={t("refreshAria")}>
          <RefreshCw
            className={`h-3.5 w-3.5 ${state.status === "loading" ? "animate-spin" : ""}`}
          />
        </Button>
      </CardHeader>
      <CardContent>
        {state.status === "loading" && <Skeleton className="h-24 w-full rounded-lg" />}

        {state.status === "error" && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {t("retry")}
            </Button>
          </div>
        )}

        {state.status === "ready" && state.events.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}

        {state.status === "ready" && state.events.length > 0 && (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {state.events.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm">
                    {actionLabel(event.action)}
                    {event.metadata !== null && (
                      <span className="text-xs text-muted-foreground">
                        {" · "}
                        {summarizeMetadata(event.metadata)}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {event.actorUserId === null
                      ? t("system")
                      : t("actor", { id: event.actorUserId.slice(0, 8) })}{" "}
                    · {formatDate(locale, new Date(event.createdAt), { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {event.targetType}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Compact, bounded metadata line — values are strings/numbers we wrote. */
function summarizeMetadata(metadata: Record<string, unknown>): string {
  const parts = Object.entries(metadata)
    .slice(0, 4)
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(" · ");
  const rest = Object.keys(metadata).length > 4 ? " …" : "";
  return (parts + rest).slice(0, 160);
}
