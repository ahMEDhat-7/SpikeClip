/**
 * Versioned cost estimation for usage reporting (FR-019).
 *
 * This is an *estimate*, never a bill: rates are configurable product data,
 * not code truth about what a provider charges. The table below is the
 * default; callers may override it wholesale with `USAGE_COST_TABLE_JSON`
 * (an env-supplied JSON map) so pricing changes never require a model or
 * provider change in code — and no model is pinned anywhere: unknown
 * provider/model pairs fall back to the default rate for their kind.
 *
 * Units: micros (1 USD = 1_000_000 micros) so money never becomes a float.
 * `COST_TABLE_VERSION` is reported alongside every estimate so two reports
 * with different assumptions are never compared silently.
 */

export const COST_TABLE_VERSION = "2026-12-15";

export type UsageCostKind = "transcription" | "render";

/** Micros per minute of processed media, per provider/model. */
export interface UsageCostTable {
  /** Applied when no transcription entry matches the provider/model pair. */
  defaultTranscriptionMicrosPerMinute: number;
  /** Applied when no render entry matches the renderer version. */
  defaultRenderMicrosPerMinute: number;
  /** Exact "provider/model" keys (e.g. "openai-compatible/whisper-1"). */
  transcription?: Record<string, number>;
  /** Exact renderer-version keys (e.g. "ffmpeg-7.1-r3"). */
  render?: Record<string, number>;
}

/**
 * Default rates — deliberately conservative placeholders in micros/minute.
 * $0.06/min transcription (~$3.60/hour audio) and $0.02/min render are
 * placeholders to be validated against real provider invoices (PRD §16
 * keeps provider selection open); replace via USAGE_COST_TABLE_JSON when
 * actual pricing is known.
 */
export const DEFAULT_COST_TABLE: UsageCostTable = {
  defaultTranscriptionMicrosPerMinute: 60_000,
  defaultRenderMicrosPerMinute: 20_000,
  transcription: {},
  render: {},
};

function parseEnvTable(raw: string | undefined): UsageCostTable {
  if (raw === undefined || raw.trim() === "") return DEFAULT_COST_TABLE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_COST_TABLE;
    }
    const candidate = parsed as Partial<UsageCostTable>;
    const table: UsageCostTable = {
      defaultTranscriptionMicrosPerMinute:
        typeof candidate.defaultTranscriptionMicrosPerMinute === "number" &&
        candidate.defaultTranscriptionMicrosPerMinute >= 0
          ? candidate.defaultTranscriptionMicrosPerMinute
          : DEFAULT_COST_TABLE.defaultTranscriptionMicrosPerMinute,
      defaultRenderMicrosPerMinute:
        typeof candidate.defaultRenderMicrosPerMinute === "number" &&
        candidate.defaultRenderMicrosPerMinute >= 0
          ? candidate.defaultRenderMicrosPerMinute
          : DEFAULT_COST_TABLE.defaultRenderMicrosPerMinute,
      transcription: isRateMap(candidate.transcription)
        ? candidate.transcription
        : {},
      render: isRateMap(candidate.render) ? candidate.render : {},
    };
    return table;
  } catch {
    // A malformed override must never break reporting — fall back to default.
    return DEFAULT_COST_TABLE;
  }
}

function isRateMap(value: unknown): value is Record<string, number> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every(
    (rate) => typeof rate === "number" && Number.isFinite(rate) && rate >= 0,
  );
}

/** Reads the env override once per call site (cheap; keeps tests hermetic). */
export function loadCostTable(env: Record<string, string | undefined> = process.env): UsageCostTable {
  return parseEnvTable(env.USAGE_COST_TABLE_JSON);
}

export interface TranscriptionUsageInput {
  provider: string;
  model: string;
  /** Completed transcriptions counted for this pair. */
  count: number;
  /** Total media minutes covered (derived from segment end times). */
  minutes: number;
}

export interface RenderUsageInput {
  rendererVersion: string;
  count: number;
  /** Total output minutes (sum of clip durations). */
  minutes: number;
}

export interface CostEstimate {
  version: string;
  transcriptionMicros: number;
  renderMicros: number;
  totalMicros: number;
}

function transcriptionRate(table: UsageCostTable, provider: string, model: string): number {
  return table.transcription?.[`${provider}/${model}`] ?? table.defaultTranscriptionMicrosPerMinute;
}

function renderRate(table: UsageCostTable, rendererVersion: string): number {
  return table.render?.[rendererVersion] ?? table.defaultRenderMicrosPerMinute;
}

function microsForRate(ratePerMinute: number, minutes: number): number {
  // Minutes arrive as floats from media durations; round to whole micros.
  return Math.round(ratePerMinute * minutes);
}

/** Estimate the cost of a set of transcription/render usage inputs. */
export function estimateCost(
  input: {
    transcriptions?: TranscriptionUsageInput[];
    renders?: RenderUsageInput[];
  },
  table: UsageCostTable = loadCostTable(),
): CostEstimate {
  let transcriptionMicros = 0;
  for (const item of input.transcriptions ?? []) {
    transcriptionMicros += microsForRate(transcriptionRate(table, item.provider, item.model), item.minutes);
  }
  let renderMicros = 0;
  for (const item of input.renders ?? []) {
    renderMicros += microsForRate(renderRate(table, item.rendererVersion), item.minutes);
  }
  return {
    version: COST_TABLE_VERSION,
    transcriptionMicros,
    renderMicros,
    totalMicros: transcriptionMicros + renderMicros,
  };
}
