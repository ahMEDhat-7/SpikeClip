import { fireEvent, render, screen } from "@testing-library/react";
import { Header } from "@/presentation/components/layout/Header";

jest.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light", setTheme: jest.fn() }),
}));

const mockPathname = { current: "/" as string | null };

jest.mock("@/i18n/navigation", () => {
  const ReactLib = require("react") as typeof import("react");
  return {
    Link: ({
      href,
      locale,
      children,
      ...rest
    }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => {
      const localized =
        locale && locale !== "en" ? `/${locale}${href === "/" ? "" : href}` : href;
      return ReactLib.createElement(
        "a",
        { href: localized, ...rest },
        children
      );
    },
    usePathname: () => mockPathname.current,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
    redirect: jest.fn(),
  };
});

jest.mock("@/application/hooks/use-auth", () => ({
  useAuth: () => ({
    user: null,
    isLoading: false,
    logout: jest.fn(),
  }),
}));

import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

function renderHeader(locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en}>
      <Header />
    </NextIntlClientProvider>
  );
}

type ObserverInstance = { callback: IntersectionObserverCallback; elements: Element[] };

describe("Header", () => {
  const originalObserver = globalThis.IntersectionObserver;
  let observers: ObserverInstance[] = [];

  beforeEach(() => {
    mockPathname.current = "/";
    window.history.replaceState({}, "", "/");
    observers = [];
    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "";
      readonly thresholds = [];
      private instance: ObserverInstance;
      constructor(callback: IntersectionObserverCallback) {
        this.instance = { callback, elements: [] };
        observers.push(this.instance);
      }
      observe(element: Element) {
        this.instance.elements.push(element);
        this.instance.callback(
          [{ isIntersecting: true, target: element } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      unobserve() {}
      disconnect() {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    globalThis.IntersectionObserver = MockIntersectionObserver;
  });

  afterEach(() => {
    globalThis.IntersectionObserver = originalObserver;
    document.body.innerHTML = "";
  });

  it("renders logo", () => {
    renderHeader();
    // The brand wordmark is split across two <span>s ("Spike" + "Clip"), so
    // `getByText("SpikeClip")` cannot match a single text node. Assert the
    // logo <img> (alt="SpikeClip") instead.
    expect(screen.getByAltText("SpikeClip")).toBeTruthy();
  });

  it("renders Sign In and Sign Up when not authenticated", () => {
    renderHeader();
    expect(screen.getAllByText("Sign In").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Sign Up").length).toBeGreaterThanOrEqual(1);
  });

  it("renders navigation links", () => {
    renderHeader();
    expect(screen.getAllByText("Features").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Pricing").length).toBeGreaterThanOrEqual(1);
  });

  it("renders theme toggle", () => {
    renderHeader();
    expect(screen.getByRole("button", { name: /toggle theme/i })).toBeTruthy();
  });

  it("renders mobile menu toggle", () => {
    renderHeader();
    expect(screen.getByRole("button", { name: /toggle menu/i })).toBeTruthy();
  });

  it("has a blurred background and hairline-ready state (D1)", () => {
    renderHeader();
    const header = screen.getByRole("banner");
    expect(header.className).toContain("bg-background/80");
    expect(header.className).toContain("backdrop-blur-[16px]");
    expect(header.className).toContain("backdrop-saturate-[1.8]");
    expect(header.className).not.toContain("editorial-header");
    expect(header.getAttribute("data-over-hero")).toBe("false");
  });

  it("turns transparent over a dark hero (data-hero=dark)", () => {
    const hero = document.createElement("section");
    hero.setAttribute("data-hero", "dark");
    document.body.appendChild(hero);

    renderHeader();
    const header = screen.getByRole("banner");
    expect(observers.length).toBeGreaterThan(0);
    expect(header.getAttribute("data-over-hero")).toBe("true");
    expect(header.className).toContain("bg-transparent");
    expect(header.className).toContain("text-hero-fg");
  });

  it("renders the language switcher and keeps path + query when switching", () => {
    mockPathname.current = "/projects/42/editor";
    window.history.replaceState({}, "", "/projects/42/editor?clipId=7");
    renderHeader();

    const button = screen.getByRole("button", { name: "Language" });
    expect(button).toBeTruthy();
    fireEvent.click(button);

    const arabic = screen.getByRole("menuitemradio", { name: /العربية/ });
    expect(arabic.getAttribute("href")).toBe("/ar/projects/42/editor?clipId=7");
    expect(arabic.getAttribute("aria-checked")).toBe("false");

    const english = screen.getByRole("menuitemradio", { name: /English/ });
    expect(english.getAttribute("href")).toBe("/projects/42/editor?clipId=7");
    expect(english.getAttribute("aria-checked")).toBe("true");
  });

  it("renders Arabic navigation in the ar locale", () => {
    renderHeader("ar");
    expect(screen.getAllByText("المزايا").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("الأسعار").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "اللغة" })).toBeTruthy();
  });
});
