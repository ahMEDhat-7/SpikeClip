/**
 * Bundled caption-font registry (v2.2 §10.3.3, §10.4 / `O10`).
 *
 * Pure module (PROP-01): code-defined data only — no filesystem, network or
 * environment access. The worker resolves the directory on the server side and
 * passes it as `ResolvedAssets.fontsDir`; nothing here ever becomes a path the
 * document can influence (§9.1 rule 6, `CP-21`).
 *
 * **`family` is the libass-resolvable family name, not the marketing name.**
 * libass's `fontsdir` store matches by *exact* family name and the runtime
 * image ships zero fontconfig fonts, so the value must be the name the bundled
 * file actually reports:
 *
 * | key | file | `family` here | `manifest.json` → `family` |
 * |---|---|---|---|
 * | `inter` | `InterVariable.ttf` | **`Inter Variable`** | `Inter` (does NOT resolve) |
 * | `noto-sans-arabic` | `NotoSansArabic.ttf` | `Noto Sans Arabic` | `Noto Sans Arabic` |
 *
 * Using `Inter` renders a **blank caption with exit status 0** (see
 * `SPIKECLIP-IMPLEMENTATION-BLOCKERS.md` BLK-012 and the probe recorded in
 * `TEST-RESULTS.md`). `fc-cache` hides the mismatch through fontconfig fuzzy
 * matching, which is why the manifest's "verified after fc-cache" note does not
 * prove `fontsdir`-only resolution.
 */
import type { CaptionStyle } from "../schema";

/** The closed set of bundled caption fonts (`O10`). */
export type FontFamilyKey = CaptionStyle["fontFamilyKey"];

export interface BundledFont {
  readonly fontFamilyKey: FontFamilyKey;
  /** Exact family name libass resolves through `fontsdir`. */
  readonly family: string;
  /** Bundled file name only — never a directory or absolute path. */
  readonly file: string;
  /** SHA-256 of `file` (lowercase hex). */
  readonly sha256: string;
  /** Writing directions the font covers; used to justify the pairing. */
  readonly directions: readonly ("rtl" | "ltr")[];
  /** Licence identifier. */
  readonly license: "SIL OFL 1.1";
  /** Bundled licence file name. */
  readonly licenseFile: string;
  /** SHA-256 of `licenseFile` (lowercase hex). */
  readonly licenseSha256: string;
}

/**
 * §10.4 registry. Code-defined and immutable: a font change is a new
 * `fontSetSha256`, a new `rendererVersion` and therefore a different render.
 */
export const FONT_REGISTRY = {
  inter: {
    fontFamilyKey: "inter",
    family: "Inter Variable",
    file: "InterVariable.ttf",
    sha256: "4989b125924991b90d05b2d16e0e388c48f7d5bb8b30539bbf9c755278d0ccaf",
    directions: ["ltr"],
    license: "SIL OFL 1.1",
    licenseFile: "Inter-OFL.txt",
    licenseSha256: "262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a",
  },
  "noto-sans-arabic": {
    fontFamilyKey: "noto-sans-arabic",
    family: "Noto Sans Arabic",
    file: "NotoSansArabic.ttf",
    sha256: "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
    directions: ["rtl", "ltr"],
    license: "SIL OFL 1.1",
    licenseFile: "NotoSansArabic-OFL.txt",
    licenseSha256: "07fc70bfeb985cc1a87a8587d0a0c80bab11c86c9dc3fd95b6f0cb332f983e96",
  },
} as const satisfies Readonly<Record<FontFamilyKey, BundledFont>>;

/**
 * `fontSetSha256` from `manifest.json` (TECH-05 component, D-004 algorithm:
 * filenames ascending by codepoint; for each, `sha256(filenameBytes)` then
 * `sha256(fileBytes)`, concatenated). Part of `rendererVersion`.
 */
export const FONT_SET_SHA256 =
  "76e0bf32de9a1be09e40f9df1bbae04c6498868a47a5e3e66039d5fcc00b9476";

/** Bundled file names in a stable order (filename ascending, codepoint sort). */
export const BUNDLED_FONT_FILES: readonly string[] = ["InterVariable.ttf", "NotoSansArabic.ttf"];

/** Raised for a `fontFamilyKey` outside the closed registry. Fail closed. */
export class FontResolutionError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "FontResolutionError";
  }
}

/**
 * Resolve a `fontFamilyKey` to its bundled record.
 *
 * Throws `FontResolutionError` for anything outside the closed set — an
 * unknown key can only reach here from a programming error, because
 * `CaptionStyleSchema` constrains `fontFamilyKey` with `z.enum`.
 */
export function resolveFont(fontFamilyKey: string): BundledFont {
  const font = (FONT_REGISTRY as Readonly<Record<string, BundledFont | undefined>>)[fontFamilyKey];
  if (font === undefined) {
    throw new FontResolutionError("Caption font is not bundled.");
  }
  return font;
}
