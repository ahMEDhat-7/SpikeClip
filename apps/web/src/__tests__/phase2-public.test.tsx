import * as fs from "node:fs";
import * as path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import { FAQ } from "@/presentation/components/features/FAQ";
import { HeroHeatCurve } from "@/presentation/components/features/HeroHeatCurve";
import {
  PLAN_LIMITS,
  PLAN_PRICES,
  hasPlanFeature,
  isUnlimited,
} from "@/lib/plans";
import { PLAN_LIMITS as SHARED_LIMITS } from "@spikeclip/shared";

const WEB_ROOT = path.resolve(__dirname, "../..");
const LOCALE_ROOT = path.join(WEB_ROOT, "src", "app", "[locale]");

function read(relative: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relative), "utf8");
}

describe("Phase 2 — public surface refresh", () => {
  it("derives plan limits from shared constants and keeps prices in one module", () => {
    expect(PLAN_LIMITS).toBe(SHARED_LIMITS);
    expect(PLAN_PRICES).toEqual({
      free: { monthly: 0, annual: 0 },
      pro: { monthly: 19, annual: 15 },
      team: { monthly: 49, annual: 39 },
    });
    expect(isUnlimited(PLAN_LIMITS.pro.analysesLimit)).toBe(true);
    expect(isUnlimited(PLAN_LIMITS.free.analysesLimit)).toBe(false);
    expect(hasPlanFeature(PLAN_LIMITS.free.clipsLimit, 2)).toBe(false);
    expect(hasPlanFeature(PLAN_LIMITS.pro.clipsLimit, 100)).toBe(true);
  });

  it("renders the full-bleed heat-curve hero with localized labels", () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <HeroHeatCurve />
      </NextIntlClientProvider>
    );
    expect(
      screen.getByRole("img", { name: /Illustrative audience-retention curve/i })
    ).toBeTruthy();
    expect(screen.getByText(/Source timeline/)).toBeTruthy();
    expect(container.querySelector("path.heat-draw")).toBeTruthy();
    expect(container.innerHTML).toContain("var(--color-heat-4)");
  });

  it("renders the Arabic heat-curve hero", () => {
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <HeroHeatCurve />
      </NextIntlClientProvider>
    );
    expect(screen.getByRole("img", { name: /منحنى توضيحي للاحتفاظ بالجمهور/ })).toBeTruthy();
  });

  it("drives FAQ quota copy from plan limits", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <FAQ />
      </NextIntlClientProvider>
    );
    const question = screen.getByRole("button", {
      name: /Can I try before upgrading/i,
    });
    fireEvent.click(question);
    const answer = screen.getByText(/The Free plan includes 3 discovery analyses/);
    expect(answer.textContent).toContain("up to 3 scenes per video");
    expect(answer.textContent).toContain("2 clip exports");
  });

  it("sets data-hero=dark on the landing hero and omits header padding for it", () => {
    const home = fs.readFileSync(path.join(LOCALE_ROOT, "page.tsx"), "utf8");
    expect(home).toContain('data-hero="dark"');
    expect(home).toContain("HeroHeatCurve");
    expect(home).toContain('getTranslations({ locale, namespace: "home" })');
    expect(home).toContain("PLAN_LIMITS.free.analysesLimit");

    const chrome = read("src/presentation/components/layout/SiteChrome.tsx");
    expect(chrome).toContain('pathname === "/"');
    expect(chrome).toContain("isHome");
  });

  it("ships localized public pages with locale-aware links and metadata", () => {
    const pages = [
      "page.tsx",
      "features/page.tsx",
      "pricing/page.tsx",
      "about/page.tsx",
      "login/page.tsx",
      "privacy/page.tsx",
      "terms/page.tsx",
    ];
    for (const page of pages) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      expect(source).not.toMatch(/from "next\/link"/);
      expect(source).toMatch(/useTranslations|getTranslations/);
    }
    for (const page of [
      "features/page.tsx",
      "pricing/page.tsx",
      "about/page.tsx",
      "privacy/page.tsx",
      "terms/page.tsx",
    ]) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      expect(source).toContain("generateMetadata");
    }
    for (const page of [
      "features/page.tsx",
      "pricing/PricingView.tsx",
      "about/page.tsx",
      "privacy/page.tsx",
      "terms/page.tsx",
    ]) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      if (!page.startsWith("privacy") && !page.startsWith("terms")) {
        expect(source).toContain("@/i18n/navigation");
      }
    }
  });

  it("pricing reads limits and prices from plans.ts instead of copy literals", () => {
    const view = fs.readFileSync(
      path.join(LOCALE_ROOT, "pricing", "PricingView.tsx"),
      "utf8"
    );
    expect(view).toContain('from "@/lib/plans"');
    expect(view).toContain("PLAN_LIMITS");
    expect(view).toContain("PLAN_PRICES");
    expect(view).not.toContain("$19");
    expect(view).not.toContain("$49");
    expect(view).not.toContain("Up to 10 scenes");
  });

  it("points GitHub links at the real repository", () => {
    const footer = read("src/presentation/components/layout/Footer.tsx");
    expect(footer).toContain("https://github.com/ahmedhat-7/SpikeClip");
    expect(footer).not.toContain("https://github.com/ahmedhat/SpikeClip");

    for (const page of ["privacy/page.tsx", "terms/page.tsx"]) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      expect(source).toContain("https://github.com/ahmedhat-7/SpikeClip");
    }
  });

  it("removes the retired animated hero components", () => {
    for (const gone of [
      "src/presentation/components/features/HeroVisual.tsx",
      "src/presentation/components/features/AnimatedHeatmapHero.tsx",
      "src/presentation/components/features/HeatmapWave.tsx",
      "src/presentation/components/features/FloatingIcon.tsx",
      "src/presentation/components/features/GlowOrb.tsx",
      "src/presentation/components/features/ScrollReveal.tsx",
      "src/presentation/components/layout/DotsBackground.tsx",
    ]) {
      expect(fs.existsSync(path.join(WEB_ROOT, gone))).toBe(false);
    }
  });
});
