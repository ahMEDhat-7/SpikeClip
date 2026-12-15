"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/application/hooks/use-auth";
import { Loader2, Users, Plus, ArrowRight } from "lucide-react";
import { listOrganizations, createOrganization, type OrganizationSummary } from "@/lib/organizations";

export default function OrganizationsPage() {
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuth();

  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [authLoading, user, router]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOrganizations(await listOrganizations());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load organizations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleCreate = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setCreating(true);
      try {
        const created = await createOrganization(name.trim());
        setName("");
        router.push(`/organizations/${created.id}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create organization");
      } finally {
        setCreating(false);
      }
    },
    [name, router],
  );

  if (authLoading || (user && loading)) {
    return (
      <main className="container mx-auto p-4 sm:p-6" aria-busy="true" aria-live="polite">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="h-8 w-56 bg-muted rounded animate-pulse" />
          <div className="h-28 w-full bg-muted rounded-xl animate-pulse" />
          <div className="h-28 w-full bg-muted rounded-xl animate-pulse" />
        </div>
      </main>
    );
  }

  if (!user) return null;

  return (
    <main className="container mx-auto p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-normal tracking-tight">Organizations</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Shared workspaces for teams — projects, members and roles in one place
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg"
          >
            {error}
          </div>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Plus className="h-5 w-5 text-primary" aria-hidden="true" />
              <CardTitle>Create an organization</CardTitle>
            </div>
            <CardDescription>
              You become its owner. Invite teammates afterwards from the organization page.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-3">
              <label htmlFor="org-name" className="sr-only">
                Organization name
              </label>
              <Input
                id="org-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Acme Media"
                required
                minLength={2}
                maxLength={80}
                className="flex-1"
              />
              <Button type="submit" disabled={creating || name.trim().length < 2}>
                {creating ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Creating...
                  </>
                ) : (
                  "Create"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" aria-hidden="true" />
              <CardTitle>My organizations</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            {organizations.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                You don&apos;t belong to any organization yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {organizations.map((org) => (
                  <li key={org.id}>
                    <Link
                      href={`/organizations/${org.id}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-hairline p-4 hover:bg-muted transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{org.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {org.memberCount} member{org.memberCount === 1 ? "" : "s"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="secondary" className="capitalize">
                          {org.myRole}
                        </Badge>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
