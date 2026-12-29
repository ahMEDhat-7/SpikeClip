import type { ProjectScene } from "@/domain/ports/project-api.port";

export interface MomentInsight {
  readonly discovery: "retention" | "semantic" | "fallback" | "unknown";
  readonly explanation: string | null;
  readonly peak: number | null;
  readonly tightened: boolean;
}

/** Reads the discovery reason the backend stores in `analysisJson` (C9). */
export function momentInsight(scene: Pick<ProjectScene, "analysisJson">): MomentInsight {
  const raw = scene.analysisJson;
  const json = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = json.discovery;
  const discovery =
    d === "youtube_analytics_retention" || d === "heatmap"
      ? "retention"
      : d === "semantic" || d === "fallback"
        ? d
        : "unknown";
  const explanation = typeof json.explanation === "string" && json.explanation.trim() !== "" ? json.explanation : null;
  const peak = typeof json.peakIntensity === "number" && Number.isFinite(json.peakIntensity) ? json.peakIntensity : null;
  const optimized = json.optimized !== null && typeof json.optimized === "object" ? (json.optimized as Record<string, unknown>) : null;
  return { discovery, explanation, peak, tightened: optimized?.changed === true };
}

/** Message keys under `workspace.moments.discovery` for each discovery signal. */
export const DISCOVERY_KEYS: Record<MomentInsight["discovery"], string> = {
  retention: "retention",
  semantic: "semantic",
  fallback: "fallback",
  unknown: "unknown",
};
