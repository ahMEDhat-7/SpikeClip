"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/application/hooks/use-auth";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { SUCCESS_MESSAGE_TIMEOUT_MS } from "@/lib/constants";
import { Languages, Loader2 } from "lucide-react";

function ProfileSkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-8" aria-busy="true" aria-live="polite">
      <div className="space-y-2 border-b border-hairline pb-6">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-hairline bg-hairline sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 rounded-none" />
        ))}
      </div>
      <div className="space-y-4 rounded-xl border border-hairline bg-card p-6">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-32 rounded-lg" />
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("workspace.profile");
  const tCommon = useTranslations("common");
  const { planName } = useWorkspaceLabels();
  const { user, isLoading: authLoading, updateProfile, refreshUser } = useAuth();
  const profileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [name, setName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [languageSaving, setLanguageSaving] = useState(false);
  const [languageNotice, setLanguageNotice] = useState<string | null>(null);
  const [languageError, setLanguageError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    if (user) {
      setName(user.name || "");
    }
  }, [user]);

  useEffect(() => {
    return () => {
      if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
    };
  }, []);

  const handleProfileSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setProfileError(null);
      setProfileSuccess(false);
      setProfileSaving(true);

      try {
        await updateProfile({ name });
        await refreshUser();
        setProfileSuccess(true);
        profileTimerRef.current = setTimeout(
          () => setProfileSuccess(false),
          SUCCESS_MESSAGE_TIMEOUT_MS
        );
      } catch (err) {
        setProfileError(err instanceof Error ? err.message : t("updateFailed"));
      } finally {
        setProfileSaving(false);
      }
    },
    [name, updateProfile, refreshUser, t]
  );

  const currentLanguage: AppLocale = user?.preferredLocale ?? locale;

  const handleLanguageChange = useCallback(
    async (next: AppLocale) => {
      if (next === currentLanguage) return;
      setLanguageError(null);
      setLanguageNotice(null);
      setLanguageSaving(true);
      try {
        await updateProfile({ preferredLocale: next });
        document.cookie = `NEXT_LOCALE=${next}; path=/; max-age=31536000; samesite=lax`;
        setLanguageNotice(t("languageSaved"));
        router.replace("/profile", { locale: next });
      } catch (err) {
        setLanguageError(err instanceof Error ? err.message : t("languageSaveFailed"));
      } finally {
        setLanguageSaving(false);
      }
    },
    [currentLanguage, updateProfile, router, t]
  );

  const languageOptions = useMemo(
    () => [
      { value: "en" as const, label: tCommon("english"), disabled: languageSaving },
      { value: "ar" as const, label: tCommon("arabic"), disabled: languageSaving },
    ],
    [languageSaving, tCommon]
  );

  if (authLoading) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
        <ProfileSkeleton />
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-2xl space-y-8">
        <div className="space-y-1.5 border-b border-hairline pb-6">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-hairline bg-hairline sm:grid-cols-3">
          <div className="space-y-1 bg-card p-5">
            <p className="text-xs text-muted-foreground">{t("plan")}</p>
            <p className="text-base font-semibold">{planName(user.plan)}</p>
          </div>
          <div className="space-y-1 bg-card p-5">
            <p className="text-xs text-muted-foreground">{t("analysesUsed")}</p>
            <p className="font-mono text-base font-semibold tabular-nums">
              {user.analysesUsed} / {user.analysesLimit}
            </p>
          </div>
          <div className="col-span-2 space-y-1 bg-card p-5 sm:col-span-1">
            <p className="text-xs text-muted-foreground">{t("clipsExported")}</p>
            <p className="font-mono text-base font-semibold tabular-nums">
              {user.clipsUsed} / {user.clipsLimit}
            </p>
          </div>
        </div>

        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">{t("accountInfo")}</CardTitle>
            <p className="text-sm text-muted-foreground">{t("accountInfoBody")}</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleProfileSubmit} className="space-y-5">
              {profileError && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive"
                >
                  {profileError}
                </div>
              )}
              {profileSuccess && (
                <div
                  role="status"
                  className="rounded-lg border border-success/20 bg-success/10 p-3 text-sm text-success"
                >
                  {t("updated")}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="name" className="text-xs font-medium text-foreground">
                  {t("displayName")}
                </label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("namePlaceholder")}
                  required
                  maxLength={100}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="email-readonly" className="text-xs font-medium text-muted-foreground">
                  {t("email")}
                </label>
                <Input
                  id="email-readonly"
                  value={user.email}
                  disabled
                  className="bg-surface/60 text-muted-foreground"
                />
                <p className="text-xs text-muted-foreground">{t("emailHint")}</p>
              </div>

              <div className="pt-2">
                <Button type="submit" disabled={profileSaving}>
                  {profileSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      {t("saving")}
                    </>
                  ) : (
                    t("save")
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Languages className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {t("languageTitle")}
            </CardTitle>
            <p className="text-sm text-muted-foreground">{t("languageBody")}</p>
          </CardHeader>
          <CardContent className="space-y-3">
            <SegmentedControl
              options={languageOptions}
              value={currentLanguage}
              onChange={(next) => void handleLanguageChange(next)}
              ariaLabel={t("languageLabel")}
              className="max-w-xs"
            />
            <div aria-live="polite">
              {languageSaving && (
                <p className="text-xs text-muted-foreground">{t("languageSaving")}</p>
              )}
              {languageNotice && !languageSaving && (
                <p className="text-xs text-success" role="status">
                  {languageNotice}
                </p>
              )}
              {languageError && !languageSaving && (
                <p className="text-xs text-destructive" role="alert">
                  {languageError}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
