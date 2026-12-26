"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  PLAN_LIMITS,
  PLAN_PRICES,
  type PlanTierValue,
} from "@/lib/plans";
import { Check, Minus } from "lucide-react";

type Billing = "monthly" | "annual";

const TIER_KEYS: readonly PlanTierValue[] = ["free", "pro", "team"];

const TIER_CONFIG: Record<
  PlanTierValue,
  {
    featured: boolean;
    href: string;
    featureKeys: readonly string[];
  }
> = {
  free: {
    featured: false,
    href: "/login",
    featureKeys: ["f1", "f2", "f3", "f4", "f5"],
  },
  pro: {
    featured: true,
    href: "/login",
    featureKeys: ["f1", "f2", "f3", "f4", "f5", "f6"],
  },
  team: {
    featured: false,
    href: "mailto:hello@spikeclip.app",
    featureKeys: ["f1", "f2", "f3", "f4", "f5", "f6"],
  },
};

function CellValue({
  value,
  includedLabel,
  notIncludedLabel,
}: {
  value: string | boolean;
  includedLabel: string;
  notIncludedLabel: string;
}) {
  if (typeof value === "boolean") {
    return value ? (
      <Check
        className="mx-auto h-4 w-4 text-primary"
        aria-label={includedLabel}
      />
    ) : (
      <Minus
        className="mx-auto h-4 w-4 text-muted-foreground/50"
        aria-label={notIncludedLabel}
      />
    );
  }
  return (
    <span className="font-mono text-caption tabular-nums text-foreground sm:text-small">
      {value}
    </span>
  );
}

