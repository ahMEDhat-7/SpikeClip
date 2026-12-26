import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Layers,
  Scissors,
  Target,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolveAppLocale } from "@/i18n/routing";
import { PLAN_LIMITS } from "@/lib/plans";

const FEATURE_ITEMS = [
  { key: "heat", icon: BarChart3 },
  { key: "merge", icon: Activity },
  { key: "vertical", icon: Scissors },
  { key: "instant", icon: Zap },
  { key: "decisions", icon: Target },
  { key: "export", icon: Layers },
] as const;

const WORKFLOW_KEYS = ["s1", "s2", "s3", "s4"] as const;

type LocalePageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: LocalePageProps): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  const t = await getTranslations({ locale, namespace: "featuresPage.meta" });
  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function FeaturesPage({ params }: LocalePageProps) {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "featuresPage" });
  const planVars = { analyses: PLAN_LIMITS.free.analysesLimit };

  return (
    <div>
      <section className="border-b border-hairline pb-16 pt-10 sm:pb-20 sm:pt-14">
        <div className="container mx-auto max-w-3xl space-y-5 px-4 text-center sm:px-6">
          <h1 className="text-display-xl text-foreground">
            {t("hero.titleLead")}{" "}
            <span className="text-primary-text">{t("hero.titleAccent")}</span>{" "}
            {t("hero.titleEnd")}
          </h1>
          <p className="mx-auto max-w-2xl text-body-l text-muted-foreground">
            {t("hero.subtitle")}
          </p>
        </div>
      </section>

      <section className="py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline md:grid-cols-2 lg:grid-cols-3">
            {FEATURE_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.key}
                  className="flex flex-col gap-4 bg-card p-6 transition-colors hover:bg-surface/40 sm:p-8"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-sm border border-hairline bg-surface text-foreground">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-h2 text-foreground">
                      {t(`items.${item.key}.title`)}
                    </h2>
                    <p className="text-small text-muted-foreground">
                      {t(`items.${item.key}.description`)}
                    </p>
                  </div>
                  <ul className="mt-auto space-y-2 border-t border-hairline pt-4">
                    {(["d1", "d2", "d3"] as const).map((detail) => (
                      <li
                        key={detail}
                        className="text-small text-muted-foreground"
                      >
                        {t(`items.${item.key}.${detail}`)}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-t border-hairline bg-surface/30 py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="max-w-xl space-y-2">
            <h2 className="text-display-l text-foreground">
              {t("workflow.title")}
            </h2>
            <p className="text-small text-muted-foreground">
              {t("workflow.subtitle")}
            </p>
          </div>
          <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {WORKFLOW_KEYS.map((key, index) => (
              <div
                key={key}
                className="space-y-2.5 border-t border-hairline-strong pt-5"
              >
                <span className="font-mono text-caption font-medium tabular-nums text-primary-text">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h3 className="text-h3 text-foreground">
                  {t(`workflow.${key}.title`)}
                </h3>
                <p className="text-small text-muted-foreground">
                  {t(`workflow.${key}.description`)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-hairline py-section">
        <div className="container mx-auto max-w-2xl space-y-6 px-4 text-center sm:px-6">
          <h2 className="text-display-l text-foreground">{t("cta.title")}</h2>
          <p className="text-body text-muted-foreground">
            {t("cta.body", planVars)}
          </p>
          <Button asChild size="lg" className="group">
            <Link href="/login">
              {t("cta.button")}
              <ArrowRight
                className="transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
