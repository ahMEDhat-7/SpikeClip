"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/application/hooks/use-auth";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { formatDate } from "@/i18n/format";
import { Loader2, UserCheck, UserX, ExternalLink } from "lucide-react";
import {
  resolveInvitation,
  acceptInvitation,
  rejectInvitation,
  type InvitationResolveView,
} from "@/lib/organizations";

type ActionState = "idle" | "working" | "done";

/**
 * Invitation landing page (FR-002). The token in the URL is the credential:
 * whoever opens the link while signed in can join, so the page always shows
 * what they are joining before any action is taken.
 */
export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("workspace.invite");
  const { roleName } = useWorkspaceLabels();
  const { user, isLoading: authLoading } = useAuth();

  const [invitation, setInvitation] = useState<InvitationResolveView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<ActionState>("idle");

  useEffect(() => {
    if (!authLoading && !user) {
      router.push(`/login?redirect=${encodeURIComponent(`/invite/${token}`)}`);
    }
  }, [authLoading, user, router, token]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInvitation(await resolveInvitation(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [token, t]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleAccept = useCallback(async () => {
    setAction("working");
    setError(null);
    try {
      const result = await acceptInvitation(token);
      setAction("done");
      window.setTimeout(() => router.push(`/organizations/${result.organization.id}`), 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("acceptFailed"));
      setAction("idle");
      void load();
    }
  }, [token, router, load, t]);

  const handleReject = useCallback(async () => {
    setAction("working");
    setError(null);
    try {
      await rejectInvitation(token);
      setAction("done");
      window.setTimeout(() => router.push("/organizations"), 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("rejectFailed"));
      setAction("idle");
      void load();
    }
  }, [token, router, load, t]);

  if (authLoading || (user && loading)) {
    return (
      <main className="container mx-auto p-4 sm:p-6" aria-busy="true" aria-live="polite">
        <div className="max-w-md mx-auto space-y-4 rounded-xl border border-hairline bg-card p-6">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      </main>
    );
  }

  if (!user) return null;

  const resolved = invitation;
  const isPending = resolved?.status === "pending";
  const terminalKey: Record<string, string> = {
    accepted: "alreadyAccepted",
    rejected: "rejected",
    revoked: "revoked",
    expired: "expired",
  };

  return (
    <main className="container mx-auto px-4 py-16 sm:px-6 sm:py-24">
      <div className="max-w-md mx-auto">
        <Card>
          <CardHeader className="border-b border-hairline pb-5 mb-5">
            <CardTitle className="text-lg">{t("title")}</CardTitle>
            <CardDescription>{t("signedInAs", { email: user.email })}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {error && (
              <div
                role="alert"
                className="p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg"
              >
                {error}
              </div>
            )}

            {resolved && (
              <>
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">{t("invitedTo")}</p>
                  <p className="text-xl font-semibold tracking-tight">{resolved.organizationName}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {t("role", { role: roleName(resolved.role) })}
                    {resolved.isMember ? t("alreadyMember") : ""}
                  </p>
                  <p className="text-xs text-muted-foreground pt-1 tabular-nums">
                    {t("invitedFor", {
                      email: resolved.email,
                      date: formatDate(locale, new Date(resolved.expiresAt), { dateStyle: "medium", timeStyle: "short" }),
                    })}
                  </p>
                </div>

                {isPending && !resolved.isMember && action !== "done" && (
                  <div className="flex flex-col sm:flex-row gap-3">
                    <Button className="flex-1" onClick={handleAccept} disabled={action === "working"}>
                      {action === "working" ? (
                        <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserCheck className="h-4 w-4 me-2" aria-hidden="true" />
                      )}
                      {t("accept")}
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={handleReject}
                      disabled={action === "working"}
                    >
                      <UserX className="h-4 w-4 me-2" aria-hidden="true" />
                      {t("reject")}
                    </Button>
                  </div>
                )}

                {isPending && resolved.isMember && (
                  <Button asChild variant="outline" className="w-full">
                    <Link href="/organizations">
                      <ExternalLink className="h-4 w-4 me-2" aria-hidden="true" />
                      {t("alreadyMemberGo")}
                    </Link>
                  </Button>
                )}

                {!isPending && (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      {terminalKey[resolved.status] ? t(terminalKey[resolved.status]) : t("inactive")}
                    </p>
                    <Button asChild variant="outline" className="w-full">
                      <Link href="/organizations">
                        <ExternalLink className="h-4 w-4 me-2" aria-hidden="true" />
                        {t("goToOrgs")}
                      </Link>
                    </Button>
                  </div>
                )}

                {action === "done" && (
                  <p className="text-sm text-success" role="status">
                    {t("takingThere")}
                  </p>
                )}
              </>
            )}

            {!resolved && !loading && !error && (
              <p className="text-sm text-muted-foreground">{t("notFound")}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
