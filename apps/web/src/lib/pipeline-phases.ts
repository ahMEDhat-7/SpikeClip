/**
 * Groups the 11 pipeline stages into four phases users understand (C2, B20):
 * Understand → Discover → Compose → Deliver.
 */
import type { PipelineRunView, PipelineStageView } from "@/domain/ports/project-api.port";

export type PhaseId = "understand" | "discover" | "compose" | "deliver";
export type PhaseState = "waiting" | "active" | "done" | "failed" | "manual";

export interface PhaseDef {
  readonly id: PhaseId;
  readonly label: string;
  readonly hint: string;
  readonly stages: readonly string[];
}

export const PHASES: readonly PhaseDef[] = [
  { id: "understand", label: "Understand", hint: "Fetch, prepare and read the video", stages: ["acquisition", "preparation", "content-understanding"] },
  { id: "discover", label: "Discover", hint: "Find and tighten the best moments", stages: ["scene-generation", "boundary-optimization"] },
  { id: "compose", label: "Compose", hint: "Frame, caption and render the clips", stages: ["composition", "caption-generation", "edl-assembly", "render"] },
  { id: "deliver", label: "Deliver", hint: "Quality check and package for posting", stages: ["quality-assurance", "export"] },
];

export const STAGE_LABELS: Record<string, string> = {
  acquisition: "Fetch video",
  preparation: "Prepare media",
  "content-understanding": "Transcribe & understand",
  "scene-generation": "Find moments",
  "boundary-optimization": "Tighten cuts",
  composition: "Frame for vertical",
  "caption-generation": "Write captions",
  "edl-assembly": "Assemble edit",
  render: "Render",
  "quality-assurance": "Quality check",
  export: "Package",
};

/** Translation key under `workspace.phases.stages` for a known stage. */
export function stageTranslationKey(stage: string): string | null {
  return stage in STAGE_LABELS ? `stages.${stage}` : null;
}

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage.replace(/[-_]+/g, " ");
}

export function phaseOfStage(stage: string): PhaseId | undefined {
  return PHASES.find((p) => p.stages.includes(stage))?.id;
}

function phaseStateFromStages(stages: readonly PipelineStageView[]): PhaseState {
  if (stages.length === 0) return "waiting";
  if (stages.some((s) => s.status === "failed")) return "failed";
  if (stages.some((s) => s.status === "running")) return "active";
  if (stages.every((s) => s.status === "completed")) return "done";
  if (stages.every((s) => s.status === "skipped")) return "manual";
  if (stages.some((s) => s.status === "completed") && stages.every((s) => s.status !== "pending")) return "done";
  if (stages.some((s) => s.status === "completed")) return "active";
  return "waiting";
}

export function phaseStatesFromRun(run: PipelineRunView): Record<PhaseId, PhaseState> {
  const out = {} as Record<PhaseId, PhaseState>;
  for (const phase of PHASES) {
    out[phase.id] = phaseStateFromStages(run.stages.filter((s) => phase.stages.includes(s.stage)));
  }
  if (run.status === "running") {
    const current = run.currentStage ? phaseOfStage(run.currentStage) : undefined;
    if (current && out[current] === "waiting") out[current] = "active";
  }
  return out;
}

export interface ProjectSnapshot {
  readonly sources: ReadonlyArray<{ sourceStatus: string; mediaStatus: string; rightsConfirmed: boolean }>;
  readonly scenes: ReadonlyArray<unknown>;
  readonly clips: ReadonlyArray<{ status: string }>;
}

const CLIP_ACTIVE = new Set(["pending", "queued", "processing", "running", "rendering"]);

/**
 * Phase state without a pipeline run (legacy flow). Failed clips never count
 * as progress (B20), and "Deliver" only completes on a finished clip.
 */
export function phaseStatesFromProject(project: ProjectSnapshot): Record<PhaseId, PhaseState> {
  const analyzing = project.sources.some((s) => s.sourceStatus === "analyzing" || s.sourceStatus === "processing");
  const understood = project.sources.some((s) => s.sourceStatus === "completed" || s.mediaStatus === "available");
  const hasScenes = project.scenes.length > 0;
  const completed = project.clips.filter((c) => c.status === "completed").length;
  const active = project.clips.filter((c) => CLIP_ACTIVE.has(c.status)).length;
  const failed = project.clips.filter((c) => c.status === "failed").length;

  return {
    understand: understood || hasScenes ? "done" : analyzing ? "active" : "waiting",
    discover: hasScenes ? "done" : analyzing ? "active" : "waiting",
    compose: active > 0 ? "active" : completed > 0 ? "done" : failed > 0 ? "failed" : "waiting",
    deliver: completed > 0 && active === 0 ? "done" : "waiting",
  };
}

/** The phase the user should look at next. */
export function currentPhase(states: Record<PhaseId, PhaseState>): PhaseId {
  const firstOpen = PHASES.find((p) => states[p.id] !== "done");
  return firstOpen?.id ?? "deliver";
}
