import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import {
  ArrowRight,
  BarChart3,
  Captions,
  Flame,
  Scan,
  Scissors,
  Smartphone,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { HeroHeatCurve } from "@/presentation/components/features/HeroHeatCurve";
import { SocialProofBar } from "@/presentation/components/features/SocialProofBar";
import { ProblemSection } from "@/presentation/components/features/ProblemSection";
import { FAQ } from "@/presentation/components/features/FAQ";
import { resolveAppLocale } from "@/i18n/routing";
import { PLAN_LIMITS } from "@/lib/plans";

const STAT_KEYS = ["flexible", "vertical", "extract", "bilingual"] as const;
const WORKFLOW_KEYS = ["s1", "s2", "s3", "s4", "s5", "s6"] as const;
const CAPABILITY_ITEMS = [
  { key: "data", icon: BarChart3 },
  { key: "vertical", icon: Smartphone },
  { key: "instant", icon: Zap },
  { key: "decisions", icon: Scissors },
] as const;
const PIPELINE_STAGES = [
  { key: "analyze", stage: "01", progress: "100%", barClass: "bg-stage-understand" },
  { key: "select", stage: "02", progress: "100%", barClass: "bg-stage-discover" },
  { key: "edit", stage: "03", progress: "100%", barClass: "bg-stage-compose" },
  { key: "export", stage: "04", progress: "78%", barClass: "bg-stage-deliver" },
] as const;
const HERO_SIGNALS = [
  { key: "signalHeat", icon: Scan },
  { key: "signalFraming", icon: Smartphone },
  { key: "signalCaptions", icon: Captions },
] as const;

type HomePageProps = {
  params: Promise<{ locale: string }>;
};

export default async function HomePage({ params }: HomePageProps) {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "home" });
  const planVars = {
    analyses: PLAN_LIMITS.free.analysesLimit,
    scenes: PLAN_LIMITS.free.scenesLimit,
    clips: PLAN_LIMITS.free.clipsLimit,
  };

  return (
    <div>
      {/* Signature full-bleed screening-room hero (§6.1) */}
      <section
        data-hero="dark"
        className="relative isolate overflow-hidden bg-hero-bg pb-14 pt-28 text-hero-fg sm:pb-20 md:pt-36"
      >
        <div className="container mx-auto px-4 sm:px-6">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-2 rounded-pill border border-white/15 bg-white/5 px-3.5 py-1.5 text-caption text-hero-muted">
              <Flame className="h-3.5 w-3.5 text-heat-4" aria-hidden="true" />
              {t("hero.overline")}
            </p>
            <h1 className="mt-6 text-display-hero text-hero-fg">
              {t("hero.titleLead")}{" "}
              <span className="text-heat-4">{t("hero.titleAccent")}</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-body-l text-hero-muted">
              {t("hero.subtitle")}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button asChild size="xl" className="group w-full sm:w-auto">
                <Link href="/login">
                  {t("hero.primaryCta")}
                  <ArrowRight
                    className="transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="xl"
                className="w-full border-white/20 bg-transparent text-hero-fg hover:bg-white/10 hover:text-hero-fg sm:w-auto"
              >
                <a href="#workflow">{t("hero.secondaryCta")}</a>
              </Button>
            </div>
            <p className="mt-4 text-caption text-hero-muted">
              {t("hero.trust", planVars)}
            </p>
          </div>

          <div className="mt-12 sm:mt-16">
            <HeroHeatCurve />
          </div>

          <ul className="mx-auto mt-6 grid max-w-3xl grid-cols-1 gap-3 text-small text-hero-muted sm:grid-cols-3">
            {HERO_SIGNALS.map((signal) => {
              const Icon = signal.icon;
              return (
                <li
                  key={signal.key}
                  className="flex items-center justify-center gap-2 sm:justify-start"
                >
                  <Icon className="h-4 w-4 shrink-0 text-hero-fg" aria-hidden="true" />
                  <span>{t(`hero.${signal.key}`)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <SocialProofBar />
      <ProblemSection />

      {/* Key metrics */}
      <section className="border-y border-hairline bg-surface/35">
        <div className="container mx-auto px-4 sm:px-6">
          <div
            className="grid grid-cols-2 gap-px border-x border-hairline bg-hairline lg:grid-cols-4"
            aria-label={t("stats.label")}
          >
            {STAT_KEYS.map((key) => (
              <div
                key={key}
                className="space-y-1.5 bg-background px-5 py-8 text-center sm:py-10"
              >
                <div className="font-mono text-2xl font-semibold tabular-nums text-foreground sm:text-3xl">
                  {t(`stats.${key}Value`)}
                </div>
                <div className="text-small text-muted-foreground">
                  {t(`stats.${key}Label`)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow grid */}
      <section id="workflow" className="scroll-mt-20 py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="max-w-xl space-y-3">
            <h2 className="text-display-l text-foreground">{t("workflow.title")}</h2>
            <p className="text-body-l text-muted-foreground">
              {t("workflow.subtitle")}
            </p>
          </div>

          <ol className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline sm:grid-cols-2 lg:grid-cols-3">
            {WORKFLOW_KEYS.map((key, index) => (
              <li
                key={key}
                className="flex flex-col justify-between gap-5 bg-card p-6 transition-colors hover:bg-surface/40 sm:p-8"
              >
                <span className="font-mono text-caption tabular-nums text-muted-foreground">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="space-y-2">
                  <h3 className="text-h2 text-foreground">
                    {t(`workflow.steps.${key}.title`)}
                  </h3>
                  <p className="text-small text-muted-foreground">
                    {t(`workflow.steps.${key}.desc`)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Capabilities */}
      <section className="border-t border-hairline bg-surface/25 py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-display-l text-foreground">
              {t("capabilities.title")}
            </h2>
            <p className="text-body-l text-muted-foreground">
              {t("capabilities.subtitle")}
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            {CAPABILITY_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.key}
                  className="flex flex-col gap-4 rounded-lg border border-hairline bg-card p-6 transition-colors hover:bg-surface/40 sm:p-7"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-sm border border-hairline bg-surface text-foreground">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-h2 text-foreground">
                      {t(`capabilities.items.${item.key}.title`)}
                    </h3>
                    <p className="text-small text-muted-foreground">
                      {t(`capabilities.items.${item.key}.desc`)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pipeline preview split */}
      <section className="border-t border-hairline py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-5">
              <h2 className="text-display-l text-foreground">{t("pipeline.title")}</h2>
              <p className="text-body-l text-muted-foreground">{t("pipeline.body")}</p>
              <div>
                <Button asChild size="lg" className="group">
                  <Link href="/login">
                    {t("pipeline.cta")}
                    <ArrowRight
                      className="transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  </Link>
                </Button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="space-y-4 rounded-xl border border-hairline bg-card p-5 shadow-e2 sm:p-7">
                <div className="flex items-center justify-between border-b border-hairline pb-3 text-caption text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {t("pipeline.runLabel")}
                  </span>
                  <span className="font-mono tabular-nums">
                    {t("pipeline.stagesLabel")}
                  </span>
                </div>
                <div className="space-y-4">
                  {PIPELINE_STAGES.map((item) => (
                    <div key={item.key} className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-small">
                        <div className="flex items-baseline gap-2.5">
                          <span className="font-mono text-caption tabular-nums text-muted-foreground">
                            {item.stage}
                          </span>
                          <span className="font-medium text-foreground">
                            {t(`pipeline.stages.${item.key}.label`)}
                          </span>
                        </div>
                        <span className="text-caption text-muted-foreground">
                          {t(`pipeline.stages.${item.key}.desc`)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-pill bg-surface">
                        <div
                          className={`h-full rounded-pill ${item.barClass}`}
                          style={{ width: item.progress }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <FAQ />

      {/* Final CTA */}
      <section className="border-t border-hairline bg-surface/30 py-section">
        <div className="container mx-auto max-w-2xl space-y-6 px-4 text-center sm:px-6">
          <h2 className="text-display-l text-foreground">{t("cta.title")}</h2>
          <p className="text-body-l text-muted-foreground">
            {t("cta.body", planVars)}
          </p>
          <div>
            <Button asChild size="xl" className="group">
              <Link href="/login">
                {t("cta.button")}
                <ArrowRight
                  className="transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
