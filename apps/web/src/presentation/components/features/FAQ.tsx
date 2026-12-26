"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { PLAN_LIMITS } from "@/lib/plans";

const FAQ_KEYS = ["data", "security", "cancel", "limit", "experience", "platforms", "accuracy", "trial"] as const;

function FAQItem({ question, answer }: { question: string; answer: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const id = question.replace(/\s+/g, "-").toLowerCase();

  return (
    <div className="border-b border-hairline">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="group flex min-h-14 w-full cursor-pointer items-center justify-between gap-4 py-4 text-start"
        aria-expanded={isOpen}
        aria-controls={`faq-${id}`}
      >
        <span className="text-body font-medium text-foreground transition-colors group-hover:text-primary-text">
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
        <div id={`faq-${id}`} className="pb-5 pe-8">
          <p className="text-small text-muted-foreground">{answer}</p>
        </div>
      )}
    </div>
  );
}

export function FAQ() {
  const t = useTranslations("faq");
  const planVars = {
    analyses: PLAN_LIMITS.free.analysesLimit,
    scenes: PLAN_LIMITS.free.scenesLimit,
    clips: PLAN_LIMITS.free.clipsLimit,
  };

  return (
    <section className="border-t border-hairline py-section">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-16">
          <div className="space-y-3 lg:col-span-4">
            <h2 className="text-display-l text-foreground">{t("title")}</h2>
            <p className="text-small text-muted-foreground">{t("subtitle")}</p>
          </div>
          <div className="border-t border-hairline lg:col-span-8">
            {FAQ_KEYS.map((key) => (
              <FAQItem
                key={key}
                question={t(`items.${key}.question`)}
                answer={t(`items.${key}.answer`, planVars)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
