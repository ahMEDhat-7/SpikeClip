"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/application/hooks/use-auth";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { toastSuccess } from "@/lib/toast";
import {
  Loader2,
  Users,
  UserPlus,
  ArrowLeft,
  Trash2,
  Copy,
  Check,
  Mail,
} from "lucide-react";
import { useLocale } from "next-intl";
import { formatDate } from "@/i18n/format";
import type { AppLocale } from "@/i18n/routing";
import {
  hasCapability,
  isOrganizationRole,
  isAtLeastRole,
  canAssignRole,
  INVITABLE_ROLES,
  ORGANIZATION_ROLES,
  type OrganizationRole,
  type InvitableRole,
} from "@spikeclip/shared";
import { OrganizationAuditFeed } from "@/presentation/components/organizations/OrganizationAuditFeed";
import {
  getOrganization,
  renameOrganization,
  deleteOrganization,
  changeMemberRole,
  removeMember,
  inviteMember,
  revokeInvitation,
  type OrganizationDetail,
  type OrganizationInvitationView,
} from "@/lib/organizations";

/** Admins may only remove editors and viewers — mirrors the service rule. */
function canRemove(actor: OrganizationRole, target: OrganizationRole, isSelf: boolean): boolean {
  if (isSelf) return true;
  if (!hasCapability(actor, "removeMembers")) return false;
  if (actor === "admin") return target === "editor" || target === "viewer";
  return isAtLeastRole(actor, target);
}

function OrganizationSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-6" aria-busy="true" aria-live="polite">
      <div className="space-y-2 border-b border-hairline pb-6">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-36 w-full rounded-xl" />
      <Skeleton className="h-44 w-full rounded-xl" />
    </div>
  );
}

