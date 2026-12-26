"use client";

import { Suspense, useEffect, useState, FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/application/hooks/use-auth";
import { useAuthApi } from "@/application/providers/api-provider";
import { Loader2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { sanitizeCallbackUrl } from "@/lib/callback-url";

/** Must match `emailAndPassword.minPasswordLength` in better-auth.config.ts. */
const MIN_PASSWORD_LENGTH = 8;

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.34-1.36-.34-2.09s.12-1.43.34-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
}

type Mode = "signin" | "signup";

function LoginContent() {
  const t = useTranslations("login");
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = sanitizeCallbackUrl(searchParams.get("callbackUrl"), "/projects");
  const { user, isLoading: authLoading, refreshUser } = useAuth();
  const authApi = useAuthApi();

  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [redirectError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && user) {
      router.push(callbackUrl);
    }
  }, [user, authLoading, router, callbackUrl]);

  const validate = (): string | null => {
    if (!email.trim()) return t("errorEmailRequired");
    if (!password) return t("errorPasswordRequired");
    if (mode === "signup" && password.length < MIN_PASSWORD_LENGTH) {
      return t("errorPasswordShort", { min: MIN_PASSWORD_LENGTH });
    }
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = validate();
    if (problem) {
      setFormError(problem);
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      if (mode === "signup") {
        await authApi.signUp({ email: email.trim(), password, name: name.trim() || undefined });
      } else {
        await authApi.signIn({ email: email.trim(), password });
      }
      await refreshUser();
      // Full navigation is more reliable than client-side push here: it
      // guarantees the new session cookie is sent on the next request.
      window.location.href = callbackUrl;
      return;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("errorAuthFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      const url = await authApi.getGoogleSignInUrl(callbackUrl);
      window.location.href = url;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("errorGoogleFailed"));
      setSubmitting(false);
    }
  };

  if (user) {
    return (
      <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center px-4">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="container mx-auto flex min-h-[calc(100vh-12rem)] items-center justify-center px-4 py-16 sm:px-6 sm:py-20">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2.5 text-center">
          <Link href="/" className="mb-1 inline-flex items-center justify-center">
            <img src="/logo.svg" alt={t("logoAlt")} className="h-7 w-7" />
          </Link>
          <h1 className="text-h1 text-foreground">
            {mode === "signin" ? t("titleSignIn") : t("titleSignUp")}
          </h1>
          <p className="text-small text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="space-y-5 rounded-lg border border-hairline bg-card p-6 sm:p-7">
          {redirectError ? (
            <div className="space-y-4">
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4">
                <div className="flex items-center gap-2 text-destructive">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="text-small font-medium">{t("connectionTitle")}</p>
                </div>
                <p className="mt-2 text-caption text-muted-foreground">
                  {t("connectionBody")}
                </p>
              </div>
              <Button
                onClick={() => window.location.reload()}
                variant="outline"
                className="w-full"
              >
                {t("tryAgain")}
              </Button>
            </div>
          ) : (
            <>
              <SegmentedControl<Mode>
                ariaLabel={t("modeSignIn")}
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setFormError(null);
                }}
                className="grid w-full grid-cols-2"
                options={[
                  { value: "signin", label: t("modeSignIn") },
                  { value: "signup", label: t("modeSignUp") },
                ]}
              />

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <label htmlFor="name" className="text-caption font-medium text-foreground">
                      {t("name")}
                    </label>
                    <Input
                      id="name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      placeholder={t("namePlaceholder")}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="email" className="text-caption font-medium text-foreground">
                    {t("email")}
                  </label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder={t("emailPlaceholder")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="password" className="text-caption font-medium text-foreground">
                    {t("password")}
                  </label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    required
                    minLength={mode === "signup" ? MIN_PASSWORD_LENGTH : undefined}
                    placeholder={
                      mode === "signup"
                        ? t("passwordPlaceholderSignUp", { min: MIN_PASSWORD_LENGTH })
                        : t("passwordPlaceholderSignIn")
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-caption leading-relaxed text-destructive"
                  >
                    {formError}
                  </div>
                )}

                <Button type="submit" disabled={submitting} size="lg" className="w-full">
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : mode === "signup" ? (
                    t("submitSignUp")
                  ) : (
                    t("submitSignIn")
                  )}
                </Button>
              </form>

              <div className="relative">
                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                  <span className="w-full border-t border-hairline" />
                </div>
                <div className="relative flex justify-center text-caption">
                  <span className="bg-card px-2.5 text-muted-foreground">{t("or")}</span>
                </div>
              </div>

              <Button
                onClick={handleGoogleSignIn}
                disabled={submitting}
                variant="outline"
                size="lg"
                className="w-full"
              >
                <GoogleIcon className="h-4 w-4" />
                {t("google")}
              </Button>
            </>
          )}
        </div>

        <p className="text-center text-caption text-muted-foreground">
          {t("termsPrefix")}{" "}
          <Link
            href="/terms"
            className="text-foreground underline underline-offset-4 hover:text-primary-text"
          >
            {t("termsLink")}
          </Link>{" "}
          {t("termsAnd")}{" "}
          <Link
            href="/privacy"
            className="text-foreground underline underline-offset-4 hover:text-primary-text"
          >
            {t("privacyLink")}
          </Link>
          {t("termsSuffix")}
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center px-4">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
