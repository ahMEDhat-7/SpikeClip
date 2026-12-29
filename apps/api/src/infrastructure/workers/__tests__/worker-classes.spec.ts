import { QueueName, type QueueNameValue } from "@spikeclip/shared";
import {
  allWorkerClasses,
  isWorkerClass,
  parseWorkerClasses,
  parseWorkerConcurrency,
  queuesForClasses,
  WORKER_CLASSES,
  WORKER_CLASS_PROFILES,
  type WorkerKey,
} from "../worker-classes";

/**
 * B8 — workload class selection (ARCHITECTURE.md §4).
 *
 * Two properties matter most and are pinned here:
 * 1. a typo in WORKER_CLASSES throws instead of silently disabling workers;
 * 2. every queue and every worker belongs to exactly one class — a new
 *    queue that forgets its class fails the build rather than becoming
 *    unreachable in every deployment topology.
 */

describe("parseWorkerClasses (B8)", () => {
  it("defaults to all classes when unset or blank", () => {
    expect(parseWorkerClasses(undefined)).toEqual([...WORKER_CLASSES]);
    expect(parseWorkerClasses("")).toEqual([...WORKER_CLASSES]);
    expect(parseWorkerClasses("   ")).toEqual([...WORKER_CLASSES]);
    expect(parseWorkerClasses(",,")).toEqual([...WORKER_CLASSES]);
  });

  it("parses `none` as an API-only process", () => {
    expect(parseWorkerClasses("none")).toEqual([]);
    expect(parseWorkerClasses(" NONE ")).toEqual([]);
  });

  it("rejects `none` combined with anything else", () => {
    expect(() => parseWorkerClasses("none,render")).toThrow(/cannot be combined/);
    expect(() => parseWorkerClasses("render,none")).toThrow(/cannot be combined/);
  });

  it("throws on an unknown class and names the bad token", () => {
    expect(() => parseWorkerClasses("render,gpu")).toThrow(/unknown class "gpu"/);
    expect(() => parseWorkerClasses("networkk")).toThrow(/unknown class "networkk"/);
  });

  it("accepts a single class", () => {
    expect(parseWorkerClasses("render")).toEqual(["render"]);
  });

  it("deduplicates and normalizes case, whitespace and ordering", () => {
    expect(parseWorkerClasses("render,render")).toEqual(["render"]);
    expect(parseWorkerClasses(" PACKAGE , network ")).toEqual(["network", "package"]);
    expect(parseWorkerClasses("package,network")).toEqual(["network", "package"]);
  });

  it("expands `all` alongside explicit classes without duplicates", () => {
    expect(parseWorkerClasses("all,render")).toEqual([...WORKER_CLASSES]);
    expect(parseWorkerClasses("all")).toEqual([...WORKER_CLASSES]);
  });

  it("allWorkerClasses returns a fresh copy each call", () => {
    const a = allWorkerClasses();
    a.push("render");
    expect(allWorkerClasses()).toEqual([...WORKER_CLASSES]);
  });
});

describe("class profiles (ARCHITECTURE.md §4)", () => {
  it("assigns every queue to exactly one class", () => {
    const seen = new Map<QueueNameValue, string>();
    for (const cls of WORKER_CLASSES) {
      for (const queue of WORKER_CLASS_PROFILES[cls].queues) {
        expect(seen.has(queue)).toBe(false); // duplicate class claim on a queue
        seen.set(queue, cls);
      }
    }
    const allQueues = Object.values(QueueName);
    expect([...seen.keys()].sort()).toEqual([...allQueues].sort());
  });

  it("assigns every worker key to exactly one class", () => {
    const seen = new Map<WorkerKey, string>();
    for (const cls of WORKER_CLASSES) {
      for (const key of WORKER_CLASS_PROFILES[cls].workers) {
        expect(seen.has(key)).toBe(false); // duplicate class claim on a worker
        seen.set(key, cls);
      }
    }
    // The full switchboard — a new worker must join a class explicitly.
    expect([...seen.keys()].sort()).toEqual(
      [
        "clip",
        "contentUnderstanding",
        "exportPackage",
        "heatmap",
        "pipeline",
        "projectExport",
        "render",
        "retention",
        "outboxRelay",
        "sceneGeneration",
        "source",
      ].sort(),
    );
  });

  it("documents only real concurrency env vars (render is fixed at 1, OD-4)", () => {
    expect(WORKER_CLASS_PROFILES.render.concurrencyEnvVars).toEqual([]);
    // export-package runs at concurrency 1 by design; only project-export is tunable.
    expect(WORKER_CLASS_PROFILES.package.concurrencyEnvVars).toEqual([
      "PROJECT_EXPORT_WORKER_CONCURRENCY",
    ]);
    for (const cls of WORKER_CLASSES) {
      for (const env of WORKER_CLASS_PROFILES[cls].concurrencyEnvVars) {
        expect(env).toMatch(/^[A-Z_]+$/);
      }
    }
  });
});

describe("queuesForClasses", () => {
  it("unions the queues of the selected classes", () => {
    expect([...queuesForClasses(["render", "package"])].sort()).toEqual(
      [QueueName.RENDER, QueueName.EXPORT_PACKAGE, QueueName.PROJECT_EXPORT, QueueName.RETENTION].sort(),
    );
    expect(queuesForClasses([]).size).toBe(0);
    expect(queuesForClasses(allWorkerClasses()).size).toBe(
      Object.values(QueueName).length,
    );
  });
});

describe("isWorkerClass", () => {
  it("narrows only real classes", () => {
    expect(isWorkerClass("render")).toBe(true);
    expect(isWorkerClass("none")).toBe(false);
    expect(isWorkerClass("all")).toBe(false);
    expect(isWorkerClass(42)).toBe(false);
  });
});


describe("parseWorkerConcurrency", () => {
  it("uses a safe default when unset", () => {
    expect(parseWorkerConcurrency(undefined, 2)).toBe(2);
    expect(parseWorkerConcurrency("  ", 3)).toBe(3);
  });

  it("accepts bounded positive integer overrides", () => {
    expect(parseWorkerConcurrency("1", 2)).toBe(1);
    expect(parseWorkerConcurrency("8", 2, 8)).toBe(8);
  });

  it("rejects non-integer, non-positive and excessive overrides", () => {
    for (const value of ["0", "-1", "1.5", "NaN", "9", "999"]) {
      expect(() => parseWorkerConcurrency(value, 2, 8)).toThrow(/between 1 and 8/);
    }
  });

  it("rejects an invalid fallback", () => {
    expect(() => parseWorkerConcurrency(undefined, 0)).toThrow(/fallback/);
    expect(() => parseWorkerConcurrency(undefined, 9, 8)).toThrow(/fallback/);
  });
});
