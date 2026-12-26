import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { resolveAppLocale } from "@/i18n/routing";
import { PricingView } from "./PricingView";

type LocalePageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: LocalePageProps): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  const t = await getTranslations({ locale, namespace: "pricingPage.meta" });
  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function PricingPage({ params }: LocalePageProps) {
  const { locale: raw } = await params;
  setRequestLocale(resolveAppLocale(raw));
  return <PricingView />;
}
