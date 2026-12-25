import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DETAILED_FEATURES } from "@/presentation/constants/features";
import { ArrowRight } from "lucide-react";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Discover how SpikeClip uses real YouTube heatmap data to identify the most-replayed moments and create engaging vertical shorts.",
};

const steps = [
  {
    number: "01",
    title: "Paste YouTube URL",
    description:
      "Drop in any YouTube video link. We validate the URL, confirm processing rights, and fetch heatmap data.",
  },
  {
    number: "02",
    title: "Review Heatmap",
    description:
      "Inspect exact viewer replay spikes mapped clearly along the video timeline.",
  },
  {
    number: "03",
    title: "Select Scenes",
    description:
      "Compare detected scenes ranked by engagement score and refine timing before export.",
  },
  {
    number: "04",
    title: "Export Vertical Clips",
    description:
      "Download 9:16 clips formatted cleanly for YouTube Shorts, TikTok, and Instagram Reels.",
  },
];

export default function FeaturesPage() {
  return (
    <div>
      {/* Header */}
      <section className="pt-16 pb-16 sm:pt-24 sm:pb-20 border-b border-hairline">
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl text-center space-y-5">
          <h1 className="text-[clamp(2.1rem,4.5vw,3.5rem)] font-semibold tracking-tight leading-[1.08]">
            Features built for{" "}
            <span className="text-primary">data-driven</span> creators
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
            Every capability focuses on turning verified audience replay behavior
            into finished vertical clips.
          </p>
        </div>
      </section>

      {/* Feature grid */}
      <section className="py-16 sm:py-24">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-px bg-hairline border border-hairline rounded-xl overflow-hidden">
            {DETAILED_FEATURES.map((feature) => (
              <div
                key={feature.title}
                className="bg-card p-6 sm:p-8 flex flex-col gap-4 transition-colors hover:bg-surface/40"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-hairline bg-surface text-foreground">
                  <feature.icon className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-lg font-semibold text-foreground">
                    {feature.title}
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {feature.description}
                  </p>
                </div>
                <ul className="mt-auto pt-4 border-t border-hairline space-y-2">
                  {feature.details.map((detail) => (
                    <li
                      key={detail}
                      className="text-xs text-muted-foreground leading-relaxed"
                    >
                      {detail}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-16 sm:py-24 border-t border-hairline bg-surface/30">
        <div className="container mx-auto px-4 sm:px-6 space-y-12">
          <div className="max-w-xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              How it works
            </h2>
            <p className="text-sm text-muted-foreground">
              Four focused stages from long-form upload to ready-to-post clips.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {steps.map((step) => (
              <div
                key={step.number}
                className="border-t border-hairline-strong pt-5 space-y-2.5"
              >
                <span className="font-mono text-xs tabular-nums text-primary font-medium">
                  {step.number}
                </span>
                <h3 className="text-base font-semibold text-foreground">
                  {step.title}
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 sm:py-24 border-t border-hairline">
        <div className="container mx-auto px-4 sm:px-6 text-center max-w-2xl space-y-6">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Start analyzing with real data
          </h2>
          <p className="text-sm sm:text-base text-muted-foreground">
            Free tier includes 3 analyses per month. No credit card required.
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
