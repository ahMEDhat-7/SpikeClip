/**
 * B3 — multi-signal moment discovery and ranking (FR-008 / FR-009).
 *
 * Pure module (PROP-01): deterministic, no I/O. Three concerns:
 *
 *  1. **Discovery** — `discoverSemanticMoments` derives candidates from the
 *     Stage 04 transcript using narrative/semantic heuristics, so discovery
 *     works when heatmap (retention) data is absent and complements it when
 *     present. Every signal carries human-readable reasons with source
 *     timestamps (PRD principle 3: evidence-backed AI).
 *  2. **Ranking** — `rankMoments` scores candidates with *configurable,
 *     versioned* weights selected by content objective (FR-009) and produces
 *     a human-readable explanation. It never promises virality: scores are
 *     relative fit, not outcome predictions.
 *  3. **Consolidation** — `consolidateCandidates` merges overlapping
 *     candidates from different strategies before ranking, so the user is not
 *     shown the same moment twice.
 *
 * Arabic and English are first-class: marker sets are bilingual and matching
 * is word-boundary aware for both scripts (JS `\b` does not treat Arabic
 * letters as word characters, so `startsWithWord`/`containsWord` use Unicode
 * property escapes instead).
 */
import type { TranscriptSegment } from "../content/transcript";

export const DISCOVERY_STRATEGIES = ["heatmap", "fallback", "semantic"] as const;
export type DiscoveryStrategy = (typeof DISCOVERY_STRATEGIES)[number];

export const SIGNAL_FACTORS = [
  "hook",
  "narrative",
  "standalone",
  "engagement",
  "contextDependency",
  // S-D D2 — the remaining FR-009 scoring dimensions
  "informationValue",
  "emotionalEngagement",
  "visualAudioEngagement",
] as const;
export type SignalFactor = (typeof SIGNAL_FACTORS)[number];

/** Factors where a *higher* reading is better; `contextDependency` is a penalty. */
export const POSITIVE_FACTORS: readonly SignalFactor[] = [
  "hook",
  "narrative",
  "standalone",
  "engagement",
  "informationValue",
  "emotionalEngagement",
  "visualAudioEngagement",
];

export interface SignalReading {
  readonly factor: SignalFactor;
  /** Normalised 0…1. For `contextDependency`, 1 means "fully context bound". */
  readonly score: number;
  /** Human-readable, timestamped reasons backing the reading. */
  readonly reasons: readonly string[];
}

export interface CandidateEvidence {
  readonly strategy: DiscoveryStrategy;
  readonly factor?: SignalFactor;
  /** Normalised 0…1. */
  readonly score: number;
  readonly detail: string;
  readonly sourceStartSec: number;
  readonly sourceEndSec: number;
}

export interface CandidateMoment {
  /** Deterministic id derived from the source window. */
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly strategy: DiscoveryStrategy;
  readonly signals: readonly SignalReading[];
  readonly evidence: readonly CandidateEvidence[];
  /** Weighted score using the general profile, 0…1, before objective re-ranking. */
  readonly baseScore: number;
}

// v2 (S-D D2): added the FR-009 dimensions informationValue,
// emotionalEngagement and visualAudioEngagement; all profiles reweighted.
export const OBJECTIVE_PROFILE_VERSION = "2";

export type ObjectiveProfileName =
  | "general"
  | "educational"
  | "entertainment"
  | "storytelling"
  | "engagement"
  | "promotional";

type Weights = Record<SignalFactor, number>;

/**
 * Objective → factor weights (FR-009). Weights are normalised at ranking
 * time, so they only need to be relative; `weightsVersion` is persisted with
 * results to keep historical rankings reproducible.
 */
