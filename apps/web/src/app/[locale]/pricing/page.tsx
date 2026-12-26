"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Check, Minus } from "lucide-react";

const tiers = [
  {
    name: "Free",
    audience: "For testing the workflow",
    monthlyPrice: "$0",
    annualPrice: "$0",
    period: "/month",
    description: "Explore replay heatmap analysis with starter quotas.",
    features: [
      "3 heatmap analyses per month",
      "Up to 3 scenes per video",
      "2 clip exports per month",
      "Scene editor with heatmap",
      "Standard processing queue",
    ],
    cta: "Get Started",
    href: "/login",
    featured: false,
  },
  {
    name: "Pro",
    audience: "For solo creators",
    monthlyPrice: "$19",
    annualPrice: "$15",
    period: "/month",
    description: "Full production pipeline for consistent weekly publishing.",
    features: [
      "Unlimited heatmap analyses",
      "Up to 10 scenes per video",
      "10 clip exports per month",
      "Native 9:16 vertical reformatting",
      "Priority processing queue",
      "All export formats and captions",
    ],
    cta: "Start Pro",
    href: "/login",
    featured: true,
  },
  {
    name: "Team",
    audience: "For agencies and teams",
    monthlyPrice: "$49",
    annualPrice: "$39",
    period: "/month",
    description: "Shared workspaces, roles, and higher throughput.",
    features: [
      "Everything in Pro",
      "Up to 25 scenes per video",
      "20 clip exports per month",
      "5 team seats with roles",
      "Organization audit feed",
      "Priority support",
    ],
    cta: "Contact Sales",
    href: "mailto:hello@spikeclip.app",
    featured: false,
  },
];

const comparisonRows = [
  { label: "Heatmap analyses / mo", free: "3", pro: "Unlimited", team: "Unlimited" },
  { label: "Scenes per video", free: "3", pro: "10", team: "25" },
  { label: "Clip exports / mo", free: "2", pro: "10", team: "20" },
  { label: "Arabic RTL & English captions", free: true, pro: true, team: true },
  { label: "Vertical 9:16 reframing", free: false, pro: true, team: true },
  { label: "Team workspaces & roles", free: false, pro: false, team: true },
  { label: "Priority rendering queue", free: false, pro: true, team: true },
];

function CellValue({ value }: { value: string | boolean }) {
  if (typeof value === "boolean") {
    return value ? (
      <Check className="h-4 w-4 text-primary mx-auto" aria-label="Included" />
    ) : (
      <Minus className="h-4 w-4 text-muted-foreground/50 mx-auto" aria-label="Not included" />
    );
  }
  return <span className="font-mono text-xs sm:text-sm tabular-nums text-foreground">{value}</span>;
}

