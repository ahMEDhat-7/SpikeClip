"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { History, RefreshCw, ShieldCheck } from "lucide-react";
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
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", events: await getOrganizationAudit(organizationId) });
    } catch (err) {
      setState({
        status: "error",
        message: err instanceof Error ? err.message : "Could not load activity",
      });
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">Activity</CardTitle>
          </div>
          <CardDescription>
            Append-only record of sensitive organization actions.
          </CardDescription>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh activity">
          <RefreshCw
            className={`h-3.5 w-3.5 ${state.status === "loading" ? "animate-spin" : ""}`}
          />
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

        {state.status === "ready" && state.events.length === 0 && (
          <p className="text-sm text-muted-foreground">No recorded activity yet.</p>
        )}

        {state.status === "ready" && state.events.length > 0 && (
          <ul className="space-y-2">
            {state.events.map((event) => (
              <li
                key={event.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-hairline p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm">
                    {humanizeAction(event.action)}
                    {event.metadata !== null && (
                      <span className="text-xs text-muted-foreground">
                        {" · "}
                        {summarizeMetadata(event.metadata)}
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {event.actorUserId === null
                      ? "system"
                      : `actor ${event.actorUserId.slice(0, 8)}…`}{" "}
                    · {new Date(event.createdAt).toLocaleString()}
                  </p>
                </div>
                <Badge variant="outline" className="shrink-0 text-[11px]">
                  <ShieldCheck className="h-3 w-3 mr-1" aria-hidden="true" />
                  {event.targetType}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** `organization.member_role_changed` → `Member role changed`. */
function humanizeAction(action: string): string {
  const tail = action.split(".").slice(1).join(" ").replace(/_/g, " ");
  const label = tail.length > 0 ? tail : action;
  return label.charAt(0).toUpperCase() + label.slice(1);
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
