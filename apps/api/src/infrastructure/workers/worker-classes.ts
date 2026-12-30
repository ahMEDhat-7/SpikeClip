import { QueueName, type QueueNameValue } from "@spikeclip/shared";

/**
 * B8 — worker workload classes (ARCHITECTURE.md §4, PRD §12 scalability).
 *
 * Every queue maps to exactly one workload class, and every worker
 * constructor maps to exactly one class (invariant-checked by unit test).
 * A deployment picks which classes this process runs via `WORKER_CLASSES`,
 * so CPU/GPU-heavy FFmpeg rendering can live in dedicated containers that
 * never share an event loop with lightweight acquisition, ASR or packaging
 * jobs — real isolation, not just BullMQ concurrency numbers.
 *
 * Concurrency within a class stays per-worker and env-tunable
 * (see `concurrencyEnvVars` below); the class decides *where* a worker
 * runs, the env var decides *how many* run there.
 */

export const WORKER_CLASSES = ["network", "compute", "render", "package", "maintenance"] as const;
export type WorkerClass = (typeof WORKER_CLASSES)[number];

/** Stable worker keys — the switchboard between classes and constructors. */
export type WorkerKey =
  | "heatmap"
  | "source"
  | "contentUnderstanding"
  | "pipeline"
  | "clip"
  | "sceneGeneration"
  | "render"
  | "exportPackage"
  | "projectExport"
  | "retention"
  | "outboxRelay";

export interface WorkerClassProfile {
  readonly name: WorkerClass;
  /** Resource profile from ARCHITECTURE.md §4. */
  readonly profile: string;
  /** Queues this class consumes. */
  readonly queues: readonly QueueNameValue[];
  /** Worker keys this class starts. */
  readonly workers: readonly WorkerKey[];
  /** Env vars that tune in-process concurrency for these workers. */
  readonly concurrencyEnvVars: readonly string[];
}

/**
 * Class assignment rationale:
 * - network: pulls calls official metadata/analytics providers, processes authorized uploads and runs ASR.
 * - compute: CPU/disk media work that is not the render lane (legacy clip
 *   export via FFmpeg, scene generation).
 * - render: the dedicated RenderJob lane (OD-4, in-process concurrency 1).
 * - package: builds archives and moves bytes to storage (no FFmpeg).
 */
export const WORKER_CLASS_PROFILES: Record<WorkerClass, WorkerClassProfile> = {
  network: {
    name: "network",
    profile: "network and storage bound (acquisition / AI orchestration)",
    // `pipeline` is the S-B stage orchestrator: its stages pull remote media
    // (authorized media) and call ASR — the same resource profile as `source`.
    queues: [QueueName.SOURCE, QueueName.ANALYSIS, QueueName.CONTENT_UNDERSTANDING, QueueName.PIPELINE],
    workers: ["source", "heatmap", "contentUnderstanding", "pipeline"],
    concurrencyEnvVars: [
      "SOURCE_WORKER_CONCURRENCY",
      "HEATMAP_WORKER_CONCURRENCY",
      "CONTENT_WORKER_CONCURRENCY",
      "PIPELINE_WORKER_CONCURRENCY",
    ],
  },
  compute: {
    name: "compute",
    profile: "CPU and disk bound (preparation)",
    queues: [QueueName.EXPORT, QueueName.SCENE_GENERATION],
    workers: ["clip", "sceneGeneration"],
    concurrencyEnvVars: ["CLIP_WORKER_CONCURRENCY", "SCENE_WORKER_CONCURRENCY"],
  },
  render: {
    name: "render",
    profile: "CPU/GPU/disk bound (render lane, OD-4 concurrency fixed at 1)",
    queues: [QueueName.RENDER],
    workers: ["render"],
    // None: render in-process concurrency is fixed at 1 (OD-4/TECH-09); the
    // cross-replica bound is the database slot, not an env knob.
    concurrencyEnvVars: [],
  },
  maintenance: {
    name: "maintenance",
    profile: "durable dispatch and reconciliation (no media execution)",
    queues: [],
    workers: ["outboxRelay"],
    concurrencyEnvVars: [],
  },
  package: {
    name: "package",
    profile: "disk and storage bound (packaging)",
    queues: [QueueName.EXPORT_PACKAGE, QueueName.PROJECT_EXPORT, QueueName.RETENTION],
    workers: ["exportPackage", "projectExport", "retention"],
    // export-package is fixed at 1 concurrency by design; project-export is tunable.
    // retention is a once-a-day sequential purge — concurrency 1 by design (no env).
    concurrencyEnvVars: ["PROJECT_EXPORT_WORKER_CONCURRENCY"],
  },
};

export function isWorkerClass(value: unknown): value is WorkerClass {
  return typeof value === "string" && (WORKER_CLASSES as readonly string[]).includes(value);
}

/** Every class — the default when `WORKER_CLASSES` is unset or empty. */
export function allWorkerClasses(): WorkerClass[] {
  return [...WORKER_CLASSES];
}

/**
 * Parse the `WORKER_CLASSES` env selection.
 *
 * - unset / empty → all classes (current behavior, nothing changes on upgrade)
 * - `none` → no workers at all (dedicated API process)
 * - comma list of classes and/or `all`
 *
 * Throws on unknown tokens: a typo silently disabling half the workers in
 * production is exactly the failure this switch exists to prevent.
 */
export function parseWorkerClasses(raw: string | undefined): WorkerClass[] {
  if (raw === undefined || raw.trim() === "") return allWorkerClasses();

  const parts = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

  if (parts.length === 0) return allWorkerClasses();

  if (parts.includes("none")) {
    if (parts.length > 1) {
      throw new Error(
        `WORKER_CLASSES: "none" cannot be combined with other values (got "${raw}")`,
      );
    }
    return [];
  }

  const selected = new Set<WorkerClass>();
  for (const part of parts) {
    if (part === "all") {
      for (const cls of WORKER_CLASSES) selected.add(cls);
      continue;
    }
    if (!isWorkerClass(part)) {
      throw new Error(
        `WORKER_CLASSES: unknown class "${part}" (expected one of ${WORKER_CLASSES.join(", ")}, "all", or "none")`,
      );
    }
    selected.add(part);
  }
  // Canonical order regardless of how the operator wrote the list.
  return WORKER_CLASSES.filter((cls) => selected.has(cls));
}

/** Union of every queue the selected classes consume. */
export function queuesForClasses(classes: readonly WorkerClass[]): Set<QueueNameValue> {
  const queues = new Set<QueueNameValue>();
  for (const cls of classes) {
    for (const queue of WORKER_CLASS_PROFILES[cls].queues) queues.add(queue);
  }
  return queues;
}


/**
 * Parse a worker concurrency setting with a conservative hard ceiling.
 * Invalid operator input fails startup instead of silently creating an
 * unbounded worker pool that can exhaust a small staging/production host.
 */
export function parseWorkerConcurrency(
  raw: string | undefined,
  fallback: number,
  maximum = 8,
): number {
  if (!Number.isSafeInteger(fallback) || fallback < 1 || fallback > maximum) {
    throw new Error("Worker concurrency fallback must be within the configured maximum.");
  }
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`Worker concurrency must be an integer between 1 and ${maximum}.`);
  }
  return parsed;
}
