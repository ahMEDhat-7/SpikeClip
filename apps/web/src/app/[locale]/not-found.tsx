"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  const t = useTranslations("workspace.notFound");
  return (
    <div className="flex min-h-[calc(100vh-12rem)] flex-col items-center justify-center px-4 py-16 sm:px-6">
      <div className="max-w-md w-full rounded-xl border border-hairline bg-card p-8 sm:p-10 text-center space-y-5">
        <p className="text-sm font-mono tabular-nums text-muted-foreground">{t("code")}</p>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">{t("body")}</p>
        </div>
        <Button asChild>
          <Link href="/">{t("returnHome")}</Link>
        </Button>
      </div>
    </div>
  );
}
