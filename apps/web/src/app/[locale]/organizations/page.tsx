"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/application/hooks/use-auth";
import { Loader2, ArrowRight } from "lucide-react";
import {
  listOrganizations,
  createOrganization,
  type OrganizationSummary,
} from "@/lib/organizations";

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
    [name, router]
  );

  if (authLoading || (user && loading)) {
    return (
      <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-14" aria-busy="true" aria-live="polite">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="h-8 w-52 bg-surface rounded-md animate-pulse" />
          <div className="h-28 w-full bg-surface rounded-xl animate-pulse" />
          <div className="h-36 w-full bg-surface rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="space-y-1.5 border-b border-hairline pb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Organizations
          </h1>
          <p className="text-sm text-muted-foreground">
            Shared workspaces for teams—projects, members, and roles in one place.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg"
          >
            {error}
          </div>
        )}

        <div className="rounded-xl border border-hairline bg-card p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Create an organization
            </h2>
            <p className="text-sm text-muted-foreground">
              You start as owner and can invite teammates via shareable links.
            </p>
          </div>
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
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create"
              )}
            </Button>
          </form>
        </div>

        <div className="rounded-xl border border-hairline bg-card overflow-hidden">
          <div className="px-6 py-4 border-b border-hairline">
            <h2 className="text-base font-semibold text-foreground">
              My organizations
            </h2>
          </div>

          {organizations.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-muted-foreground">
                You don&apos;t belong to any organization yet.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-hairline">
              {organizations.map((org) => (
                <li key={org.id}>
                  <Link
                    href={`/organizations/${org.id}`}
                    className="flex items-center justify-between gap-4 px-6 py-4 hover:bg-surface/50 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-medium text-foreground truncate">
                        {org.name}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {org.memberCount} member{org.memberCount === 1 ? "" : "s"} ·{" "}
                        <span className="capitalize">{org.myRole}</span>
                      </p>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 text-muted-foreground shrink-0"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
