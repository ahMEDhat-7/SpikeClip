import Link from "next/link";
import { Button } from "@/components/ui/button";
import { HeroVisual } from "@/presentation/components/features/HeroVisual";
import { SocialProofBar } from "@/presentation/components/features/SocialProofBar";
import { ProblemSection } from "@/presentation/components/features/ProblemSection";
import { FAQ } from "@/presentation/components/features/FAQ";
import { ArrowRight } from "lucide-react";
import { LANDING_FEATURES } from "@/presentation/constants/features";

const stats = [
  { value: "3–60s", label: "Flexible clip length" },
  { value: "9:16", label: "Native vertical export" },
  { value: "< 10s", label: "Heatmap extraction" },
  { value: "RTL + EN", label: "Bilingual caption engine" },
];

const workflowSteps = [
  {
    num: "01",
    title: "Paste a URL",
    desc: "Drop in any YouTube link. We validate the source and confirm processing rights.",
  },
  {
    num: "02",
    title: "Extract heatmap",
    desc: "Per-second viewer replay scores are fetched directly from YouTube engagement data.",
  },
  {
    num: "03",
    title: "Detect scenes",
    desc: "Gap-tolerant spike merging groups peak moments into scored, natural cuts.",
  },
  {
    num: "04",
    title: "Select highlights",
    desc: "Inspect scenes ranked by replay intensity and adjust in/out points precisely.",
  },
  {
    num: "05",
    title: "Refine captions",
    desc: "Edit bilingual Arabic RTL and English cues, reframing crops, and styling.",
  },
  {
    num: "06",
    title: "Export clips",
    desc: "Render crisp vertical 9:16 videos prepared for Shorts, TikTok, and Reels.",
  },
];

const pipelineStages = [
  {
    stage: "01",
    label: "Analyze",
    desc: "Heatmap extracted · 6 candidate scenes found",
    progress: "100%",
    barClass: "bg-foreground/70",
  },
  {
    stage: "02",
    label: "Select",
    desc: "3 scenes queued · 1:46 total runtime",
    progress: "100%",
    barClass: "bg-foreground/55",
  },
  {
    stage: "03",
    label: "Edit",
    desc: "Captions, crop frame, and timing locked",
    progress: "100%",
    barClass: "bg-foreground/40",
  },
  {
    stage: "04",
    label: "Export",
    desc: "Rendering 9:16 vertical deliverables",
    progress: "78%",
    barClass: "bg-foreground/30",
  },
];

export default function HomePage() {
  return (
    <div>
      {/* Hero */}
      <section className="pt-16 pb-20 sm:pt-24 sm:pb-28">
        <div className="container mx-auto px-4 sm:px-6 space-y-12 sm:space-y-14">
          <div className="flex flex-col items-center text-center max-w-3xl mx-auto space-y-6">
            <h1 className="text-[clamp(2.35rem,5vw,4rem)] font-semibold tracking-tight leading-[1.06] text-foreground">
              Find what viewers{" "}
              <span className="text-primary">actually rewatch</span>
            </h1>
            <p className="text-base sm:text-lg text-muted-foreground max-w-xl leading-relaxed">
              SpikeClip reads real YouTube replay heatmaps to surface peak moments
              and reformat them into sharp vertical clips—without guesswork.
            </p>
            <div className="flex flex-col sm:flex-row items-center gap-3 pt-1 w-full sm:w-auto">
              <Button asChild size="lg" className="w-full sm:w-auto group">
                <Link href="/login">
                  Start for free
                  <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="w-full sm:w-auto"
              >
                <a href="#workflow">How it works</a>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Free tier includes 3 analyses per month · No credit card required
            </p>
          </div>

          <HeroVisual />
        </div>
      </section>

      {/* Platforms */}
      <SocialProofBar />

      {/* Problem */}
      <ProblemSection />

      {/* Key Metrics */}
      <section className="border-y border-hairline bg-surface/35">
        <div className="container mx-auto px-4 sm:px-6">
          <div
            className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-hairline border-x border-hairline"
            aria-label="Product specifications"
          >
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="bg-background px-5 py-8 sm:py-10 text-center space-y-1.5"
              >
                <div className="text-2xl sm:text-3xl font-mono font-semibold tabular-nums text-foreground">
                  {stat.value}
                </div>
                <div className="text-xs sm:text-sm text-muted-foreground">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow Grid */}
      <section id="workflow" className="py-20 sm:py-24 scroll-mt-20">
        <div className="container mx-auto px-4 sm:px-6 space-y-12">
          <div className="max-w-xl space-y-3">
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight">
              From URL to publishable clip
            </h2>
            <p className="text-base text-muted-foreground leading-relaxed">
              A structured six-step pipeline designed for repeatable output.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-hairline border border-hairline rounded-xl overflow-hidden">
            {workflowSteps.map((step) => (
              <div
                key={step.num}
                className="bg-card p-6 sm:p-8 flex flex-col justify-between gap-5 transition-colors hover:bg-surface/40"
              >
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {step.num}
                </span>
                <div className="space-y-2">
                  <h3 className="text-base font-semibold text-foreground">
                    {step.title}
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {step.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities Bento */}
      <section className="py-20 sm:py-24 border-t border-hairline bg-surface/25">
        <div className="container mx-auto px-4 sm:px-6 space-y-12">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight">
              Built for creators who value signal over noise
            </h2>
            <p className="text-base text-muted-foreground leading-relaxed">
              Every tool inside SpikeClip centers on verified audience retention
              and fast vertical finishing.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {LANDING_FEATURES.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className={`bg-card p-6 sm:p-8 flex flex-col gap-4 transition-colors hover:bg-surface/40 ${
                    index === 0 ? "md:col-span-2" : ""
                  }`}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-hairline bg-surface text-foreground">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-lg font-semibold text-foreground">
                      {feature.title}
                    </h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {feature.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pipeline Preview Split */}
      <section className="py-20 sm:py-24 border-t border-hairline">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-5 space-y-6">
              <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-tight">
                One calm workspace for analysis, editing, and export
              </h2>
              <p className="text-base text-muted-foreground leading-relaxed">
                Move smoothly from replay analysis into crop framing, bilingual
                caption editing, and versioned exports without leaving your
                project.
              </p>
              <div>
                <Button asChild size="lg" className="group">
                  <Link href="/login">
                    Open SpikeClip
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                </Button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="rounded-xl border border-hairline bg-card p-5 sm:p-7 space-y-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground pb-3 border-b border-hairline">
                  <span className="font-medium text-foreground">Pipeline run</span>
                  <span className="font-mono tabular-nums">4 stages</span>
                </div>
                <div className="space-y-4">
                  {pipelineStages.map((item) => (
                    <div key={item.stage} className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <div className="flex items-baseline gap-2.5">
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">
                            {item.stage}
                          </span>
                          <span className="font-medium text-foreground">
                            {item.label}
                          </span>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {item.desc}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                        <div
                          className={`h-full rounded-full ${item.barClass}`}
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

      {/* FAQ */}
      <FAQ />

      {/* Final CTA */}
      <section className="py-20 sm:py-28 border-t border-hairline bg-surface/30">
        <div className="container mx-auto px-4 sm:px-6 text-center space-y-6 max-w-2xl">
          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight">
            Clip moments backed by real attention
          </h2>
          <p className="text-base text-muted-foreground leading-relaxed">
            Start with 3 free heatmap analyses per month. No credit card required.
          </p>
          <div>
            <Button asChild size="xl" className="group">
              <Link href="/login">
                Get started free
                <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
