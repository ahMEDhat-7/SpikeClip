import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";

export const metadata: Metadata = {
  title: "About",
  description:
    "SpikeClip uses real YouTube heatmap data to identify the most-replayed moments. Built for creators who value data over guesswork.",
};

const whatWhyWho = [
  {
    number: "01",
    title: "What SpikeClip is",
    items: [
      "Heatmap-driven clip extraction workspace",
      "Real viewer replay data instead of guesswork",
      "Unified Analyze, Edit, and Export workflow",
      "Vertical 9:16 formatting for every platform",
    ],
  },
  {
    number: "02",
    title: "Who it serves",
    items: [
      "Solo creators scaling short-form output",
      "Agencies managing multiple channels",
      "Podcast, tutorial, and commentary editors",
      "Bilingual Arabic RTL and English teams",
    ],
  },
  {
    number: "03",
    title: "Why it works",
    items: [
      "Starts with proven viewer attention signals",
      "Preserves original narrative context",
      "Refined manual control alongside smart tooling",
      "Fast repeatable delivery from source to clip",
    ],
  },
];

const storySections = [
  {
    label: "The problem",
    text: "Creators spend hours scrubbing through long recordings to guess which moments might perform. Meanwhile, YouTube already surfaces heatmap data revealing exactly where viewers rewind and rewatch.",
  },
  {
    label: "Our approach",
    text: "SpikeClip extracts replay intensity data and applies gap-tolerant spike merging to propose naturally bounded scenes backed by real audience behavior.",
  },
  {
    label: "The outcome",
    text: "Teams move straight into selecting strong moments, polishing bilingual captions and framing, and publishing consistent short-form clips with far less manual triage.",
  },
];

const monetizationData = {
  platforms: [
    { name: "YouTube Shorts", rpm: "$0.04 – $0.30", unit: "per 1K views" },
    { name: "TikTok Creator Rewards", rpm: "$0.40 – $1.00", unit: "per 1K views" },
    { name: "Instagram Reels", rpm: "$0.01 – $0.12", unit: "per 1K views" },
  ],
  sponsorships: [
    { tier: "Nano (1K–10K)", rate: "$25 – $150" },
    { tier: "Micro (10K–100K)", rate: "$250 – $1.5K" },
    { tier: "Mid (100K–500K)", rate: "$1.5K – $8K" },
    { tier: "Macro (500K+)", rate: "$8K – $100K+" },
  ],
  streams: [
    "Ad revenue funnel to long-form videos",
    "Sponsorships and brand partnerships",
    "Affiliate product placements",
    "Original merch and digital products",
    "Licensing standout clips",
  ],
};

export default function AboutPage() {
  return (
    <div>
      {/* Header */}
      <section className="pt-16 pb-16 sm:pt-24 sm:pb-20 border-b border-hairline">
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl text-center space-y-5">
          <h1 className="text-[clamp(2.1rem,4.5vw,3.5rem)] font-semibold tracking-tight leading-[1.08]">
            Built for creators who{" "}
            <span className="text-primary">measure</span>
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
            Why guess which moments to clip when audience replay behavior already
            shows what holds attention?
          </p>
        </div>
      </section>

      {/* What / Who / Why */}
      <section className="py-16 sm:py-24">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-hairline border border-hairline rounded-xl overflow-hidden max-w-5xl mx-auto">
            {whatWhyWho.map((section) => (
              <div key={section.title} className="bg-card p-7 sm:p-8 space-y-5">
                <div className="space-y-1.5">
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {section.number}
                  </span>
                  <h2 className="text-lg font-semibold text-foreground">
                    {section.title}
                  </h2>
                </div>
                <ul className="space-y-2.5">
                  {section.items.map((item) => (
                    <li
                      key={item}
                      className="text-sm text-muted-foreground leading-relaxed"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Story chapters */}
      <section className="py-16 sm:py-24 border-t border-hairline bg-surface/25">
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl">
          <div className="divide-y divide-hairline">
            {storySections.map((section) => (
              <div
                key={section.label}
                className="py-8 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-8"
              >
                <h2 className="sm:col-span-4 text-base font-semibold text-foreground">
                  {section.label}
                </h2>
                <p className="sm:col-span-8 text-sm sm:text-base text-muted-foreground leading-relaxed">
                  {section.text}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Creator monetization reference */}
      <section className="py-16 sm:py-24 border-t border-hairline">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl space-y-10">
          <div className="max-w-xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              Short-form monetization landscape
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Typical benchmark ranges across major short-form platforms and
              creator tiers.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-xl border border-hairline bg-card p-6 space-y-4">
              <h3 className="text-base font-semibold text-foreground pb-3 border-b border-hairline">
                Platform RPMs
              </h3>
              <div className="space-y-3">
                {monetizationData.platforms.map((platform) => (
                  <div key={platform.name} className="space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="text-muted-foreground">{platform.name}</span>
                      <span className="font-mono text-xs tabular-nums font-medium text-foreground">
                        {platform.rpm}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground/80">{platform.unit}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-card p-6 space-y-4">
              <h3 className="text-base font-semibold text-foreground pb-3 border-b border-hairline">
                Sponsorship rates
              </h3>
              <div className="space-y-3">
                {monetizationData.sponsorships.map((sponsor) => (
                  <div
                    key={sponsor.tier}
                    className="flex items-baseline justify-between gap-2 text-sm"
                  >
                    <span className="text-muted-foreground">{sponsor.tier}</span>
                    <span className="font-mono text-xs tabular-nums font-medium text-foreground">
                      {sponsor.rate}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-card p-6 space-y-4">
              <h3 className="text-base font-semibold text-foreground pb-3 border-b border-hairline">
                Revenue streams
              </h3>
              <ul className="space-y-2.5">
                {monetizationData.streams.map((stream) => (
                  <li key={stream} className="text-sm text-muted-foreground leading-relaxed">
                    {stream}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 sm:py-24 border-t border-hairline bg-surface/30">
        <div className="container mx-auto px-4 sm:px-6 text-center max-w-xl space-y-5">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Ready to clip with data?
          </h2>
          <p className="text-sm sm:text-base text-muted-foreground">
            Create an account and turn audience replay peaks into vertical clips.
          </p>
          <Button asChild size="lg" className="group">
            <Link href="/login">
              Get started free
              <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
