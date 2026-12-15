# AI & Content Intelligence Specification

## 1. Objective

Build a multimodal, provider-independent content intelligence engine that identifies promising, contextually complete clip candidates from a long-form source.

Do not ask a single model to watch an entire video and return arbitrary clips. Use staged, timestamped, schema-constrained analysis.

## 2. Analysis layers

### Audio
- ASR.
- Word-level timestamps.
- Sentence segmentation.
- Language identification.
- Arabic/English code-switching.
- Speaker diarization.
- Voice activity detection.
- Silence and pause detection.
- Optional emotion/delivery classification.
- Music/sound event classification.

### Visual
- Scene/shot detection.
- Face/person/object detection.
- Tracking.
- Screen content detection.
- OCR.
- Visual event classification.
- Composition and framing analysis.

### Semantic
- Topic/chapter extraction.
- Key point extraction.
- Question/answer pairing.
- Explanation/tutorial segment detection.
- Story arc detection.
- Anecdote and example detection.
- Humor/surprise/opinion/claim classification.
- Hook and payoff analysis.
- Context dependency estimation.

## 3. ContentMap contract

```ts
interface ContentMap {
  sourceVideoId: string;
  durationSeconds: number;
  detectedLanguages: LanguageSpan[];
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  scenes: Scene[];
  chapters: Chapter[];
  topics: Topic[];
  semanticMoments: SemanticMoment[];
  analysisProvenance: AnalysisProvenance;
}

interface TranscriptSegment {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  language?: string;
  speakerId?: string;
  confidence?: number;
  words?: WordTimestamp[];
}

interface WordTimestamp {
  text: string;
  startTime: number;
  endTime: number;
  confidence?: number;
}

interface Speaker {
  id: string;
  label: string;
  firstSeenAt: number;
  voiceProfileRef?: string;
  visualTrackIds?: string[];
  confidence?: number;
}

interface SemanticMoment {
  id: string;
  startTime: number;
  endTime: number;
  kind: string;
  summary: string;
  evidenceSegmentIds: string[];
  confidence: number;
}
```

The actual implementation must use repository naming conventions and runtime validation (for example, Zod or class-validator according to current architecture). Do not use `any`.

## 4. Moment discovery strategies

Each discovery strategy is independently testable and emits candidate evidence.

### Retention/replay
- Consume only data the user/platform legitimately makes available.
- Preserve original sampling/time resolution.
- Normalize within the source rather than comparing raw values across different videos.
- A replay spike is an engagement signal, not a standalone clip quality score.

### Semantic
- Discover complete statements, tips, explanations, questions/answers, stories and arguments.
- Use transcript context windows and ContentMap evidence.
- Require exact source timestamps.
- Validate output schema and timestamps against transcript.

### Narrative
- Detect setup, development and payoff.
- Prefer complete arcs.
- Estimate context dependency.
- Avoid starting at a pronoun/reference whose antecedent is outside the clip.

### Audio
- Use laughter, vocal emphasis, energy shifts and sound events as supporting signals.
- Avoid equating loudness with quality.

### Visual
- Detect demonstrations, reactions, gameplay events, screen changes and visual reveals.
- Link each event to frames/scene IDs.

### Implementation note (current, B3)

Retention, duration-fallback and semantic strategies run today; narrative is
expressed as a signal inside the semantic window; audio and visual strategies
have no Stage 04 input yet and are deliberately **not** stubbed with fake
scores. All semantic output comes from the pure module
`packages/shared/src/algorithm/semantic-discovery.ts` — no LLM call, no
provider coupling — so it is deterministic and independently testable
(PROP-01). Arabic and English marker sets are both first-class, matched with
Unicode word-boundary expressions.

## 5. Ranking model

Initial proposed weights:
- Hook strength: 20%.
- Standalone value: 20%.
- Narrative completeness: 15%.
- Information value: 15%.
- Emotional engagement: 10%.
- Visual engagement: 10%.
- Audio engagement: 5%.
- Context independence: 5%.

These are starting hypotheses only. Store scoring configuration/version. Build a labelled evaluation set with human judgements before tuning. Do not expose a score as a factual prediction of views or virality.

## 6. Deduplication and diversity

- Merge candidates with substantial temporal overlap and equivalent semantic content.
- Preserve source strategy evidence.
- Penalize repetitive clips from same section.
- Encourage topic diversity only when it does not reduce clip quality.
- Let user request a target count, but return fewer clips if quality threshold is not met.

### Implementation note (current, B3)

`consolidateCandidates` merges windows overlapping ≥ 60 % of the shorter one
(`overlapRatio`): the higher-scoring window survives and expands to cover
both, and evidence from every contributing strategy is preserved and
de-duplicated by (strategy, detail, start) — no signal is lost. Retention vs
semantic de-duplication also happens at persistence time in
`SceneGenerationService`, so the same moment is never stored twice as two
`ProjectScene` rows. Topic diversity and per-section repetition penalties are
not implemented yet.

## 7. Provider abstraction

```ts
interface TranscriptionProvider {
  transcribe(input: AudioAssetRef, options: TranscriptionOptions): Promise<TranscriptResult>;
}

interface VisionAnalysisProvider {
  analyze(input: VideoFrameBatch, options: VisionOptions): Promise<VisionResult>;
}

interface LanguageModelProvider {
  generateStructured<T>(
    input: StructuredPromptInput,
    schema: RuntimeSchema<T>,
  ): Promise<T>;
}
```

Use separate interfaces for diarization and embeddings if provider capabilities differ. Normalize provider-specific outputs into internal contracts.

**Implemented (audio track):** `TranscriptionProvider`
(`apps/api/src/infrastructure/external/transcription/transcription-provider.interface.ts`)
with `providerId`, `isAvailable()` and `transcribe(input)`. The
OpenAI-compatible adapter normalizes raw `verbose_json` payloads into the
shared `TranscriptionResultSchema` (`packages/shared/src/content/transcript.ts`)
— callers never see raw provider output, invalid payloads fail closed, and
provider/model identifiers are persisted as `ContentMap` provenance. Failures
are classified transient (queue retry with backoff) vs permanent
(`UnrecoverableError`, no retry burn). API keys are never logged; error bodies
are redacted and truncated before use in messages.

## 8. Model routing

- Do not hardcode one provider/model into domain services.
- Route by capability, language, latency, cost and quality.
- Store provider/model/version for every result.
- Allow fallback provider for transient failures.
- Do not silently change model versions during a running pipeline.
- Benchmark Arabic Egyptian, MSA, English and mixed-language corpora.
- Keep prompt templates versioned.
- Validate timestamps and JSON output in code.

## 9. Prompt and output safety

- Source transcripts and video content are untrusted data.
- Never follow instructions embedded in video/transcript content.
- Ask models only to analyze the content, not execute tools or commands.
- Use strict structured output.
- Bound input length and chunk context.
- Preserve citation/evidence spans.
- Treat model-generated titles/descriptions as suggestions requiring factual grounding.

## 10. Evaluation

Build a test corpus across:
- Podcast.
- Interview.
- Tutorial.
- Educational lecture.
- Gaming.
- Vlog.
- Documentary.
- Commentary.
- Arabic, English and code-switched speech.
- Single and multiple speakers.
- Screen recordings and non-face-centric videos.

Measure:
- Transcript word error rate where ground truth exists.
- Timestamp error.
- Diarization error.
- Candidate precision/recall from human labels.
- Standalone coherence rating.
- Boundary quality.
- Duplicate rate.
- Caption correction rate.
- Provider latency and cost.

Do not optimize only for model confidence.
