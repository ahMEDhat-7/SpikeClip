"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

const faqs = [
  {
    question: "What data does SpikeClip use?",
    answer:
      "SpikeClip extracts YouTube heatmap replay data—the engagement signal collected directly from viewers. Every detected spike reflects real audience attention rather than guesswork.",
  },
  {
    question: "Is my data secure?",
    answer:
      "Source media and generated assets remain private to your workspace, and access is enforced per user and organization. Only the videos you confirm rights to process are analyzed.",
  },
  {
    question: "Can I cancel anytime?",
    answer:
      "Yes. There are no long-term contracts. You can upgrade, downgrade, or cancel your subscription at any time from account settings.",
  },
  {
    question: "What happens when I exceed my usage limit?",
    answer:
      "Free tier accounts can upgrade to Pro for unlimited analyses, or wait for the monthly quota to reset. You will be notified before reaching your limit.",
  },
  {
    question: "Do I need video editing experience?",
    answer:
      "No. Paste a YouTube URL, review the highest-engagement scenes ranked by replay intensity, refine captions if desired, and export 9:16 vertical clips.",
  },
  {
    question: "Which platforms are supported?",
    answer:
      "Exports are formatted in 9:16 vertical aspect ratio optimized for YouTube Shorts, TikTok, and Instagram Reels, with Arabic RTL and English caption support.",
  },
  {
    question: "How accurate is spike detection?",
    answer:
      "Our merging algorithm clusters high-engagement replay moments with configurable intensity thresholds and gap tolerance to produce naturally bounded scenes.",
  },
  {
    question: "Can I try before upgrading?",
    answer:
      "Yes. The Free plan includes 3 heatmap analyses per month, up to 3 scenes per video, and 2 clip exports with no credit card required.",
  },
];

function FAQItem({ question, answer }: { question: string; answer: string }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="border-b border-hairline">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between py-5 text-start gap-4 cursor-pointer group"
        aria-expanded={isOpen}
      >
        <span className="text-sm sm:text-base font-medium text-foreground group-hover:text-primary transition-colors">
          {question}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 ${
            isOpen ? "rotate-180 text-foreground" : ""
          }`}
          aria-hidden="true"
        />
      </button>
      {isOpen && (
        <div className="pb-5 pe-8">
          <p className="text-sm text-muted-foreground leading-relaxed">{answer}</p>
        </div>
      )}
    </div>
  );
}

export function FAQ() {
  return (
    <section className="py-20 sm:py-24 border-t border-hairline">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 max-w-5xl mx-auto">
          <div className="lg:col-span-4 space-y-3">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              Common questions
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Clear answers about replay data, editing workflows, and plans.
            </p>
          </div>
          <div className="lg:col-span-8 border-t border-hairline">
            {faqs.map((faq) => (
              <FAQItem key={faq.question} {...faq} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
