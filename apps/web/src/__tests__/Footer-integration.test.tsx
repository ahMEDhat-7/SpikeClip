import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { Footer } from "@/presentation/components/layout/Footer";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

jest.mock("@/i18n/navigation", () => {
  const ReactLib = require("react") as typeof import("react");
  const { useLocale } = require("next-intl") as typeof import("next-intl");
  return {
    Link: ({
      href,
      locale,
      children,
      ...rest
    }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => {
      const current = useLocale();
      const target = locale ?? current;
      const localized =
        target && target !== "en" ? `/${target}${href === "/" ? "" : href}` : href;
      return ReactLib.createElement("a", { href: localized, ...rest }, children);
    },
    usePathname: () => "/",
  };
});

function renderFooter(locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en}>
      <Footer />
    </NextIntlClientProvider>
  );
}

describe("Footer", () => {
  it("renders copyright notice", () => {
    renderFooter();
    const year = new Date().getFullYear();
    expect(screen.getByText(new RegExp(`${year}`))).toBeTruthy();
  });

  it("renders feature link", () => {
    renderFooter();
    expect(screen.getAllByText("Features").length).toBeGreaterThanOrEqual(1);
  });

  it("renders pricing link", () => {
    renderFooter();
    expect(screen.getAllByText("Pricing").length).toBeGreaterThanOrEqual(1);
  });

  it("renders about link", () => {
    renderFooter();
    expect(screen.getAllByText("About").length).toBeGreaterThanOrEqual(1);
  });

  it("renders terms link", () => {
    renderFooter();
    expect(screen.getByText("Terms")).toBeTruthy();
  });

  it("renders privacy link", () => {
    renderFooter();
    expect(screen.getByText("Privacy")).toBeTruthy();
  });

  it("renders logo", () => {
    renderFooter();
    expect(screen.getByText("SpikeClip")).toBeTruthy();
  });

  it("renders Arabic copy and keeps links in the ar locale", () => {
    renderFooter("ar");
    expect(screen.getByText(/جميع الحقوق محفوظة/)).toBeTruthy();
    const features = screen.getByRole("link", { name: "المزايا" });
    expect(features.getAttribute("href")).toBe("/ar/features");
  });
});
