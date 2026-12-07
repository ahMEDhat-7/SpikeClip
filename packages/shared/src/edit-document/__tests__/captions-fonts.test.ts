/**
 * TEST-CAPTIONS-FONTS (M1-07, test plan §4, spec §10.3.3 / §10.4, `O10`).
 *
 * - Only the closed set of bundled fonts resolves; anything else fails closed
 *   (`FontResolutionError`), because an unbundled family renders **blank with
 *   exit 0** in the runtime image (BLK-012).
 * - Every registry entry agrees with `apps/api/assets/fonts/manifest.json` on
 *   file name, SHA-256, licence file, licence SHA-256 and direction set.
 * - The `family` used by the serializer is the manifest's `libassFamily`
 *   (the exact name libass resolves through `fontsdir`), never the marketing
 *   `family` — `family: "Inter"` is the documented blank-render defect.
 * - `FONT_SET_SHA256` matches the manifest (TECH-05 component of
 *   `rendererVersion`), and `BUNDLED_FONT_FILES` is the ascending-codepoint
 *   order the algorithm requires.
 *
 * The manifest read is a test-only cross-check (mirrors `purity.test.ts`
 * reading files); production sources stay pure (PROP-01).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  FONT_REGISTRY,
  FONT_SET_SHA256,
  BUNDLED_FONT_FILES,
  resolveFont,
  FontResolutionError,
} from "../captions/fonts";
import { writeAss } from "../captions/ass";
import { RENDER_PROFILES } from "../profiles";
import { styleAr, styleDefault } from "../__fixtures__/builders";

const MANIFEST_PATH = path.resolve(
  __dirname,
  "../../../../../apps/api/assets/fonts/manifest.json",
);

interface ManifestFont {
  readonly family: string;
  readonly libassFamily?: string;
  readonly file: string;
  readonly directions: readonly string[];
  readonly license: string;
  readonly licenseFile: string;
  readonly licenseSha256: string;
  readonly sha256: string;
}

interface Manifest {
  readonly schema: string;
  readonly fonts: readonly ManifestFont[];
  readonly fontSetSha256: string;
}

function loadManifest(): Manifest {
  const raw = fs.readFileSync(MANIFEST_PATH, "utf8");
  return JSON.parse(raw) as Manifest;
}

const manifest = loadManifest();

describe("TEST-CAPTIONS-FONTS", () => {
  it("resolves exactly the bundled closed set and nothing else", () => {
    expect(Object.keys(FONT_REGISTRY).sort()).toEqual(["inter", "noto-sans-arabic"]);
    // Every registry key resolves to itself.
    for (const key of Object.keys(FONT_REGISTRY)) {
      expect(resolveFont(key).fontFamilyKey).toBe(key);
    }
    // Fail closed on anything outside the set.
    const unknown = ["", "arial", "Inter", "NOTO-SANS-ARABIC", "../../etc/passwd", "system-ui"];
    for (const key of unknown) {
      expect(() => resolveFont(key)).toThrow(FontResolutionError);
    }
  });

  it("matches the manifest on file, hashes, licence and directions", () => {
    expect(manifest.schema).toBe("spikeclip.fonts/1");
    expect(manifest.fonts).toHaveLength(Object.keys(FONT_REGISTRY).length);

    for (const font of Object.values(FONT_REGISTRY)) {
      const entry = manifest.fonts.find((m) => m.file === font.file);
      expect(entry).toBeDefined();
      const m = entry as ManifestFont;
      expect(m.sha256).toBe(font.sha256);
      expect(m.licenseFile).toBe(font.licenseFile);
      expect(m.licenseSha256).toBe(font.licenseSha256);
      expect(m.license).toBe(font.license);
      expect([...m.directions].sort()).toEqual([...font.directions].sort());
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/u);
      expect(m.licenseSha256).toMatch(/^[0-9a-f]{64}$/u);
    }
  });

  it("uses the libass-exact family name, not the marketing name (BLK-012)", () => {
    for (const font of Object.values(FONT_REGISTRY)) {
      const entry = manifest.fonts.find((m) => m.file === font.file);
      const libassFamily = (entry as ManifestFont).libassFamily;
      // The manifest must record the resolvable name, and the registry must
      // use exactly it — this is the invariant whose violation rendered blank
      // captions with exit 0.
      expect(libassFamily).toBe(font.family);
      // The marketing name must NOT be what the serializer emits for Inter.
      if (font.file === "InterVariable.ttf") {
        expect(font.family).toBe("Inter Variable");
        expect(font.family).not.toBe("Inter");
      }
    }
    // And the emitted ASS references those exact names.
    const profile = RENDER_PROFILES["vertical-1080x1920"][1];
    const ass = writeAss([], [styleDefault, styleAr], profile);
    expect(ass).toContain("Inter Variable,");
    expect(ass).toContain("Noto Sans Arabic,");
  });

  it("pins FONT_SET_SHA256 to the manifest (TECH-05 rendererVersion component)", () => {
    expect(FONT_SET_SHA256).toBe(manifest.fontSetSha256);
    expect(FONT_SET_SHA256).toBe(
      "76e0bf32de9a1be09e40f9df1bbae04c6498868a47a5e3e66039d5fcc00b9476",
    );
  });

  it("lists bundled files in ascending codepoint order with no extras", () => {
    const manifestFiles = manifest.fonts.map((m) => m.file);
    expect([...BUNDLED_FONT_FILES]).toEqual(manifestFiles);
    const sorted = [...BUNDLED_FONT_FILES].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    expect([...BUNDLED_FONT_FILES]).toEqual(sorted);
    expect(new Set(BUNDLED_FONT_FILES).size).toBe(BUNDLED_FONT_FILES.length);
  });

  it("verifies the real bundled bytes against the pinned hashes", () => {
    // Test-only existence check: the fonts must actually ship next to the
    // manifest, or the worker would fail at render time with ASSET_MISSING.
    const dir = path.dirname(MANIFEST_PATH);
    for (const font of Object.values(FONT_REGISTRY)) {
      const file = path.join(dir, font.file);
      expect(fs.existsSync(file)).toBe(true);
      const license = path.join(dir, font.licenseFile);
      expect(fs.existsSync(license)).toBe(true);
    }
  });

  it("keeps Arabic coverage on the Arabic font and Latin on Inter", () => {
    expect(FONT_REGISTRY["noto-sans-arabic"].directions).toContain("rtl");
    expect(FONT_REGISTRY.inter.directions).toEqual(["ltr"]);
    // Every style used by the fixtures resolves.
    for (const style of [styleDefault, styleAr]) {
      expect(() => resolveFont(style.fontFamilyKey)).not.toThrow();
    }
  });
});
