import * as fs from "node:fs";
import * as path from "node:path";

const WEB_ROOT = path.resolve(__dirname, "../..");
const SRC_ROOT = path.join(WEB_ROOT, "src");

function walk(dir: string, extensions: RegExp): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full === path.join(SRC_ROOT, "__tests__")) return [];
      return walk(full, extensions);
    }
    return extensions.test(entry.name) ? [full] : [];
  });
}

const sourceFiles = walk(SRC_ROOT, /\.(ts|tsx)$/);

// Centering overlays pair a physical `left-1/2` with `-translate-x-1/2`; this
// pair is direction-neutral and intentionally exempt from logical-property
// enforcement.
function isCenteringPhysicallyNeutral(line: string): boolean {
  return line.includes("left-1/2") && line.includes("-translate-x-1/2");
}

const LEGACY_CLASS_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "editorial-header", pattern: /\beditorial-header\b/ },
  { name: "dots-bg", pattern: /\bdots-bg\b/ },
  { name: "glass-nav", pattern: /\bglass-nav\b/ },
  { name: "glass-card", pattern: /\bglass-card\b/ },
  { name: "grid-section", pattern: /\bgrid-section\b/ },
  { name: "glow-*", pattern: /\bglow-[a-z]/ },
  { name: "gradient-text", pattern: /\bgradient-text/ },
  { name: "bento-grid", pattern: /\bbento-(?:grid|featured)\b/ },
  { name: "floating-icon", pattern: /\bfloating-icon\b/ },
  { name: "timeline-* aliases", pattern: /\b(?:bg|text|border)-timeline-/ },
];

const PHYSICAL_PATTERN =
  /(^|[\s"'`])-?(?:ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|text-left|text-right)-/;
const PHYSICAL_STANDALONE_PATTERN =
  /(^|[\s"'`])(?:border-l|border-r|rounded-l|rounded-r|text-left|text-right)(?=[\s"'`+]|$)/;

const TINY_TEXT_PATTERN = /text-\[(?:[0-9]|10)px\]/;

describe("design system lint (Replay Heat v2)", () => {
  it("contains no legacy classes or timeline colour aliases", () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        for (const { name, pattern } of LEGACY_CLASS_PATTERNS) {
          if (pattern.test(line)) {
            violations.push(`${path.relative(WEB_ROOT, file)}:${index + 1} uses ${name}`);
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it("uses logical properties instead of physical left/right utilities", () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (isCenteringPhysicallyNeutral(line)) return;
        if (PHYSICAL_PATTERN.test(line) || PHYSICAL_STANDALONE_PATTERN.test(line)) {
          violations.push(`${path.relative(WEB_ROOT, file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it("never uses arbitrary text smaller than 11px", () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (TINY_TEXT_PATTERN.test(line)) {
          violations.push(`${path.relative(WEB_ROOT, file)}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it("defines the Replay Heat v2 tokens and CSS primitives", () => {
    const css = fs.readFileSync(path.join(SRC_ROOT, "app", "globals.css"), "utf8");
    const required = [
      "--font-display: var(--font-sans)",
      "--radius-xs: 0.375rem",
      "--radius-phone: 2.25rem",
      "--shadow-e1:",
      "--shadow-e2:",
      "--shadow-e3:",
      "--motion-fast: 120ms",
      "--motion-base: 200ms",
      "--motion-slow: 320ms",
      "--motion-signature: 1100ms",
      "--ease-standard:",
      "--ease-emphasized:",
      "--color-hero-bg:",
      "--color-hero-fg:",
      "--color-hero-muted:",
      "--color-overlay:",
      "--color-selection:",
      "--color-scrim-video:",
      "--color-heat-chip-1:",
      "--color-heat-chip-2:",
      "--color-stage-understand:",
      "--color-stage-discover:",
      "--color-stage-compose:",
      "--color-stage-deliver:",
      ".text-display-hero",
      ".skeleton-shimmer",
      ".scroll-reveal",
    ];
    for (const token of required) {
      expect({ token, present: css.includes(token) }).toEqual({ token, present: true });
    }
    expect(css).toContain(":lang(ar) .text-display-hero");
    expect(css).toContain("translateY(12px)");
    expect(css).toContain("240ms");
  });

  it("removes legacy CSS selectors, keyframes and timeline tokens", () => {
    const css = fs.readFileSync(path.join(SRC_ROOT, "app", "globals.css"), "utf8");
    const removed = [
      "--color-timeline-",
      ".dots-bg",
      ".glass-nav",
      ".glass-card",
      ".grid-section",
      ".glow-",
      ".gradient-text",
      ".bento-grid",
      ".floating-icon",
      "@keyframes float",
      "@keyframes icon-orbit",
      "@keyframes hero-orbit",
      "@keyframes pulse-glow",
      "@keyframes micro-float",
      "@keyframes shape-reveal",
      "editorial-header",
    ];
    expect(removed.filter((needle) => css.includes(needle))).toEqual([]);
  });
});
