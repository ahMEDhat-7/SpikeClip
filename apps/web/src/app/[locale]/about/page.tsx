import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { resolveAppLocale } from "@/i18n/routing";

const PILLAR_KEYS = ["what", "who", "why"] as const;
const ITEM_KEYS = ["i1", "i2", "i3", "i4"] as const;
const STORY_KEYS = ["problem", "approach", "outcome"] as const;
const PLATFORM_KEYS = ["shorts", "tiktok", "reels"] as const;
const TIER_KEYS = ["nano", "micro", "mid", "macro"] as const;
const STREAM_KEYS = ["s1", "s2", "s3", "s4", "s5"] as const;

const PLATFORM_RPM: Record<(typeof PLATFORM_KEYS)[number], string> = {
  shorts: "$0.04 – $0.30",
  tiktok: "$0.40 – $1.00",
  reels: "$0.01 – $0.12",
};

const TIER_RATE: Record<(typeof TIER_KEYS)[number], string> = {
  nano: "$25 – $150",
  micro: "$250 – $1.5K",
  mid: "$1.5K – $8K",
  macro: "$8K – $100K+",
};

type LocalePageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: LocalePageProps): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  const t = await getTranslations({ locale, namespace: "aboutPage.meta" });
  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function AboutPage({ params }: LocalePageProps) {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "aboutPage" });

  return (
    <div>
      {/* Header */}
      <section className="border-b border-hairline pb-16 pt-10 sm:pb-20 sm:pt-14">
        <div className="container mx-auto max-w-3xl space-y-5 px-4 text-center sm:px-6">
          <h1 className="text-display-xl text-foreground">
            {t("hero.titleLead")}{" "}
            <span className="text-primary-text">{t("hero.titleAccent")}</span>
          </h1>
          <p className="mx-auto max-w-2xl text-body-l text-muted-foreground">
            {t("hero.subtitle")}
          </p>
        </div>
      </section>

      {/* What / Who / Why */}
      <section className="py-section">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline md:grid-cols-3">
            {PILLAR_KEYS.map((pillar, index) => (
              <div key={pillar} className="space-y-5 bg-card p-7 sm:p-8">
                <div className="space-y-1.5">
                  <span className="font-mono text-caption tabular-nums text-muted-foreground">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h2 className="text-h2 text-foreground">
                    {t(`pillars.${pillar}.title`)}
                  </h2>
                </div>
                <ul className="space-y-2.5">
                  {ITEM_KEYS.map((item) => (
                    <li
                      key={item}
                      className="text-small text-muted-foreground"
                    >
                      {t(`pillars.${pillar}.${item}`)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Story chapters */}
      <section className="border-t border-hairline bg-surface/25 py-section">
        <div className="container mx-auto max-w-3xl px-4 sm:px-6">
          <div className="divide-y divide-hairline">
            {STORY_KEYS.map((story) => (
              <div
                key={story}
                className="grid grid-cols-1 gap-3 py-8 first:pt-0 last:pb-0 sm:grid-cols-12 sm:gap-8"
              >
                <h2 className="text-h3 text-foreground sm:col-span-4">
                  {t(`story.${story}.label`)}
                </h2>
                <p className="text-body text-muted-foreground sm:col-span-8">
                  {t(`story.${story}.text`)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Creator monetization reference */}
      <section className="border-t border-hairline py-section">
        <div className="container mx-auto max-w-5xl space-y-10 px-4 sm:px-6">
          <div className="max-w-xl space-y-2">
            <h2 className="text-display-l text-foreground">
              {t("monetization.title")}
            </h2>
            <p className="text-small text-muted-foreground">
              {t("monetization.subtitle")}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="space-y-4 rounded-lg border border-hairline bg-card p-6">
              <h3 className="border-b border-hairline pb-3 text-h3 text-foreground">
                {t("monetization.platformsTitle")}
              </h3>
              <div className="space-y-3">
                {PLATFORM_KEYS.map((platform) => (
                  <div key={platform} className="space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2 text-small">
                      <span className="text-muted-foreground">
                        {t(`monetization.platforms.${platform}`)}
                      </span>
                      <span className="font-mono text-caption font-medium tabular-nums text-foreground">
                        {PLATFORM_RPM[platform]}
                      </span>
                    </div>
                    <p className="text-caption text-muted-foreground/80">
                      {t("monetization.perThousandViews")}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-4 rounded-lg border border-hairline bg-card p-6">
              <h3 className="border-b border-hairline pb-3 text-h3 text-foreground">
                {t("monetization.sponsorshipTitle")}
              </h3>
              <div className="space-y-3">
                {TIER_KEYS.map((tier) => (
                  <div
                    key={tier}
                    className="flex items-baseline justify-between gap-2 text-small"
                  >
                    <span className="text-muted-foreground">
                      {t(`monetization.tiers.${tier}`)}
                    </span>
                    <span className="font-mono text-caption font-medium tabular-nums text-foreground">
                      {TIER_RATE[tier]}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-4 rounded-lg border border-hairline bg-card p-6">
              <h3 className="border-b border-hairline pb-3 text-h3 text-foreground">
                {t("monetization.streamsTitle")}
              </h3>
              <ul className="space-y-2.5">
                {STREAM_KEYS.map((stream) => (
                  <li key={stream} className="text-small text-muted-foreground">
                    {t(`monetization.streams.${stream}`)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="border-t border-hairline bg-surface/30 py-section">
        <div className="container mx-auto max-w-xl space-y-5 px-4 text-center sm:px-6">
          <h2 className="text-display-l text-foreground">{t("cta.title")}</h2>
          <p className="text-body text-muted-foreground">{t("cta.body")}</p>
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
