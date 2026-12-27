"use client";

import { useTranslations } from "next-intl";
import { ErrorPage } from "@/presentation/components/ui/error-page";

export default function ProfileError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("workspace.errors");
  return <ErrorPage title={t("profileTitle")} message={t("profileMessage")} error={error} reset={reset} />;
}