export const OBJECTIVE_PROFILES: Readonly<Record<ObjectiveProfileName, Weights>> = {
  // S-D D2 (FR-009): every profile now weights all eight dimensions and
  // still sums to 1 (weights are relative; ranking normalises them).
  general: { hook: 0.25, narrative: 0.2, standalone: 0.17, engagement: 0.13, contextDependency: 0.08, informationValue: 0.07, emotionalEngagement: 0.05, visualAudioEngagement: 0.05 },
  educational: { hook: 0.12, narrative: 0.24, standalone: 0.24, engagement: 0.08, contextDependency: 0.12, informationValue: 0.15, emotionalEngagement: 0.03, visualAudioEngagement: 0.02 },
  entertainment: { hook: 0.3, narrative: 0.13, standalone: 0.13, engagement: 0.26, contextDependency: 0.04, informationValue: 0.04, emotionalEngagement: 0.07, visualAudioEngagement: 0.03 },
  storytelling: { hook: 0.17, narrative: 0.34, standalone: 0.17, engagement: 0.09, contextDependency: 0.08, informationValue: 0.05, emotionalEngagement: 0.07, visualAudioEngagement: 0.03 },
  engagement: { hook: 0.26, narrative: 0.17, standalone: 0.09, engagement: 0.3, contextDependency: 0.04, informationValue: 0.04, emotionalEngagement: 0.07, visualAudioEngagement: 0.03 },
  promotional: { hook: 0.26, narrative: 0.21, standalone: 0.17, engagement: 0.13, contextDependency: 0.08, informationValue: 0.06, emotionalEngagement: 0.06, visualAudioEngagement: 0.03 },
};

// ── Bilingual marker sets ────────────────────────────────────────────────────

const QUESTION_OPENERS = [
  "who", "what", "when", "where", "why", "how", "which", "is", "are", "do",
  "does", "did", "can", "could", "should", "would", "will",
  "هل", "ما", "ماذا", "متى", "أين", "اين", "لماذا", "كيف", "من", "أي", "كم",
];
const IMPERATIVES = [
  "imagine", "listen", "stop", "look", "try", "never", "always", "remember",
  "check", "watch", "think",
  "تخيل", "اسمع", "توقف", "انظر", "جرّب", "جرب", "تذكر", "فكر", "تابع", "شاهد",
];
const DIRECT_ADDRESS = [
  "you", "your", "yourself", "everyone", "folks", "guys", "nobody",
  "أنت", "أنتم", "إنت", "انتم", "يا", "كل",
];
const CONNECTIVES = [
  "but", "so", "and", "then", "because", "however", "actually", "well", "now",
  "which", "that", "also", "finally",
  "لكن", "ولكن", "ثم", "لأن", "لأنه", "بسبب", "لذلك", "إذ", "حيث", "أما", "و",
];
const ENGAGEMENT_MARKERS = [
  "amazing", "insane", "crazy", "best", "worst", "secret", "truth", "mistake",
  "free", "mistakes", "nobody", "everyone",
  "مذهل", "رائع", "خاص", "سر", "حقيقة", "خطأ", "مجاني", "الأفضل", "الأسوأ",
];
const PRONOUNS = [
  "it", "this", "that", "he", "she", "they", "these", "those",
  "هو", "هي", "هم", "هن", "هذا", "هذه", "ذلك", "تلك", "الذي", "التي",
];
// S-D D2 (FR-009) marker sets — bilingual like the sets above.
const INFORMATION_MARKERS = [
  "because", "reason", "example", "tip", "tips", "step", "steps", "means", "rule", "key",
  "لأن", "لأنه", "سبب", "مثال", "خطوة", "خطوات", "نصيحة", "يعني", "قاعدة", "لماذا",
];
const EMOTIONAL_MARKERS = [
  "love", "hate", "fear", "angry", "happy", "sad", "excited", "shocked",
  "unbelievable", "proud", "cry",
  "أخاف", "خوف", "غضب", "غاضب", "سعيد", "حزين", "متحمس", "فخر", "أحب", "أكره", "صدم",
];
const VISUAL_AUDIO_MARKERS = [
  "watch", "look", "show", "demo", "screen", "listen", "hear", "sound", "voice",
  "شاهد", "انظر", "أظهر", "شاشة", "اسمع", "صوت", "صورة", "تجربة",
];

const TERMINAL_PUNCTUATION = /[.!?؟。！]/u;
const QUESTION_MARKS = /[?؟]/u;
const EXCLAMATION_MARKS = /[!！]/u;
const INTERROGATIVE_OPENERS = [...QUESTION_OPENERS];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Word-boundary-aware matching that works for Arabic and Latin scripts.
 *
 * JS `\b` only knows `[A-Za-z0-9_]`, so it cannot boundary-match Arabic; and
 * a plain `startsWith` would miss capitalised Latin openers ("Why"). A `u` +
 * `i` flagged expression with Unicode property escapes handles both without
 * index arithmetic (which `toLowerCase()` would invalidate for a few scripts).
 */
