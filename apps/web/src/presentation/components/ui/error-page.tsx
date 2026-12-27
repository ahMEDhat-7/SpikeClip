"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";

interface ErrorPageProps {
  title?: string;
  message?: string;
  resetLabel?: string;
  error?: Error & { digest?: string };
  reset?: () => void;
}

export function ErrorPage({ title, message, resetLabel, error, reset }: ErrorPageProps) {
  const t = useTranslations("workspace.errors");
  useEffect(() => {
    if (process.env.NODE_ENV === "development" && error) {
      console.error(error);
    }
  }, [error]);

  return (
    <main className="flex min-h-[calc(100vh-12rem)] flex-col items-center justify-center px-4 py-16 sm:px-6">
      <div className="max-w-md w-full rounded-xl border border-hairline bg-card p-8 text-center space-y-5">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 mx-auto">
          <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight">{title ?? t("title")}</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">{message ?? t("message")}</p>
        </div>
        {reset && (
          <Button onClick={reset} variant="outline" className="min-w-32">
            {resetLabel ?? t("tryAgain")}
          </Button>
        )}
      </div>
    </main>
  );
}
