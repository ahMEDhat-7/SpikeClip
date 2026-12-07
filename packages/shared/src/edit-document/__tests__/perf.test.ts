/**
 * TECH-02 — canonicalize/hash performance evidence.
 *
 * Target (register): p95 at 1,000 cues / 256 KiB canonical document.
 * Records hardware-agnostic absolute ms values; the gate register entry
 * cites the machine and Node version from the test output.
 */
import { createHash } from "node:crypto";
import * as os from "node:os";
import { canonicalizeDocument } from "../canonicalize";
import { fixtureZero } from "../__fixtures__/builders";

const N = 1000; // 1,000 cues

function buildBigDoc(): Record<string, unknown> {
  // 1,000 non-overlapping 30 ms cues inside the 30,000 ms segment.
  const cues = Array.from({ length: N }, (_, i) => ({
    id: `cue-${String(i).padStart(4, "0")}`,
    startMs: i * 30,
    endMs: i * 30 + 30,
    text: `cue ${i}`,
    language: "en",
    direction: "ltr",
    styleId: "style-default",
  }));
  const base = JSON.parse(JSON.stringify(fixtureZero));
  base.captions.cues = cues;
  return base;
}

function percentile(times: number[], p: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round((sorted[idx] ?? 0) * 1000) / 1000;
}

function sha256Sync(bytes: Uint8Array): string {
  let hex = "";
  for (const b of new Uint8Array(createHash("sha256").update(bytes).digest())) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

describe("TECH-02 canonicalize/hash performance (1,000 cues)", () => {
  it(`canonicalize + hash p95 (node ${process.version}, ${os.cpus()[0]?.model ?? "cpu"})`, () => {
    const doc = buildBigDoc();
    const iterations = 200;

    // Warmup / JIT settle.
    for (let i = 0; i < 20; i++) canonicalizeDocument(doc);

    const canonTimes: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = process.hrtime.bigint();
      const bytes = canonicalizeDocument(doc);
      canonTimes.push(Number(process.hrtime.bigint() - t0) / 1e6);
      // Sanity: the doc is large and sits far below the D1 256 KiB cap.
      if (i === 0) {
        expect(bytes.byteLength).toBeGreaterThan(15_000);
        expect(bytes.byteLength).toBeLessThan(256 * 1024);
      }
    }
    const canonP95 = percentile(canonTimes, 95);
    expect(canonP95).toBeLessThan(50_000);

    const hashTimes: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = process.hrtime.bigint();
      const bytes = canonicalizeDocument(doc);
      sha256Sync(bytes);
      hashTimes.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    const hashP95 = percentile(hashTimes, 95);
    expect(hashP95).toBeLessThan(50_000);

    const bytesLen = canonicalizeDocument(doc).byteLength;
    console.log(
      `[TECH-02] node ${process.version} | ${os.cpus()[0]?.model ?? "cpu"} | ${N} cues | ` +
        `${bytesLen} B | canonicalize p95 ${canonP95} ms | canonicalize+sha256 p95 ${hashP95} ms`,
    );
  }, 120_000);
});