export function startsWithWord(text: string, word: string): boolean {
  const trimmed = text.trimStart();
  return new RegExp(`^${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, "iu").test(trimmed);
}

export function containsWord(text: string, word: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

function firstMatch(text: string, words: readonly string[]): string | null {
  for (const w of words) if (containsWord(text, w)) return w;
  return null;
}

function startsWithAny(text: string, words: readonly string[]): string | null {
  for (const w of words) if (startsWithWord(text, w)) return w;
  return null;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function timestamp(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

// ── Discovery ────────────────────────────────────────────────────────────────

interface Unit {
  readonly text: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly endsSentence: boolean;
}

function toUnits(segments: readonly TranscriptSegment[]): Unit[] {
  return segments.map((segment) => ({
    text: segment.text.trim(),
    startSec: segment.start,
    endSec: segment.end,
    endsSentence: TERMINAL_PUNCTUATION.test(segment.text.trim().slice(-1)),
  }));
}

function hookSignal(first: Unit): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const opener = startsWithAny(first.text, INTERROGATIVE_OPENERS);
  const asks = QUESTION_MARKS.test(first.text);
  if (opener || asks) {
    score += 0.5;
    reasons.push(`opens with a question${opener ? ` ("${opener}")` : ""} at ${timestamp(first.startSec)}`);
  }
  const address = firstMatch(first.text, DIRECT_ADDRESS);
  if (address) {
    score += 0.2;
    reasons.push(`direct address ("${address}") at ${timestamp(first.startSec)}`);
  }
  const imperative = startsWithAny(first.text, IMPERATIVES);
  if (imperative) {
    score += 0.2;
    reasons.push(`imperative opener ("${imperative}") at ${timestamp(first.startSec)}`);
  }
  if (/\d/.test(first.text)) {
    score += 0.1;
    reasons.push(`numeric claim at ${timestamp(first.startSec)}`);
  }

  return { factor: "hook", score: clamp01(score), reasons };
}

function narrativeSignal(units: readonly Unit[]): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const questionIndex = units.findIndex((u) => QUESTION_MARKS.test(u.text.slice(-1)));
  if (questionIndex !== -1 && questionIndex < units.length - 1) {
    score += 0.4;
    reasons.push(
      `question at ${timestamp(units[questionIndex].startSec)} is answered at ${timestamp(units[questionIndex + 1].startSec)}`,
    );
  }

  const connectorUnit = units.slice(1).find((u) => startsWithAny(u.text, CONNECTIVES) !== null);
  if (connectorUnit) {
    score += 0.3;
    reasons.push(`setup/payoff link via a connective at ${timestamp(connectorUnit.startSec)}`);
  }

  const last = units[units.length - 1];
  if (units.length > 1 && last.endsSentence && !startsWithAny(last.text, CONNECTIVES)) {
    score += 0.3;
    reasons.push(`closes on a complete sentence at ${timestamp(last.endSec)}`);
  }

  return { factor: "narrative", score: clamp01(score), reasons };
}

function standaloneSignal(first: Unit, last: Unit): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  if (last.endsSentence) {
    score += 0.5;
    reasons.push(`ends on a sentence boundary at ${timestamp(last.endSec)}`);
  }
  if (!startsWithAny(first.text, CONNECTIVES)) {
    score += 0.3;
    reasons.push(`does not open with a connective at ${timestamp(first.startSec)}`);
  }
  if (!startsWithAny(first.text, PRONOUNS)) {
    score += 0.2;
    reasons.push(`does not open on a dangling pronoun at ${timestamp(first.startSec)}`);
  }

  return { factor: "standalone", score: clamp01(score), reasons };
}

function engagementSignal(units: readonly Unit[]): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const exclamations = units.filter((u) => EXCLAMATION_MARKS.test(u.text));
  if (exclamations.length > 0) {
    score += 0.3;
    reasons.push(`exclamatory delivery at ${timestamp(exclamations[0].startSec)}`);
  }

  const markerHits: string[] = [];
  for (const unit of units) {
    const marker = firstMatch(unit.text, ENGAGEMENT_MARKERS);
    if (marker && !markerHits.includes(marker)) markerHits.push(marker);
    if (markerHits.length >= 2) break;
  }
  if (markerHits.length > 0) {
    score += Math.min(0.4, markerHits.length * 0.2);
    reasons.push(`emotional markers (${markerHits.map((m) => `"${m}"`).join(", ")})`);
  }

  const address = units.map((u) => firstMatch(u.text, DIRECT_ADDRESS)).find((m) => m !== null);
  if (address) {
    score += 0.3;
    reasons.push(`speaks to the viewer ("${address}")`);
  }

  return { factor: "engagement", score: clamp01(score), reasons };
}

function contextDependencySignal(first: Unit): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const connective = startsWithAny(first.text, CONNECTIVES);
  if (connective) {
    score += 0.5;
    reasons.push(`opens with a connective ("${connective}") at ${timestamp(first.startSec)}`);
  }
  const pronoun = startsWithAny(first.text, PRONOUNS);
  if (pronoun) {
    score += 0.4;
    reasons.push(`opens on a pronoun ("${pronoun}") needing prior context at ${timestamp(first.startSec)}`);
  }

  return { factor: "contextDependency", score: clamp01(score), reasons };
}

// ── S-D D2 (FR-009) — the remaining scoring dimensions ──────────────────────

/** How much the window *teaches*: causal/explanatory framing + concrete figures. */
function informationValueSignal(units: readonly Unit[]): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const marker = units.map((u) => firstMatch(u.text, INFORMATION_MARKERS)).find((m) => m !== null);
  if (marker !== undefined && marker !== null) {
    score += 0.3;
    reasons.push(`explains why/how ("${marker}")`);
  }

  const figureUnits = units.filter((u) => /\d/.test(u.text)).length;
  if (figureUnits >= 2) {
    score += 0.4;
    reasons.push("concrete figures cited");
  } else if (figureUnits === 1) {
    score += 0.15;
    reasons.push("a figure is cited");
  }

  return { factor: "informationValue", score: clamp01(score), reasons };
}

/** Affective weight: emotional vocabulary + first-person storytelling. */
function emotionalEngagementSignal(units: readonly Unit[]): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const marker = units.map((u) => firstMatch(u.text, EMOTIONAL_MARKERS)).find((m) => m !== null);
  if (marker !== undefined && marker !== null) {
    score += 0.4;
    reasons.push(`emotional vocabulary ("${marker}")`);
  }

  const personal = units.find(
    (u) => startsWithAny(u.text, ["i", "we", "my"]) !== null || startsWithAny(u.text, ["أنا", "نحن", "قصتي"]) !== null,
  );
  if (personal !== undefined) {
    score += 0.3;
    reasons.push(`first-person account at ${timestamp(personal.startSec)}`);
  }

  const rhetorical = units.filter((u) => QUESTION_MARKS.test(u.text.slice(0, -1)));
  if (rhetorical.length > 0) {
    score += 0.3;
    reasons.push(`rhetorical question at ${timestamp(rhetorical[0].startSec)}`);
  }

  return { factor: "emotionalEngagement", score: clamp01(score), reasons };
}

/**
 * Visual/audio engagement proxy from transcript cues (FR-009): words that
 * imply something to watch, hear or see on screen. The vision pipeline can
 * refine this later; the transcript signal is available for every source.
 */
function visualAudioEngagementSignal(first: Unit, units: readonly Unit[]): SignalReading {
  const reasons: string[] = [];
  let score = 0;

  const directive = startsWithAny(first.text, VISUAL_AUDIO_MARKERS);
  if (directive !== null) {
    score += 0.4;
    reasons.push(`opens on an audio/visual directive ("${directive}") at ${timestamp(first.startSec)}`);
  }

  const sensory = units.map((u) => firstMatch(u.text, VISUAL_AUDIO_MARKERS)).find((m) => m !== null);
  if (sensory !== undefined && sensory !== null && sensory !== directive) {
    score += 0.3;
    reasons.push(`references what to see/hear ("${sensory}")`);
  }

  return { factor: "visualAudioEngagement", score: clamp01(score), reasons };
}

export interface SemanticDiscoveryOptions {
  /** Maximum candidates returned (default 12). */
  readonly maxCandidates?: number;
  /** Minimum window duration in seconds (default 15). */
  readonly minDurationSec?: number;
  /** Maximum window duration in seconds (default 60). */
  readonly maxDurationSec?: number;
  /** Maximum segments per window (default 6). */
  readonly maxUnitsPerWindow?: number;
  /** Weights used for `baseScore`; defaults to the general profile. */
  readonly weights?: Partial<Weights>;
}

function weightedScore(signals: readonly SignalReading[], weights: Partial<Weights>): number {
  const effective: Record<SignalFactor, number> = {
    hook: 0,
    narrative: 0,
    standalone: 0,
    engagement: 0,
    contextDependency: 1,
    informationValue: 0,
    emotionalEngagement: 0,
    visualAudioEngagement: 0,
  };
  for (const reading of signals) effective[reading.factor] = reading.score;

  let total = 0;
  let weightSum = 0;
  for (const factor of SIGNAL_FACTORS) {
    const weight = weights[factor] ?? OBJECTIVE_PROFILES.general[factor];
    const value = POSITIVE_FACTORS.includes(factor)
      ? effective[factor]
      : 1 - effective[factor];
    total += weight * value;
    weightSum += weight;
  }
  return weightSum === 0 ? 0 : clamp01(total / weightSum);
}

function toEvidence(
  strategy: DiscoveryStrategy,
  signals: readonly SignalReading[],
  startSec: number,
  endSec: number,
): CandidateEvidence[] {
  return signals.flatMap((reading) =>
    reading.reasons.map((detail) => ({
      strategy,
      factor: reading.factor,
      score: reading.score,
      detail,
      sourceStartSec: startSec,
      sourceEndSec: endSec,
    })),
  );
}

/**
 * Derive candidate moments from a transcript.
 *
 * Windows are built by extending a start segment while the window stays
 * within `[minDurationSec, maxDurationSec]`; each window is scored on the
 * eight FR-009 factors and deduplicated by exact window identity. Output
 * order is by `baseScore` descending (ties broken by earlier start), so
 * callers get a useful default without ranking.
 */
export function discoverSemanticMoments(
  segments: readonly TranscriptSegment[],
  options: SemanticDiscoveryOptions = {},
): CandidateMoment[] {
  const maxCandidates = Math.max(1, options.maxCandidates ?? 12);
  const minDurationSec = Math.max(1, options.minDurationSec ?? 15);
  const maxDurationSec = Math.max(minDurationSec, options.maxDurationSec ?? 60);
  const maxUnits = Math.max(1, options.maxUnitsPerWindow ?? 6);

  const units = toUnits(segments).filter((u) => u.text.length > 0);
  if (units.length === 0) return [];

  const seen = new Set<string>();
  const candidates: CandidateMoment[] = [];

  for (let start = 0; start < units.length; start++) {
    for (let end = start; end < units.length && end - start < maxUnits; end++) {
      const window = units.slice(start, end + 1);
      const startSec = window[0].startSec;
      const endSec = window[window.length - 1].endSec;
      const duration = endSec - startSec;
      if (duration < minDurationSec) continue;
      if (duration > maxDurationSec) break;

      const id = `sem-${Math.round(startSec * 1000)}-${Math.round(endSec * 1000)}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const first = window[0];
      const last = window[window.length - 1];
      const signals: SignalReading[] = [
        hookSignal(first),
        narrativeSignal(window),
        standaloneSignal(first, last),
        engagementSignal(window),
        contextDependencySignal(first),
        informationValueSignal(window),
        emotionalEngagementSignal(window),
        visualAudioEngagementSignal(first, window),
      ];

      candidates.push({
        id,
        startSec,
        endSec,
        strategy: "semantic",
        signals,
        evidence: toEvidence("semantic", signals, startSec, endSec),
        baseScore: weightedScore(signals, options.weights ?? {}),
      });
    }
  }

  candidates.sort((a, b) => b.baseScore - a.baseScore || a.startSec - b.startSec || a.id.localeCompare(b.id));
  return candidates.slice(0, maxCandidates);
}

