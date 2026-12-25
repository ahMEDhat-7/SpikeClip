"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toastSuccess } from "@/lib/toast";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/application/hooks/use-auth";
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

export default function OrganizationDetailPage() {
  const params = useParams<{ organizationId: string }>();
  const organizationId = params.organizationId;
  const router = useRouter();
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
      setError(err instanceof Error ? err.message : "Failed to load organization");
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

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
        flash("Organization renamed");
      }, "Rename failed").finally(() => setSavingRename(false));
    },
    [organizationId, renameValue, run, load, flash],
  );

  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => void;
  } | null>(null);

  const handleDelete = useCallback(() => {
    setPendingConfirm({
      title: "Delete organization?",
      description: "Its projects move to your personal workspace — they are not deleted.",
      confirmLabel: "Delete organization",
      action: () =>
        void run(async () => {
          const result = await deleteOrganization(organizationId);
          toastSuccess(`Organization deleted. ${result.transferredProjects} project(s) moved to your personal workspace.`);
          router.push("/organizations");
        }, "Delete failed"),
    });
  }, [organizationId, router, run]);

  const handleRoleChange = useCallback(
    (userId: string, nextRole: OrganizationRole) => {
      void run(async () => {
        await changeMemberRole(organizationId, userId, nextRole);
        await load();
        flash("Role updated");
      }, "Role change failed");
    },
    [organizationId, run, load, flash],
  );

  const handleRemoveMember = useCallback(
    (userId: string, isSelf: boolean) => {
      setPendingConfirm({
        title: isSelf ? "Leave organization?" : "Remove member?",
        description: isSelf
          ? "You'll lose access to this organization's projects."
          : "They'll lose access to this organization's projects.",
        confirmLabel: isSelf ? "Leave" : "Remove member",
        action: () =>
          void run(async () => {
            await removeMember(organizationId, userId);
            if (isSelf) {
              router.push("/organizations");
            } else {
              await load();
              flash("Member removed");
            }
          }, "Remove failed"),
      });
    },
    [organizationId, run, load, flash, router],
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
        flash("Invitation created — share the link below");
      }, "Invite failed").finally(() => setInviting(false));
    },
    [organizationId, inviteEmail, inviteRole, run, load, flash],
  );

  const handleRevoke = useCallback(
    (invitationId: string) => {
      void run(async () => {
        await revokeInvitation(organizationId, invitationId);
        await load();
        flash("Invitation revoked");
      }, "Revoke failed");
    },
    [organizationId, run, load, flash],
  );

  const handleCopy = useCallback(async () => {
    if (!freshInviteUrl) return;
    try {
      await navigator.clipboard.writeText(freshInviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy — select the link and copy it manually");
    }
  }, [freshInviteUrl]);

  if (authLoading || (user && loading)) {
    return (
      <div className="container mx-auto p-4 sm:p-6" aria-busy="true" aria-live="polite">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="h-8 w-64 bg-muted rounded animate-pulse" />
          <div className="h-40 w-full bg-muted rounded-xl animate-pulse" />
          <div className="h-40 w-full bg-muted rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) return null;

  if (error && !detail) {
    return (
      <div className="container mx-auto p-4 sm:p-6">
        <div className="max-w-3xl mx-auto space-y-4">
          <div
            role="alert"
            className="p-3 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg"
          >
            {error}
          </div>
            <Button variant="outline" asChild>
            <Link href="/organizations">
              <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
              Back to organizations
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
    <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-hairline pb-6">
          <div className="space-y-1.5 min-w-0">
            <Link
              href="/organizations"
              className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Organizations
            </Link>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight truncate">
              {detail.name}
            </h1>
            <p className="text-xs text-muted-foreground tabular-nums">
              {detail.members.length} member{detail.members.length === 1 ? "" : "s"} ·{" "}
              <span className="capitalize">{myRole}</span>
            </p>
          </div>
          {canDelete && (
            <Button variant="destructive" size="sm" onClick={handleDelete} className="self-start sm:self-auto">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete
            </Button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="p-3 text-sm text-success bg-success/10 border border-success/20 rounded-lg"
          >
            {notice}
          </div>
        )}

        {canManage && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Organization settings</CardTitle>
              <CardDescription>Rename the workspace</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRename} className="flex flex-col sm:flex-row gap-3">
                <label htmlFor="rename-org" className="sr-only">
                  Organization name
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
                  {savingRename ? "Saving..." : "Rename"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">Members</CardTitle>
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
                      <p className="text-sm font-medium truncate">
                        {member.name || member.email || "Member"}
                        {isSelf && (
                          <span className="text-muted-foreground font-normal"> (you)</span>
                        )}
                      </p>
                      {member.email && (
                        <p className="text-xs text-muted-foreground truncate">{member.email}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {canChangeRoles && !isSelf && canAssignRole(myRole, targetRole) ? (
                        <label className="sr-only" htmlFor={`role-${member.userId}`}>
                          Role for {member.name || member.email}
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
                            <option key={role} value={role} className="capitalize">
                              {role}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs font-medium text-muted-foreground capitalize px-1.5">
                          {member.role}
                        </span>
                      )}
                      {removable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={isSelf ? "text-muted-foreground" : "text-destructive"}
                          onClick={() => handleRemoveMember(member.userId, isSelf)}
                        >
                          {isSelf ? "Leave" : "Remove"}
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
                <CardTitle className="text-base">Invite a member</CardTitle>
              </div>
              <CardDescription>
                There is no email delivery yet — you get a shareable link to send yourself.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleInvite} className="flex flex-col sm:flex-row gap-3">
                <label htmlFor="invite-email" className="sr-only">
                  Email address
                </label>
                <Input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@example.com"
                  required
                  className="flex-1"
                />
                <label htmlFor="invite-role" className="sr-only">
                  Role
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
                    <option key={role} value={role} className="capitalize">
                      {role}
                    </option>
                  ))}
                </select>
                <Button type="submit" disabled={inviting || inviteEmail.trim().length === 0}>
                  {inviting ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Creating...
                    </>
                  ) : (
                    "Create invite link"
                  )}
                </Button>
              </form>

              {freshInviteUrl && (
                <div className="rounded-lg border border-hairline bg-muted/40 p-3.5 space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Share this link with the invitee — it is shown only now:
                  </p>
                  <div className="flex items-center gap-2">
                    <Input readOnly value={freshInviteUrl} className="font-mono text-xs" />
                    <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
                      {copied ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span className="sr-only">Copy invite link</span>
                    </Button>
                  </div>
                </div>
              )}

              {detail.invitations && detail.invitations.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <p className="text-xs font-medium text-muted-foreground">Pending invitations</p>
                  <ul className="divide-y divide-hairline border-t border-hairline">
                    {detail.invitations.map((invitation: OrganizationInvitationView) => (
                      <li
                        key={invitation.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Mail className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
                          <span className="text-sm truncate">{invitation.email}</span>
                          <span className="text-xs text-muted-foreground capitalize">
                            {invitation.role}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs text-muted-foreground tabular-nums">
                            expires {new Date(invitation.expiresAt).toLocaleDateString()}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => handleRevoke(invitation.id)}
                          >
                            Revoke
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
