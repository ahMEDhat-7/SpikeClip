"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/application/hooks/use-auth";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { Loader2, ArrowRight, Users } from "lucide-react";
import {
  listOrganizations,
  createOrganization,
  type OrganizationSummary,
} from "@/lib/organizations";

function OrganizationsSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-6" aria-busy="true" aria-live="polite">
      <div className="space-y-2 border-b border-hairline pb-6">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-36 w-full rounded-xl" />
    </div>
  );
}

export default function OrganizationsPage() {
  const router = useRouter();
  const t = useTranslations("workspace.orgs");
  const { roleName } = useWorkspaceLabels();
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
      setError(err instanceof Error ? err.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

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
        setError(err instanceof Error ? err.message : t("createFailed"));
      } finally {
        setCreating(false);
      }
    },
    [name, router, t]
  );

  if (authLoading || (user && loading)) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
        <OrganizationsSkeleton />
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-3xl space-y-8">
        <div className="space-y-1.5 border-b border-hairline pb-6">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}

        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">{t("createTitle")}</CardTitle>
            <p className="text-sm text-muted-foreground">{t("createBody")}</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row">
              <label htmlFor="org-name" className="sr-only">
                {t("nameLabel")}
              </label>
              <Input
                id="org-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                required
                minLength={2}
                maxLength={80}
                className="flex-1"
              />
              <Button type="submit" disabled={creating || name.trim().length < 2}>
                {creating ? (
                  <>
                    <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    {t("creating")}
                  </>
                ) : (
                  t("create")
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader className="border-b border-hairline">
            <CardTitle className="text-base">{t("myTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {organizations.length === 0 ? (
              <EmptyState icon={Users} title={t("empty")} className="py-10" />
            ) : (
              <ul className="divide-y divide-hairline">
                {organizations.map((org) => (
                  <li key={org.id}>
                    <Link
                      href={`/organizations/${org.id}`}
                      className="flex items-center justify-between gap-4 px-6 py-4 transition-colors hover:bg-surface/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium text-foreground">{org.name}</p>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          {t("members", { count: org.memberCount })} · {roleName(org.myRole)}
                        </p>
                      </div>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