// ── Ranking ──────────────────────────────────────────────────────────────────

export interface RankOptions {
  readonly objective?: ObjectiveProfileName;
  readonly weights?: Partial<Weights>;
  /** Persisted with results so historical rankings stay reproducible. */
  readonly weightsVersion?: string;
}

export interface RankedMoment extends CandidateMoment {
  readonly rank: number;
  /** 0…100 under the selected objective. */
  readonly score: number;
  readonly explanation: string;
  readonly objective: ObjectiveProfileName;
  readonly weightsVersion: string;
}

function topReasons(signal: SignalReading, limit = 1): string[] {
  return signal.reasons.slice(0, limit);
}

function buildExplanation(candidate: CandidateMoment, factors: readonly SignalFactor[]): string {
  const parts: string[] = [];
  for (const factor of factors) {
    const reading = candidate.signals.find((s) => s.factor === factor);
    if (!reading || reading.reasons.length === 0) continue;
    parts.push(topReasons(reading)[0]);
    if (parts.length >= 2) break;
  }
  const range = `${timestamp(candidate.startSec)}–${timestamp(candidate.endSec)}`;
  const body = parts.length > 0 ? parts.join("; ") : "no strong individual signal";
  return `${candidate.strategy} candidate ${range}: ${body}.`;
}

