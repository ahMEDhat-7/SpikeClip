import * as fs from "node:fs";
import * as path from "node:path";

const WEB_ROOT = path.resolve(__dirname, "../..");
const LOCALE_ROOT = path.join(WEB_ROOT, "src", "app", "[locale]");

function exists(relative: string): boolean {
  return fs.existsSync(path.join(WEB_ROOT, relative));
}

function walk(dir: string, extensions: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path.basename(full) === "__tests__") return [];
      return walk(full, extensions);
    }
    return extensions.test(entry.name) ? [full] : [];
  });
}

function readCatalog(locale: "en" | "ar"): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(WEB_ROOT, "messages", `${locale}.json`), "utf8"),
  ) as Record<string, unknown>;
}

function lookup(catalog: Record<string, unknown>, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((current, part) => {
    if (current !== null && typeof current === "object" && part in current) {
      return (current as Record<string, unknown>)[part];
    }
    return undefined;
  }, catalog);
}

describe("Phase 4 — legacy studio retirement and Arabic copy audit", () => {
  it("removes the retired studio, dev preview and legacy component trees", () => {
    const removed = [
      "src/app/[locale]/dev-preview",
      "src/app/[locale]/projects/[projectId]/studio",
      "src/presentation/components/dev-preview",
      "src/presentation/components/studio",
      "src/presentation/components/scenes",
      "src/presentation/components/video",
      "src/presentation/components/heatmap",
      "src/presentation/components/jobs",
      "src/lib/dev-preview-fixtures.ts",
      "src/application/hooks/use-scene-editor.ts",
      "src/__tests__/ActionCard.test.tsx",
      "src/__tests__/CaptionEditor-integration.test.tsx",
      "src/__tests__/caption-rtl.test.tsx",
      "src/__tests__/CompositePreview-integration.test.tsx",
      "src/__tests__/PlatformSelector.test.tsx",
      "src/__tests__/TemplateLibrary-integration.test.tsx",
      "src/__tests__/SceneCard.test.tsx",
      "src/__tests__/SceneCard-integration.test.tsx",
      "src/__tests__/VideoScenePreview-integration.test.tsx",
    ];
    expect(removed.filter(exists)).toEqual([]);
  });

  it("leaves no runtime reference to studio or dev-preview routes", () => {
    const files = walk(path.join(WEB_ROOT, "src"), /\.(ts|tsx)$/);
    const violations = files.flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      const matches = source.match(/dev-preview|presentation\/components\/(?:studio|scenes|video|heatmap)/g);
      return matches ? [`${path.relative(WEB_ROOT, file)}: ${matches[0]}`] : [];
    });
    expect(violations).toEqual([]);
  });

  it("localizes every locale-level error boundary and keeps the global fallback bilingual", () => {
    const boundaries = walk(LOCALE_ROOT, /\.tsx$/).filter((file) => path.basename(file) === "error.tsx");
    expect(boundaries.length).toBeGreaterThanOrEqual(7);
    for (const file of boundaries) {
      const source = fs.readFileSync(file, "utf8");
      expect(source).toContain("useTranslations");
      expect(source).not.toMatch(/\b(?:title|message)="[A-Za-z]/);
    }
    const globalError = fs.readFileSync(path.join(WEB_ROOT, "src", "app", "global-error.tsx"), "utf8");
    expect(globalError).toContain("حدث خطأ ما");
    expect(globalError).toContain("dir: \"rtl\"");
  });

  it("has no hardcoded user-facing ARIA labels, placeholders or titles in app UI", () => {
    const files = [
      ...walk(LOCALE_ROOT, /\.tsx$/),
      ...walk(path.join(WEB_ROOT, "src", "presentation", "components"), /\.tsx$/),
      ...walk(path.join(WEB_ROOT, "src", "components", "ui"), /\.tsx$/),
    ];
    const violations: string[] = [];
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (/\b(?:aria-label|placeholder|title)="[A-Za-z]/.test(line)) {
          violations.push(`${path.relative(WEB_ROOT, file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it("passes a localized close label to every Sheet caller", () => {
    const files = walk(LOCALE_ROOT, /\.tsx$/);
    const sheetCallers = files.filter((file) => fs.readFileSync(file, "utf8").includes("<Sheet"));
    expect(sheetCallers.length).toBeGreaterThanOrEqual(2);
    for (const file of sheetCallers) {
      expect(fs.readFileSync(file, "utf8")).toContain('closeLabel={tCommon("close")}');
    }
  });

  it("keeps the keys surfaced during browser QA in both catalogues", () => {
    const en = readCatalog("en");
    const ar = readCatalog("ar");
    const keys = [
      "common.close",
      "workspace.org.membersCount",
      "workspace.org.nameLabel",
      "workspace.errors.loginTitle",
      "workspace.errors.profileMessage",
      "workspace.errors.projectsTitle",
      "workspace.clip.secondsShort",
    ];
    for (const key of keys) {
      expect({ locale: "en", key, value: lookup(en, key) }).toMatchObject({ locale: "en", key });
      expect(typeof lookup(en, key)).toBe("string");
      expect(typeof lookup(ar, key)).toBe("string");
      expect((lookup(en, key) as string).length).toBeGreaterThan(0);
      expect((lookup(ar, key) as string).length).toBeGreaterThan(0);
    }
  });
});