export default function OrganizationDetailPage() {
  const params = useParamsCompat();
  const organizationId = params.id;
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("workspace.org");
  const { roleName } = useWorkspaceLabels();
  const { user, isLoading: authLoading } = useAuth();

  const [detail, setDetail] = useState<OrganizationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<InvitableRole>("editor");
  const [inviting, setInviting] = useState(false);
  const [freshInviteUrl, setFreshInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const myRole: OrganizationRole | null =
    detail && isOrganizationRole(detail.myRole) ? detail.myRole : null;

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await getOrganization(organizationId);
      setDetail(data);
      setRenameValue(data.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [organizationId, t]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) void load();
  }, [authLoading, user, load, router]);

  const showInvitations = useMemo(
    () => myRole !== null && hasCapability(myRole, "inviteMembers"),
    [myRole],
  );

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 4000);
  }, []);

  const run = useCallback(
    async (action: () => Promise<void>, fallback: string) => {
      setError(null);
      try {
        await action();
      } catch (err) {
        setError(err instanceof Error ? err.message : fallback);
      }
    },
    [],
  );

  const handleRename = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setSavingRename(true);
      void run(async () => {
        await renameOrganization(organizationId, renameValue.trim());
        await load();
        flash(t("renameNotice"));
      }, t("renameFailed")).finally(() => setSavingRename(false));
    },
    [organizationId, renameValue, run, load, flash, t],
  );

  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => void;
  } | null>(null);

  const handleDelete = useCallback(() => {
    setPendingConfirm({
      title: t("deleteTitle"),
      description: t("deleteDescription"),
      confirmLabel: t("deleteConfirm"),
      action: () =>
        void run(async () => {
          const result = await deleteOrganization(organizationId);
          toastSuccess(t("deletedToast", { count: result.transferredProjects }));
          router.push("/organizations");
        }, t("deleteFailed")),
    });
  }, [organizationId, router, run, t]);

  const handleRoleChange = useCallback(
    (userId: string, nextRole: OrganizationRole) => {
      void run(async () => {
        await changeMemberRole(organizationId, userId, nextRole);
        await load();
        flash(t("roleUpdated"));
      }, t("roleChangeFailed"));
    },
    [organizationId, run, load, flash, t],
  );

  const handleRemoveMember = useCallback(
    (userId: string, isSelf: boolean) => {
      setPendingConfirm({
        title: isSelf ? t("leaveTitle") : t("removeTitle"),
        description: isSelf ? t("leaveDescription") : t("removeDescription"),
        confirmLabel: isSelf ? t("leaveConfirm") : t("removeConfirm"),
        action: () =>
          void run(async () => {
            await removeMember(organizationId, userId);
            if (isSelf) {
              router.push("/organizations");
            } else {
              await load();
              flash(t("memberRemoved"));
            }
          }, t("removeFailed")),
      });
    },
    [organizationId, run, load, flash, router, t],
  );

  const handleInvite = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setInviting(true);
      setError(null);
      void run(async () => {
        const result = await inviteMember(organizationId, inviteEmail.trim(), inviteRole);
        setFreshInviteUrl(result.inviteUrl);
        setInviteEmail("");
        setCopied(false);
        await load();
        flash(t("inviteCreated"));
      }, t("inviteFailed")).finally(() => setInviting(false));
    },
    [organizationId, inviteEmail, inviteRole, run, load, flash, t],
  );

  const handleRevoke = useCallback(
    (invitationId: string) => {
      void run(async () => {
        await revokeInvitation(organizationId, invitationId);
        await load();
        flash(t("invitationRevoked"));
      }, t("revokeFailed"));
    },
    [organizationId, run, load, flash, t],
  );

  const handleCopy = useCallback(async () => {
    if (!freshInviteUrl) return;
    try {
      await navigator.clipboard.writeText(freshInviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t("copyFailed"));
    }
  }, [freshInviteUrl, t]);

  if (authLoading || (user && loading)) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
        <OrganizationSkeleton />
      </div>
    );
  }

  if (!user) return null;

  if (error && !detail) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
        <div className="mx-auto max-w-3xl space-y-4">
          <div
            role="alert"
            className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
          >
            {error}
          </div>
          <Button variant="outline" asChild>
            <Link href="/organizations">
              <ArrowLeft className="me-2 h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t("back")}
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!detail || myRole === null) return null;

  const canManage = hasCapability(myRole, "manageOrganization");
  const canInvite = hasCapability(myRole, "inviteMembers");
  const canChangeRoles = hasCapability(myRole, "changeRoles");
  const canDelete = hasCapability(myRole, "deleteOrganization");

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-3xl space-y-8">
        <div className="flex flex-col justify-between gap-4 border-b border-hairline pb-6 sm:flex-row sm:items-end">
          <div className="min-w-0 space-y-1.5">
            <Link
              href="/organizations"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
              {t("back")}
            </Link>
            <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">
              {detail.name}
            </h1>
            <p className="text-xs tabular-nums text-muted-foreground">
              {t("membersCount", { count: detail.members.length })} · {roleName(myRole)}
            </p>
          </div>
          {canDelete && (
            <Button variant="destructive" size="sm" onClick={handleDelete} className="self-start sm:self-auto">
              <Trash2 className="me-1.5 h-4 w-4" aria-hidden="true" />
              {t("deleteButton")}
            </Button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="rounded-lg border border-success/20 bg-success/10 p-3 text-sm text-success"
          >
            {notice}
          </div>
        )}

        {canManage && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("settingsTitle")}</CardTitle>
              <CardDescription>{t("settingsDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRename} className="flex flex-col gap-3 sm:flex-row">
                <label htmlFor="rename-org" className="sr-only">
                  {t("nameLabel")}
                </label>
                <Input
                  id="rename-org"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  required
                  minLength={2}
                  maxLength={80}
                  className="flex-1"
                />
                <Button type="submit" disabled={savingRename || renameValue.trim() === detail.name}>
                  {savingRename ? t("saving") : t("rename")}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">{t("membersTitle")}</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-hairline">
              {detail.members.map((member) => {
                const isSelf = member.userId === user.id;
                const targetRole = isOrganizationRole(member.role) ? member.role : "viewer";
                const removable = canRemove(myRole, targetRole, isSelf);
                return (
                  <li
                    key={member.userId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {member.name || member.email || t("memberFallback")}
                        {isSelf && (
                          <span className="font-normal text-muted-foreground"> {t("you")}</span>
                        )}
                      </p>
                      {member.email && (
                        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {canChangeRoles && !isSelf && canAssignRole(myRole, targetRole) ? (
                        <label className="sr-only" htmlFor={`role-${member.userId}`}>
                          {t("roleForAria", { name: member.name || member.email || "" })}
                        </label>
                      ) : null}
                      {canChangeRoles && !isSelf && canAssignRole(myRole, targetRole) ? (
                        <select
                          id={`role-${member.userId}`}
                          value={targetRole}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (isOrganizationRole(next)) handleRoleChange(member.userId, next);
                          }}
                          className="h-9 rounded-lg border border-input bg-card px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
                        >
                          {ORGANIZATION_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {roleName(role)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="px-1.5 text-xs font-medium text-muted-foreground">
                          {roleName(member.role)}
                        </span>
                      )}
                      {removable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={isSelf ? "text-muted-foreground" : "text-destructive"}
                          onClick={() => handleRemoveMember(member.userId, isSelf)}
                        >
                          {isSelf ? t("leave") : t("remove")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>

        {canInvite && (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-primary" aria-hidden="true" />
                <CardTitle className="text-base">{t("inviteTitle")}</CardTitle>
              </div>
              <CardDescription>{t("inviteDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleInvite} className="flex flex-col gap-3 sm:flex-row">
                <label htmlFor="invite-email" className="sr-only">
                  {t("emailLabel")}
                </label>
                <Input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder={t("emailPlaceholder")}
                  required
                  className="flex-1"
                />
                <label htmlFor="invite-role" className="sr-only">
                  {t("roleLabel")}
                </label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "admin" || value === "editor" || value === "viewer") {
                      setInviteRole(value);
                    }
                  }}
                  className="h-10 rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
                >
                  {INVITABLE_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {roleName(role)}
                    </option>
                  ))}
                </select>
                <Button type="submit" disabled={inviting || inviteEmail.trim().length === 0}>
                  {inviting ? (
                    <>
                      <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      {t("creating")}
                    </>
                  ) : (
                    t("createInvite")
                  )}
                </Button>
              </form>

              {freshInviteUrl && (
                <div className="space-y-2 rounded-lg border border-hairline bg-muted/40 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">{t("shareHint")}</p>
                  <div className="flex items-center gap-2">
                    <Input readOnly value={freshInviteUrl} className="font-mono text-xs" />
                    <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
                      {copied ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span className="sr-only">{t("copyAria")}</span>
                    </Button>
                  </div>
                </div>
              )}

              {detail.invitations && detail.invitations.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <p className="text-xs font-medium text-muted-foreground">{t("pendingTitle")}</p>
                  <ul className="divide-y divide-hairline border-t border-hairline">
                    {detail.invitations.map((invitation: OrganizationInvitationView) => (
                      <li
                        key={invitation.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="truncate text-sm">{invitation.email}</span>
                          <span className="text-xs text-muted-foreground">{roleName(invitation.role)}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {t("expires", {
                              date: formatDate(locale, new Date(invitation.expiresAt), { dateStyle: "medium" }),
                            })}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => handleRevoke(invitation.id)}
                          >
                            {t("revoke")}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {canManage && <OrganizationAuditFeed organizationId={detail.id} />}
      </div>
      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ""}
        description={pendingConfirm?.description}
        confirmLabel={pendingConfirm?.confirmLabel}
        tone="danger"
        onConfirm={() => {
          const action = pendingConfirm?.action;
          setPendingConfirm(null);
          action?.();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}

import { useParams } from "next/navigation";

function useParamsCompat(): { id: string } {
  return useParams<{ id: string }>();
}