/**
 * Rank candidates under a content objective (FR-009).
 *
 * `contextDependency` contributes `(1 - score)` — a window that depends on
 * prior context is penalised, not rewarded. Ties keep the input order stable.
 */
export function rankMoments(
  candidates: readonly CandidateMoment[],
  options: RankOptions = {},
): RankedMoment[] {
  const objective = options.objective ?? "general";
  const baseWeights = OBJECTIVE_PROFILES[objective];
  const weights: Weights = { ...baseWeights, ...(options.weights ?? {}) };
  const weightsVersion = options.weightsVersion ?? OBJECTIVE_PROFILE_VERSION;

  const scored = candidates.map((candidate, index) => ({
    candidate,
    index,
    score: weightedScore(candidate.signals, weights) * 100,
  }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  // Explanations only cite factors that *add* value; `contextDependency` is a
  // penalty, so quoting its reasons would read backwards to a reviewer.
  const byContribution = SIGNAL_FACTORS.filter(
    (f) => POSITIVE_FACTORS.includes(f) && (weights[f] ?? 0) > 0,
  ).sort((a, b) => (weights[b] ?? 0) - (weights[a] ?? 0));

  return scored.map((entry, position) => ({
    ...entry.candidate,
    rank: position + 1,
    score: Math.round(entry.score * 10) / 10,
    explanation: buildExplanation(entry.candidate, byContribution),
    objective,
    weightsVersion,
  }));
}

// ── Consolidation ────────────────────────────────────────────────────────────

/** Minimal window shape so callers can compare without building a candidate. */
export interface TimeWindow {
  readonly startSec: number;
  readonly endSec: number;
}

/** Overlap of two windows relative to the shorter one, 0…1. */
export function overlapRatio(a: TimeWindow, b: TimeWindow): number {
  const intersection = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
  if (intersection <= 0) return 0;
  const shortest = Math.min(a.endSec - a.startSec, b.endSec - b.startSec);
  return shortest <= 0 ? 0 : clamp01(intersection / shortest);
}

export interface ConsolidateOptions {
  /** Minimum overlap (relative to the shorter window) to merge (default 0.6). */
  readonly overlapThreshold?: number;
}

/**
 * Merge candidates that describe the same moment (FR-008 candidate
 * consolidation): the higher-scoring window survives, its window expands to
 * cover both, and evidence from every strategy is preserved so no signal is
 * lost. The merged candidate keeps the surviving window's strategy tag but
 * records all contributing strategies in its evidence.
 */
export function consolidateCandidates(
  candidates: readonly CandidateMoment[],
  options: ConsolidateOptions = {},
): CandidateMoment[] {
  const threshold = Math.min(1, Math.max(0, options.overlapThreshold ?? 0.6));
  const sorted = [...candidates].sort(
    (a, b) => a.startSec - b.startSec || b.baseScore - a.baseScore || a.id.localeCompare(b.id),
  );

  const merged: CandidateMoment[] = [];
  for (const candidate of sorted) {
    const target = merged.find((m) => overlapRatio(m, candidate) >= threshold);
    if (!target) {
      merged.push(candidate);
      continue;
    }
    const primary = target.baseScore >= candidate.baseScore ? target : candidate;
    const secondary = primary === target ? candidate : target;
    const replacement: CandidateMoment = {
      ...primary,
      id: primary.id,
      startSec: Math.min(primary.startSec, candidate.startSec),
      endSec: Math.max(primary.endSec, candidate.endSec),
      signals: primary.signals,
      evidence: [...primary.evidence, ...secondary.evidence].filter(
        (e, i, all) =>
          all.findIndex(
            (x) =>
              x.detail === e.detail &&
              x.strategy === e.strategy &&
              x.sourceStartSec === e.sourceStartSec,
          ) === i,
      ),
      baseScore: Math.max(primary.baseScore, secondary.baseScore),
    };
    merged[merged.indexOf(target)] = replacement;
  }

  return merged;
}
