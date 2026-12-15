"use client";

import { useCallback, useEffect, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/application/hooks/use-auth";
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
      setError(err instanceof Error ? err.message : "Invitation not found");
    } finally {
      setLoading(false);
    }
  }, [token]);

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
      setError(err instanceof Error ? err.message : "Could not accept the invitation");
      setAction("idle");
      void load();
    }
  }, [token, router, load]);

  const handleReject = useCallback(async () => {
    setAction("working");
    setError(null);
    try {
      await rejectInvitation(token);
      setAction("done");
      window.setTimeout(() => router.push("/organizations"), 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reject the invitation");
      setAction("idle");
      void load();
    }
  }, [token, router, load]);

  if (authLoading || (user && loading)) {
    return (
      <main className="container mx-auto p-4 sm:p-6" aria-busy="true" aria-live="polite">
        <div className="max-w-md mx-auto h-64 bg-muted rounded-xl animate-pulse" />
      </main>
    );
  }

  if (!user) return null;

  const resolved = invitation;
  const isPending = resolved?.status === "pending";
  const terminal: Record<string, string> = {
    accepted: "This invitation has already been accepted.",
    rejected: "This invitation was rejected.",
    revoked: "This invitation was revoked by the organization.",
    expired: "This invitation has expired — ask for a new link.",
  };

  return (
    <main className="container mx-auto p-4 sm:p-6">
      <div className="max-w-md mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Organization invitation</CardTitle>
            <CardDescription>
              Signed in as {user.email}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && (
              <div
                role="alert"
                className="p-3 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg"
              >
                {error}
              </div>
            )}

            {resolved && (
              <>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">You&apos;ve been invited to join</p>
                  <p className="text-lg font-medium">{resolved.organizationName}</p>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">as</span>
                    <Badge variant="secondary" className="capitalize">
                      {resolved.role}
                    </Badge>
                    {resolved.isMember && (
                      <Badge variant="outline">already a member</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Invited for {resolved.email} · expires{" "}
                    {new Date(resolved.expiresAt).toLocaleString()}
                  </p>
                </div>

                {isPending && !resolved.isMember && action !== "done" && (
                  <div className="flex flex-col sm:flex-row gap-3">
                    <Button className="flex-1" onClick={handleAccept} disabled={action === "working"}>
                      {action === "working" ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserCheck className="h-4 w-4 mr-2" aria-hidden="true" />
                      )}
                      Accept
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={handleReject}
                      disabled={action === "working"}
                    >
                      <UserX className="h-4 w-4 mr-2" aria-hidden="true" />
                      Reject
                    </Button>
                  </div>
                )}

                {isPending && resolved.isMember && (
                  <Button asChild variant="outline" className="w-full">
                    <Link href="/organizations">
                      <ExternalLink className="h-4 w-4 mr-2" aria-hidden="true" />
                      You already belong to this organization — go to organizations
                    </Link>
                  </Button>
                )}

                {!isPending && (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      {terminal[resolved.status] ?? "This invitation is no longer active."}
                    </p>
                    <Button asChild variant="outline" className="w-full">
                      <Link href="/organizations">
                        <ExternalLink className="h-4 w-4 mr-2" aria-hidden="true" />
                        Go to organizations
                      </Link>
                    </Button>
                  </div>
                )}

                {action === "done" && (
                  <p className="text-sm text-success" role="status">
                    Taking you there…
                  </p>
                )}
              </>
            )}

            {!resolved && !loading && !error && (
              <p className="text-sm text-muted-foreground">Invitation not found.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
