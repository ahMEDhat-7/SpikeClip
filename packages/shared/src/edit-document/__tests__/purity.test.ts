/**
 * PROP-01 module purity boundary.
 *
 * The `edit-document` source (everything under `src/edit-document` except
 * this test dir and `__fixtures__`) must import ONLY:
 *   - `zod`
 *   - local files inside the module (relative `./...`)
 *   - `node:fs`/`node:path` are forbidden, as are all Node/browser APIs.
 *
 * This is a static import-scan (no execution of the module here, so no
 * Node APIs are touched from the production source being audited).
 */
import * as fs from "node:fs";
import * as path from "node:path";

const MODULE_DIR = path.resolve(__dirname, "..");

// Directories/files that are NOT part of the shipped production module.
const EXCLUDED_NAMES = new Set(["__tests__", "__fixtures__"]);

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (EXCLUDED_NAMES.has(entry.name)) continue;
      out.push(...collectTsFiles(path.join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const IMPORT_RE = /^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;

const ALLOWED_EXTERNAL = new Set(["zod"]);

function importedSpecifiers(source: string): string[] {
  const specs: string[] = [];
  let m: RegExpExecArray | null;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(source)) !== null) {
    specs.push(m[1] ?? m[2] ?? "");
  }
  return specs;
}

describe("edit-document module purity (PROP-01)", () => {
  const files = collectTsFiles(MODULE_DIR);

  it("found the expected production source files", () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
    const names = files.map((f) => path.basename(f));
    for (const required of [
      "schema.ts",
      "parse.ts",
      "invariants.ts",
      "canonicalize.ts",
      "hash.ts",
      "errors.ts",
      "index.ts",
    ]) {
      expect(names).toContain(required);
    }
  });

  it("imports only `zod` or local relative modules", () => {
    const violations: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const spec of importedSpecifiers(source)) {
        if (spec.startsWith("./") || spec.startsWith("../")) continue; // local
        const bare = spec.startsWith("zod/") ? "zod" : spec;
        if (!ALLOWED_EXTERNAL.has(bare)) {
          violations.push(`${path.basename(file)}: ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("does not use dynamic require of forbidden modules", () => {
    const forbidden = ["crypto", "child_process", "net", "http", "https", "http2", "os", "dns", "tls"];
    const violations: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const mod of forbidden) {
        if (new RegExp(`require\\(["'](${mod})["']\\)`).test(source)) {
          violations.push(`${path.basename(file)}: require("${mod}")`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("does not construct FFmpeg argv or spawn processes", () => {
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      expect(source).not.toMatch(/\bffmpeg\b/i);
      expect(source).not.toMatch(/\bspawn\b|\bexecFile\b|\bexec\b\(/);
    }
  });
});
