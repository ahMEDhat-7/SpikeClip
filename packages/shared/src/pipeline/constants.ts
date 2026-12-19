import { z } from "zod";
import type { ObjectiveProfileName } from "../algorithm/semantic-discovery";

// ─── Pipeline stages + run/execution lifecycle enums ─────────────────────────
//
// docs/PIPELINE-SPECIFICATION.md §1-2. The full 13-stage rail is declared so a
// `PipelineRun` can display every stage and mark the ones the orchestrator does
// not auto-chain as `manual`/`deferred`. Only the stages the v1 orchestrator
// actually chains are in `AUTO_STAGES`.

export const PipelineStage = {
  ACQUISITION: "acquisition", // 02 authorized media acquisition
  PREPARATION: "preparation", // 03 media preparation / probe
  CONTENT_UNDERSTANDING: "content-understanding", // 04 ASR → ContentMap
  SCENE_GENERATION: "scene-generation", // 05+06 discovery + ranking
  BOUNDARY_OPTIMIZATION: "boundary-optimization", // 07
  COMPOSITION: "composition", // 08 (manual in v1)
  CAPTION_GENERATION: "caption-generation", // 09 (manual in v1)
  EDL_ASSEMBLY: "edl-assembly", // 10 (manual in v1)
  RENDER: "render", // 11 (manual, explicit user action)
  QUALITY_ASSURANCE: "quality-assurance", // 12 (manual)
  EXPORT: "export", // 13 (manual, explicit user action)
} as const;
export type PipelineStage = (typeof PipelineStage)[keyof typeof PipelineStage];

/** Display order of the full pipeline rail (spec §2). */
export const STAGE_ORDER: readonly PipelineStage[] = [
  PipelineStage.ACQUISITION,
  PipelineStage.PREPARATION,
  PipelineStage.CONTENT_UNDERSTANDING,
  PipelineStage.SCENE_GENERATION,
  PipelineStage.BOUNDARY_OPTIMIZATION,
  PipelineStage.COMPOSITION,
  PipelineStage.CAPTION_GENERATION,
  PipelineStage.EDL_ASSEMBLY,
  PipelineStage.RENDER,
  PipelineStage.QUALITY_ASSURANCE,
  PipelineStage.EXPORT,
] as const;

/** Stages the v1 orchestrator chains automatically (spec §6 / S-B spec). */
export const AUTO_STAGES: readonly PipelineStage[] = [
  PipelineStage.ACQUISITION,
  PipelineStage.PREPARATION,
  PipelineStage.CONTENT_UNDERSTANDING,
  PipelineStage.SCENE_GENERATION,
  PipelineStage.BOUNDARY_OPTIMIZATION,
] as const;

export const PipelineRunStatus = {
  PENDING: "pending",
  RUNNING: "running",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;
export type PipelineRunStatus =
  (typeof PipelineRunStatus)[keyof typeof PipelineRunStatus];

export const StageExecutionStatus = {
  PENDING: "pending",
  RUNNING: "running",
  COMPLETED: "completed",
  FAILED: "failed",
  SKIPPED: "skipped",
  CANCELLED: "cancelled",
} as const;
export type StageExecutionStatus =
  (typeof StageExecutionStatus)[keyof typeof StageExecutionStatus];

// ─── Production settings (PRD §10) ───────────────────────────────────────────
//
// Every project carries a mutable `ProjectSettings` (defaults on creation) and
// each pipeline run snapshots a frozen copy onto itself so a mid-run change to
// the project cannot move the goalposts the run is executing against.

export const AutomationMode = { AUTOMATIC: "automatic", ASSISTED: "assisted" } as const;
export type AutomationMode = (typeof AutomationMode)[keyof typeof AutomationMode];

export const ProjectLanguage = { AUTO: "auto", ARABIC: "ar", ENGLISH: "en" } as const;
export type ProjectLanguage = (typeof ProjectLanguage)[keyof typeof ProjectLanguage];

export const DurationProfile = {
  "15-30": "15-30",
  "30-45": "30-45",
  "30-60": "30-60",
  "45-60": "45-60",
  "60-90": "60-90",
  FLEXIBLE: "flexible",
} as const;
export type DurationProfile =
  (typeof DurationProfile)[keyof typeof DurationProfile];

export const OutputProfile = {
  VERTICAL_916: "vertical-916",
  SOURCE: "source",
} as const;
export type OutputProfile = (typeof OutputProfile)[keyof typeof OutputProfile];

/** PRD §10 content objectives — mirrors the discovery `ObjectiveProfileName`. */
export type ContentObjective = ObjectiveProfileName;

export interface DurationRange {
  readonly minSec: number;
  readonly maxSec: number;
}

/** Target duration window per profile (spec FR-010/§10; "flexible" = 15-60). */
export const DURATION_PROFILE_RANGE: Readonly<Record<DurationProfile, DurationRange>> = {
  "15-30": { minSec: 15, maxSec: 30 },
  "30-45": { minSec: 30, maxSec: 45 },
  // "30-60" is the PRD §10 default target duration, made a first-class profile
  // so the default setting has an exact window to optimize into.
  "30-60": { minSec: 30, maxSec: 60 },
  "45-60": { minSec: 45, maxSec: 60 },
  "60-90": { minSec: 60, maxSec: 90 },
  flexible: { minSec: 15, maxSec: 60 },
};

export const ProjectSettingsSchema = z.object({
  mode: z.enum(["automatic", "assisted"]).default("assisted"),
  language: z.enum(["auto", "ar", "en"]).default("auto"),
  clipCount: z.number().int().min(1).max(20).default(5),
  durationProfile: z
    .enum(["15-30", "30-45", "30-60", "45-60", "60-90", "flexible"])
    .default("30-60"),
  objective: z
    .enum(["general", "educational", "entertainment", "storytelling", "engagement", "promotional"])
    .default("general"),
  outputProfile: z.enum(["vertical-916", "source"]).default("vertical-916"),
  minQuality: z.number().min(0).max(1).default(0.5),
  includeHeatmap: z.boolean().default(true),
});

export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  mode: "assisted",
  language: "auto",
  clipCount: 5,
  durationProfile: "30-60",
  objective: "general",
  outputProfile: "vertical-916",
  minQuality: 0.5,
  includeHeatmap: true,
};

/**
 * Coerce a stored/partial settings payload into a valid one. Unknown fields are
 * dropped (external data is never trusted, AGENTS.md); missing fields fall back
 * to `DEFAULT_PROJECT_SETTINGS`. Returns the coerced value or `null` when the
 * payload has any out-of-bounds hard field (so callers can report a 400).
 */
export function coerceProjectSettings(
  payload: unknown,
  defaults: ProjectSettings = DEFAULT_PROJECT_SETTINGS,
): ProjectSettings | null {
  const result = ProjectSettingsSchema.safeParse(payload ?? {});
  if (!result.success) return null;
  return { ...defaults, ...result.data };
}
