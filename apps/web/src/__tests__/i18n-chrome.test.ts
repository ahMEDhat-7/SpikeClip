import * as fs from "node:fs";
import * as path from "node:path";

const WEB_ROOT = path.resolve(__dirname, "../..");
const COMPONENTS = path.join(WEB_ROOT, "src", "presentation", "components", "layout");

function read(name: string): string {
  return fs.readFileSync(path.join(COMPONENTS, name), "utf8");
}

describe("localized shared chrome (§6.10)", () => {
  it("routes chrome links through the locale-aware navigation helper", () => {
    for (const file of ["Header.tsx", "Footer.tsx", "LocaleSwitcher.tsx", "SiteChrome.tsx"]) {
      const source = read(file);
      expect(source).not.toMatch(/from "next\/link"/);
      expect(source).not.toMatch(/from "next\/navigation"/);
      expect(source).toContain("@/i18n/navigation");
    }
  });

  it("uses translations for chrome UI copy and accessible names", () => {
    for (const file of ["Header.tsx", "Footer.tsx", "LocaleSwitcher.tsx"]) {
      const source = read(file);
      expect(source).toContain("useTranslations");
      // No hardcoded literal aria-label attributes (translated only).
      expect(source).not.toMatch(/aria-label="/);
    }
  });

  it("wires the next-intl routing and proxy foundation", () => {
    const routing = fs.readFileSync(path.join(WEB_ROOT, "src", "i18n", "routing.ts"), "utf8");
    expect(routing).toContain('locales = ["en", "ar"]');
    expect(routing).toContain('defaultLocale: "en"');
    expect(routing).toContain('localePrefix: "as-needed"');

    const proxy = fs.readFileSync(path.join(WEB_ROOT, "src", "proxy.ts"), "utf8");
    expect(proxy).toContain("createMiddleware(routing)");
    expect(proxy).toContain("buildLoginRedirectPath");

    const layout = fs.readFileSync(
      path.join(WEB_ROOT, "src", "app", "[locale]", "layout.tsx"),
      "utf8",
    );
    expect(layout).toContain("<html");
    expect(layout).toContain("lang={locale}");
    expect(layout).toContain("dir={dir}");
    expect(layout).toContain("NextIntlClientProvider");
    expect(layout).toContain("alternates");
  });
});
