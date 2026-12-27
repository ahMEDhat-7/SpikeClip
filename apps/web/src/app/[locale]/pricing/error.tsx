"use client";

import { useTranslations } from "next-intl";
import { ErrorPage } from "@/presentation/components/ui/error-page";

export default function PricingError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("workspace.errors");
  return <ErrorPage title={t("title")} message={t("pricingMessage")} error={error} reset={reset} />;
}