export function PricingView() {
  const t = useTranslations("pricingPage");
  const [billing, setBilling] = useState<Billing>("annual");
  const unlimited = t("unlimited");
  const formatLimit = (limit: number) => (limit < 0 ? unlimited : String(limit));
  const varsFor = (tier: PlanTierValue) => ({
    analyses: PLAN_LIMITS[tier].analysesLimit,
    scenes: PLAN_LIMITS[tier].scenesLimit,
    clips: PLAN_LIMITS[tier].clipsLimit,
  });

  const comparisonRows: Array<{
    label: string;
    free: string | boolean;
    pro: string | boolean;
    team: string | boolean;
  }> = [
    {
      label: t("comparison.analyses"),
      free: formatLimit(PLAN_LIMITS.free.analysesLimit),
      pro: formatLimit(PLAN_LIMITS.pro.analysesLimit),
      team: formatLimit(PLAN_LIMITS.team.analysesLimit),
    },
    {
      label: t("comparison.scenes"),
      free: formatLimit(PLAN_LIMITS.free.scenesLimit),
      pro: formatLimit(PLAN_LIMITS.pro.scenesLimit),
      team: formatLimit(PLAN_LIMITS.team.scenesLimit),
    },
    {
      label: t("comparison.clips"),
      free: formatLimit(PLAN_LIMITS.free.clipsLimit),
      pro: formatLimit(PLAN_LIMITS.pro.clipsLimit),
      team: formatLimit(PLAN_LIMITS.team.clipsLimit),
    },
    {
      label: t("comparison.captions"),
      free: true,
      pro: true,
      team: true,
    },
    {
      label: t("comparison.reframing"),
      free: false,
      pro: true,
      team: true,
    },
    {
      label: t("comparison.teams"),
      free: false,
      pro: false,
      team: true,
    },
    {
      label: t("comparison.priority"),
      free: false,
      pro: true,
      team: true,
    },
  ];

  const regionStats = [
    {
      value: "$0.34",
      label: t("region.cpmLabel"),
      note: t("region.cpmNote"),
    },
    {
      value: "50K+",
      label: t("region.clippersLabel"),
      note: t("region.clippersNote"),
    },
    {
      value: "173M+",
      label: t("region.usersLabel"),
      note: t("region.usersNote"),
    },
  ];

  return (
    <div>
      {/* Header */}
      <section className="pb-12 pt-10 sm:pb-16 sm:pt-14">
        <div className="container mx-auto max-w-2xl space-y-6 px-4 text-center sm:px-6">
          <h1 className="text-display-xl text-foreground">{t("title")}</h1>
          <p className="text-body-l text-muted-foreground">{t("subtitle")}</p>

          <div className="flex justify-center">
            <SegmentedControl<Billing>
              ariaLabel={t("billingLabel")}
              value={billing}
              onChange={setBilling}
              options={[
                { value: "monthly", label: t("monthly") },
                { value: "annual", label: t("annual") },
              ]}
            />
          </div>
        </div>
      </section>

      {/* Tier grid */}
      <section className="pb-20 sm:pb-24">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-3">
            {TIER_KEYS.map((tier) => {
              const config = TIER_CONFIG[tier];
              const price =
                billing === "annual"
                  ? PLAN_PRICES[tier].annual
                  : PLAN_PRICES[tier].monthly;
              const vars = varsFor(tier);
              return (
                <div
                  key={tier}
                  className={`flex flex-col rounded-lg border p-7 transition-colors sm:p-8 ${
                    config.featured
                      ? "border-foreground/30 bg-card ring-1 ring-primary/20"
                      : "border-hairline bg-card"
                  }`}
                >
                  <div className="space-y-2 border-b border-hairline pb-6">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-h1 text-foreground">
                        {t(`tiers.${tier}.name`)}
                      </h2>
                      {config.featured && (
                        <span className="text-caption font-medium text-primary-text">
                          {t("mostPopular")}
                        </span>
                      )}
                    </div>
                    <p className="text-caption text-muted-foreground">
                      {t(`tiers.${tier}.audience`)}
                    </p>
                    <div className="flex items-baseline gap-1 pt-3">
                      <span className="font-mono text-4xl font-semibold tabular-nums tracking-tight text-foreground">
                        ${price}
                      </span>
                      <span className="text-small text-muted-foreground">
                        {t("perMonth")}
                      </span>
                    </div>
                    <p className="pt-1 text-small text-muted-foreground">
                      {t(`tiers.${tier}.description`)}
                    </p>
                  </div>

                  <ul className="flex-1 space-y-3 py-6">
                    {config.featureKeys.map((featureKey) => (
                      <li
                        key={featureKey}
                        className="flex items-start gap-2.5 text-small text-foreground/90"
                      >
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span>{t(`tiers.${tier}.${featureKey}`, vars)}</span>
                      </li>
                    ))}
                  </ul>

                  <Button
                    variant={config.featured ? "default" : "outline"}
                    size="lg"
                    className="w-full"
                    asChild
                  >
                    {config.href.startsWith("/") ? (
                      <Link href={config.href}>{t(`tiers.${tier}.cta`)}</Link>
                    ) : (
                      <a href={config.href}>{t(`tiers.${tier}.cta`)}</a>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Comparison matrix */}
      <section className="border-t border-hairline bg-surface/25 py-section">
        <div className="container mx-auto max-w-4xl space-y-8 px-4 sm:px-6">
          <div className="space-y-2">
            <h2 className="text-display-l text-foreground">
              {t("comparison.title")}
            </h2>
            <p className="text-small text-muted-foreground">
              {t("comparison.subtitle")}
            </p>
          </div>
          <div className="overflow-x-auto rounded-lg border border-hairline bg-card">
            <table className="w-full min-w-[520px] border-collapse text-start">
              <thead>
                <tr className="border-b border-hairline bg-surface/50 text-caption text-muted-foreground">
                  <th className="px-5 py-3.5 text-start">{t("comparison.feature")}</th>
                  <th className="px-4 py-3.5 text-center">
                    {t("tiers.free.name")}
                  </th>
                  <th className="px-4 py-3.5 text-center text-foreground">
                    {t("tiers.pro.name")}
                  </th>
                  <th className="px-4 py-3.5 text-center">
                    {t("tiers.team.name")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {comparisonRows.map((row) => (
                  <tr
                    key={row.label}
                    className="transition-colors hover:bg-surface/30"
                  >
                    <td className="px-5 py-3.5 text-small text-foreground">
                      {row.label}
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <CellValue
                        value={row.free}
                        includedLabel={t("included")}
                        notIncludedLabel={t("notIncluded")}
                      />
                    </td>
                    <td className="bg-surface/20 px-4 py-3.5 text-center">
                      <CellValue
                        value={row.pro}
                        includedLabel={t("included")}
                        notIncludedLabel={t("notIncluded")}
                      />
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <CellValue
                        value={row.team}
                        includedLabel={t("included")}
                        notIncludedLabel={t("notIncluded")}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Regional context */}
      <section className="border-t border-hairline py-section">
        <div className="container mx-auto max-w-4xl space-y-10 px-4 sm:px-6">
          <div className="mx-auto max-w-xl space-y-2.5 text-center">
            <h2 className="text-display-l text-foreground">{t("region.title")}</h2>
            <p className="text-body text-muted-foreground">
              {t("region.subtitle")}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline sm:grid-cols-3">
            {regionStats.map((stat) => (
              <div
                key={stat.label}
                className="space-y-1.5 bg-card p-6 text-center sm:p-8"
              >
                <p className="font-mono text-3xl font-semibold tabular-nums text-foreground">
                  {stat.value}
                </p>
                <p className="text-small font-medium text-foreground">
                  {stat.label}
                </p>
                <p className="text-caption text-muted-foreground">{stat.note}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Enterprise CTA */}
      <section className="border-t border-hairline bg-surface/30 py-16 sm:py-20">
        <div className="container mx-auto max-w-lg space-y-4 px-4 text-center sm:px-6">
          <h2 className="text-display-l text-foreground">
            {t("enterprise.title")}
          </h2>
          <p className="text-small text-muted-foreground">{t("enterprise.body")}</p>
          <Button variant="outline" asChild>
            <a href="mailto:hello@spikeclip.app">{t("enterprise.cta")}</a>
          </Button>
        </div>
      </section>
    </div>
  );
}