export default function PricingPage() {
  const [billing, setBilling] = useState<"monthly" | "annual">("annual");

  return (
    <div>
      {/* Header */}
      <section className="pt-16 pb-12 sm:pt-24 sm:pb-16">
        <div className="container mx-auto px-4 sm:px-6 text-center max-w-2xl space-y-6">
          <h1 className="text-[clamp(2.1rem,4.5vw,3.5rem)] font-semibold tracking-tight leading-[1.08]">
            Simple, transparent pricing
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground leading-relaxed">
            Every plan includes our core YouTube replay heatmap analysis. Switch
            or cancel anytime.
          </p>

          {/* Segmented billing toggle */}
          <div className="inline-flex items-center p-1 rounded-lg border border-hairline bg-surface">
            <button
              type="button"
              onClick={() => setBilling("monthly")}
              aria-pressed={billing === "monthly"}
              className={`px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors cursor-pointer ${
                billing === "monthly"
                  ? "bg-card text-foreground border border-hairline"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBilling("annual")}
              aria-pressed={billing === "annual"}
              className={`px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors cursor-pointer ${
                billing === "annual"
                  ? "bg-card text-foreground border border-hairline"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              Annual · Save 21%
            </button>
          </div>
        </div>
      </section>

      {/* Tier grid */}
      <section className="pb-20 sm:pb-24">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-5xl mx-auto">
            {tiers.map((tier) => (
              <div
                key={tier.name}
                className={`rounded-xl p-7 sm:p-8 flex flex-col border transition-colors ${
                  tier.featured
                    ? "border-foreground/30 bg-card ring-1 ring-primary/20"
                    : "border-hairline bg-card"
                }`}
              >
                <div className="space-y-2 pb-6 border-b border-hairline">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-lg font-semibold text-foreground">
                      {tier.name}
                    </h2>
                    {tier.featured && (
                      <span className="text-xs font-medium text-primary">
                        Most popular
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{tier.audience}</p>
                  <div className="pt-3 flex items-baseline gap-1">
                    <span className="text-4xl font-mono font-semibold tabular-nums tracking-tight text-foreground">
                      {billing === "annual" ? tier.annualPrice : tier.monthlyPrice}
                    </span>
                    <span className="text-sm text-muted-foreground">{tier.period}</span>
                  </div>
                  <p className="text-sm text-muted-foreground pt-1 leading-relaxed">
                    {tier.description}
                  </p>
                </div>

                <ul className="py-6 space-y-3 flex-1">
                  {tier.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-sm text-foreground/90"
                    >
                      <Check
                        className="h-4 w-4 mt-0.5 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <Button
                  variant={tier.featured ? "default" : "outline"}
                  size="lg"
                  className="w-full"
                  asChild
                >
                  <Link href={tier.href}>{tier.cta}</Link>
                </Button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Comparison matrix */}
      <section className="py-16 sm:py-24 border-t border-hairline bg-surface/25">
        <div className="container mx-auto px-4 sm:px-6 max-w-4xl space-y-8">
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Plan comparison
            </h2>
            <p className="text-sm text-muted-foreground">
              Concrete limits and capabilities across every tier.
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-hairline bg-card">
            <table className="w-full min-w-[520px] text-start border-collapse">
              <thead>
                <tr className="border-b border-hairline bg-surface/50 text-xs font-medium text-muted-foreground">
                  <th className="py-3.5 px-5">Feature</th>
                  <th className="py-3.5 px-4 text-center">Free</th>
                  <th className="py-3.5 px-4 text-center text-foreground">Pro</th>
                  <th className="py-3.5 px-4 text-center">Team</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {comparisonRows.map((row) => (
                  <tr key={row.label} className="hover:bg-surface/30 transition-colors">
                    <td className="py-3.5 px-5 text-sm text-foreground">{row.label}</td>
                    <td className="py-3.5 px-4 text-center">
                      <CellValue value={row.free} />
                    </td>
                    <td className="py-3.5 px-4 text-center bg-surface/20">
                      <CellValue value={row.pro} />
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <CellValue value={row.team} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Regional context */}
      <section className="py-16 sm:py-24 border-t border-hairline">
        <div className="container mx-auto px-4 sm:px-6 max-w-4xl space-y-10">
          <div className="text-center max-w-xl mx-auto space-y-2.5">
            <h2 className="text-2xl font-semibold tracking-tight">
              Built for MENA and global clippers
            </h2>
            <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
              When margins per thousand views are tight, picking the strongest
              clip moments matters even more.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-hairline border border-hairline rounded-xl overflow-hidden">
            <div className="bg-card p-6 sm:p-8 text-center space-y-1.5">
              <p className="text-3xl font-mono font-semibold tabular-nums text-foreground">
                $0.34
              </p>
              <p className="text-sm font-medium text-foreground">Egypt CPM</p>
              <p className="text-xs text-muted-foreground">Every clip must perform</p>
            </div>
            <div className="bg-card p-6 sm:p-8 text-center space-y-1.5">
              <p className="text-3xl font-mono font-semibold tabular-nums text-foreground">
                50K+
              </p>
              <p className="text-sm font-medium text-foreground">Arabic clippers</p>
              <p className="text-xs text-muted-foreground">RTL-first caption support</p>
            </div>
            <div className="bg-card p-6 sm:p-8 text-center space-y-1.5">
              <p className="text-3xl font-mono font-semibold tabular-nums text-foreground">
                173M+
              </p>
              <p className="text-sm font-medium text-foreground">MENA TikTok users</p>
              <p className="text-xs text-muted-foreground">Fast-growing short-form reach</p>
            </div>
          </div>
        </div>
      </section>

      {/* Enterprise CTA */}
      <section className="py-16 sm:py-20 border-t border-hairline bg-surface/30">
        <div className="container mx-auto px-4 sm:px-6 text-center max-w-lg space-y-4">
          <h2 className="text-2xl font-semibold tracking-tight">
            Need something custom?
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Reach out for custom quotas, API access, or dedicated agency setups.
          </p>
          <Button variant="outline" asChild>
            <Link href="mailto:hello@spikeclip.app">Contact us</Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
