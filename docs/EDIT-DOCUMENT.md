# M1 — EditDocument Specification v2 (Corrected Candidate)

**Date:** 2026-12-06
**Location (this revision):** `/home/ahmedhat/.opencode/plan/spikeclip-refactor/M1-EDIT-DOCUMENT-V2.md`
**Intended repository location (not created):** `docs/EDIT-DOCUMENT.md`
**Status:** **Corrected v2.2 candidate for owner design-gate review** (revised after the independent adversarial pass in `M1-V2-INDEPENDENT-REVIEW.md`). This document applies `CP-01`…`CP-50` and reconciles the 63 review findings, 17 contradictions and 10 PRD conflicts recorded in `M1-RECONCILIATION-REPORT.md`. It is authored in the planning workspace; `docs/EDIT-DOCUMENT.md` has **not** been created and no M1 code, schema, migration, dependency, API, worker, test or CI change was made.
**Authority:** `M1-REVISED-OWNER-DECISION-REGISTER.md` is authoritative for decisions. Direct owner approvals (`PROP-01`…`PROP-04`, `PROP-07`…`PROP-10`) are immutable. Decisions marked delegated were recorded under the owner's explicit delegation dated 2026-12-04. `O10` is conditional.
**Companions:** `M1-V2-TRACEABILITY-MATRIX.md`, `M1-V2-INDEPENDENT-REVIEW.md`, `M1-V2-READINESS-REPORT.md`.

> **No-approval rule.** This document does not approve itself. Nothing here authorizes implementation, migration, API changes, dependency changes, rendering, fonts or repository edits. The specification gate is signed by the owner only after review.

---

## 0. Preamble

### 0.1 Decision labels and status vocabulary

Every design row in this document carries **exactly one** label. The permitted labels and their exact meanings are:

| Label | Meaning |
|---|---|
| **Approved by owner** | Explicit owner approval recorded in `M1-REVISED-OWNER-DECISION-REGISTER.md` §2/§10. Not open for re-debate here. |
| **Recorded under owner's explicit delegation** | Binding decision recorded under the owner's delegation dated 2026-12-04. Binding, but must not be described as a direct owner approval. |
| **Derived from PRD** | Directly required by `docs/PRD.md`. The requirement is fixed; the mechanism/value chosen to satisfy it is labelled separately. |
| **Proposed — owner approval required** | A concrete mechanism or value that is not approved. Do not implement. |
| **Unresolved — do not implement until decided** | A genuine open question whose answer changes behaviour. Do not implement the affected branch. |
| **Conditionally resolved** | Decided subject to a named, verifiable condition that must pass before the dependent task. |

**One row = one label.** Where a requirement and its chosen value would otherwise share a row, they are split into `a`/`b` rows. A requirement row is **Derived from PRD**; its value row is **Recorded under owner's explicit delegation**, **Proposed — owner approval required**, or **Unresolved — do not implement until decided**.

**Prohibited claims:** this document must not describe a delegated decision as an "owner approval", must not label a PRD "proposed default" as derived, and must not claim a runtime property it does not enforce (see Appendix B).

### 0.2 Critical design constraints

These constraints are invariant across the document. They are inherited from the v1 review and are not reopened by v2.

| ID | Constraint | Status |
|---|---|---|
| **C1** | The edit document is separate from the renderer. The document is portable validated data; the renderer is a pure compiler plus a sandboxed executor. | Retained (approved direction). |
| **C2** | The server is authoritative for identity, hashing, persistence and authorization. Clients send `baseRevision` + typed commands, never a full document or a hash. | Retained (`PROP-06`). |
| **C3** | No signed URL, storage key, bucket or credential appears in any persisted structure, hash input, log line or public DTO. | Retained; enforced in §7.2, §13. |
| **C4** | No free-form FFmpeg filter string appears in the public compiler result. A typed `FilterPlan` compiles to a `readonly string[]` argv executed with `execFile` and no shell. | Retained + tightened (`PROP-12`, `CP-31`). |
| **C5** | All media paths, temp paths, ASS paths and output keys are generated server-side from validated, allowlisted identifiers. | Retained; enforced in §9.3. |
| **C6** | Time is integer milliseconds; durations are derived and validated, never trusted. | Retained (`PROP-03`). |
| **C7** | Revisions are append-only, content-hashed, immutable snapshots. Deletion cannot cascade-destroy revision history. | Retained (`PROP-09`). |
| **C8** | M1 schema is additive only and preserves legacy data (`GeneratedClip` remains the clip aggregate). | Retained (`OD-6`, `PROP-09`). |
| **C9** | Every caption cue carries an explicit `rtl`/`ltr` direction; the renderer never guesses. | Recorded under owner's explicit delegation (`D7`). |
| **C10** | No `z.unknown()` at persistence or API boundaries. Payloads are discriminated and schema-validated. | Retained + tightened (`PROP-10`, `D5`, `CP-28`). |

### 0.3 Reference conventions and type foundations

**Identifiers.** `Id` is a strict charset: `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` (1–64 chars; no dots, slashes, whitespace, percent, Unicode or control characters). Database UUIDs satisfy it. **Status:** Recorded under owner's explicit delegation (`D1`). IDs are never interpolated directly into filesystem paths; server-generated object keys do not embed client IDs (§9.3).

**Time.** `Ms` is a non-negative safe integer number with an `*Ms` suffix. All document times and hash inputs are integers; floats appear only for source `fps` provenance (never used for quantization) and normalized crop coordinates. The profile `fps` is the fixed integer `30`. **Status:** Approved by owner (`PROP-03`).

**Integers.** `SafeInt = z.number().int().refine(Number.isSafeInteger)`; `SafePositiveInt = SafeInt.refine(n => n > 0)`. The Prisma `Int` ceiling (2 147 483 647 ms ≈ 24.8 days) is accepted for M1 and stated here.

**Byte counts.** Prisma `BigInt` maps to a decimal string `/^[0-9]+$/` (`ByteCountString`) in TypeScript and DTOs; never a JSON number, never client-supplied. Arithmetic stays in `BigInt` on the server. **Status:** Technical closure `TECH-04` (design closed).

**Immutability policy (supersedes the v1 "all types are readonly" claim).** The blanket claim is withdrawn (`A-01`, `TECH-15`). The rules are:
1. TypeScript `readonly` modifiers are used where practical; they are compile-time and shallow.
2. `z.strictObject(...).readonly()` is compile-time and shallow; it does not freeze at runtime.
3. Validators return values callers must treat as immutable; reducers never mutate their input (tested).
4. Canonicalization reads a validated snapshot; the server never exposes a mutable document that has already been hashed.
5. Deep runtime `Object.freeze` is **not** required in production.

**Status:** Recorded under owner's explicit delegation (`TECH-15` closed). Do not claim "the document is immutable at runtime" (Appendix B).

### 0.4 Gates

| Gate | Meaning | Who signs / evidence |
|---|---|---|
| **Specification gate** | The owner approves this corrected specification after review against the 63 findings and the Part E gates. | Owner signature in the register §10. |
| **M1 task gate** | A named M1 task (M1-01…M1-14) may start only when its required decisions are recorded and its required technical closures have evidence. | Register §8 gate map; task evidence. |
| **Merge gate** | A PR may merge only with typecheck, lint, focused tests, authorization tests and the required golden/security fixtures for the affected task. | CI + review. |

### 0.5 Scope summary

M1 is a **single-scene, server-rendered vertical (1080×1920) slice** that consumes an existing clip/source, supports validated non-destructive edits, Arabic/English captions with explicit direction, deterministic rendering, technical QA and an authorized individual download. It excludes discovery, acquisition, rights verification, organizations, Better Auth, browser export, multi-scene, brand kits, ZIP packaging and direct publishing. The authoritative exclusion list is §14.3.

---

## 1. EditDocument v1 schema

### 1.1 Type definitions (Zod 4 is the runtime source of truth)

The canonical module is `packages/shared/src/edit-document/` (approved `PROP-01`). It imports **only** `zod`; no Node, filesystem, network, clock, random, browser, NestJS, Prisma or infrastructure APIs. Public consumers import only from the package entry point, never deep paths. The module exposes `parseEditDocument`, `applyCommands`, `canonicalizeDocument`, `computeDocumentHash`, selectors and the profile registry view.

```ts
// packages/shared/src/edit-document/schema.ts
import { z } from "zod";

export const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "INVALID_IDENTIFIER");
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const ByteCountString = z.string().regex(/^[0-9]+$/);

const SafeInt = z.number().int().refine(Number.isSafeInteger, "safe integer required");
const Ms = SafeInt.refine((n) => n >= 0, "non-negative ms");
const SafePositiveInt = SafeInt.refine((n) => n > 0, "positive integer");
const SourceFps = z.number().finite().gt(0);   // provenance only; output timing uses the profile fps (§3)
const FourDp = (v: number) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-9;

/** Top-left normalized crop on the 4-decimal grid (PROP-04). */
export const NormCropRectSchema = z
  .strictObject({
    x: z.number().finite().min(0).max(1).refine(FourDp, "CROP_GRID"),
    y: z.number().finite().min(0).max(1).refine(FourDp, "CROP_GRID"),
    width: z.number().finite().gt(0).max(1).refine(FourDp, "CROP_GRID"),
    height: z.number().finite().gt(0).max(1).refine(FourDp, "CROP_GRID"),
  });

export const SourceMediaSchema = z.strictObject({
  assetId: Id,
  sha256: Sha256Hex,                 // links to MediaAsset.sha256 (M-07)
  durationMs: SafePositiveInt,
  width: SafePositiveInt,
  height: SafePositiveInt,
  fps: SourceFps,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  sampleAspectRatio: z.string().regex(/^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$/),
  pixelFormat: z.string().regex(/^[A-Za-z0-9_]{1,32}$/),
  variableFrameRate: z.boolean(),
  hasAudio: z.boolean(),
  audioSampleRate: SafePositiveInt.nullable(),
  audioChannels: SafePositiveInt.nullable(),
});

export const OutputTargetSchema = z.strictObject({
  profileId: Id,
  profileVersion: SafePositiveInt,
  // NOTE: outputAspectRatio is removed; aspect is derived from the profile (M-06).
});

export const VideoSegmentSchema = z.strictObject({
  id: Id,
  sourceStartMs: Ms,
  sourceEndMs: Ms,
  durationMs: SafePositiveInt,       // must equal sourceEndMs - sourceStartMs
  timelineStartMs: z.literal(0),    // single authoritative value in v1 (D2, H-15)
});

export const VideoTrackSchema = z.strictObject({
  segments: z.array(VideoSegmentSchema).length(1), // exactly one (D2, B-14)
  crop: NormCropRectSchema,
});

const NoAudioSchema = z.strictObject({ kind: z.literal("none") });
const SourceAudioSchema = z.strictObject({
  kind: z.literal("source"),
  sourceAssetId: Id,
  gainDb: z.number().finite().min(-60).max(12),
  muted: z.boolean(),
});
export const AudioTrackSchema = z.discriminatedUnion("kind", [NoAudioSchema, SourceAudioSchema]);

export const CaptionStyleSchema = z.strictObject({
  id: Id,
  fontFamilyKey: z.enum(["inter", "noto-sans-arabic"]), // registry keys only (O10)
  fontSizePx: SafePositiveInt,
  bold: z.boolean(),
  italic: z.boolean(),
  primaryColor: z.string().regex(/^#[0-9A-F]{6}$/),
  outlineColor: z.string().regex(/^#[0-9A-F]{6}$/),
  outlineWidthPx: Ms,
  alignment: z.enum(["bottom-center", "center", "top-center"]),
  maxLineChars: z.number().int().min(8).max(64),
});

export const CaptionCueSchema = z.strictObject({
  id: Id,
  startMs: Ms,
  endMs: Ms,
  text: z.string().min(1).max(2000).refine((s) => s.trim().length > 0, "EMPTY_CAPTION_TEXT"),
  language: z.enum(["ar", "en", "und"]),
  direction: z.enum(["rtl", "ltr"]),   // no "auto" (D7)
  styleId: Id,
});

export const CaptionTrackSchema = z.strictObject({
  defaultStyleId: Id,
  styles: z.array(CaptionStyleSchema).max(32),
  cues: z.array(CaptionCueSchema).max(1000),
});

const MetadataKey = z.string().regex(/^spikeclip\.[a-z][a-z0-9.]{0,63}$/);
export const MetadataSchema = z
  .record(MetadataKey, z.string().max(500))
  .refine((o) => Object.keys(o).length <= 8, "METADATA_LIMIT");

/** INTERNAL. Never use as an API/DB boundary. Use parseEditDocument. */
export const EditDocumentCoreSchema = z.strictObject({
  schemaVersion: z.literal("1"),
  timebase: z.literal("ms"),
  source: SourceMediaSchema,
  output: OutputTargetSchema,
  video: VideoTrackSchema,
  audio: AudioTrackSchema,
  captions: CaptionTrackSchema,
  metadata: MetadataSchema,
});

export type EditDocumentV1 = z.infer<typeof EditDocumentCoreSchema>;
```

**Revision envelope (approved `PROP-02`).** `EditDocumentV1` is content-only and contains exactly `schemaVersion`, `timebase`, `source`, `output`, `video`, `audio`, `captions`, `metadata`. It must **not** contain `clipId`, `projectId`, `revision`, `hash`, `createdBy` or `createdAt`. The revision envelope owns:

```ts
export interface EditRevisionEnvelope {
  readonly id: string;          // revision row id (server-generated)
  readonly clipId: string;
  readonly projectId: string;
  readonly revision: number;
  readonly hash: string;        // revisionHash, 64 lowercase hex
  readonly createdBy: string | null;
  readonly createdAt: string;   // ISO-8601 UTC
  readonly document: EditDocumentV1;
}
```

### 1.2 `parseEditDocument` — the only validation entry point

```ts
export type DocumentError = {
  readonly code: string;          // closed union, see §14.1
  readonly message: string;       // safe, user-facing
  readonly path?: ReadonlyArray<string | number>;
};

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

/**
 * The ONLY accepted boundary. Runs strict-object parsing plus every cross-field
 * invariant (I-01…I-30 that are parse-enforceable) via superRefine.
 * The raw EditDocumentCoreSchema MUST NOT be used as an API/DB boundary (B-01).
 */
export function parseEditDocument(input: unknown): Result<EditDocumentV1, DocumentError>;
```

`parseEditDocument` performs, in order: strict-object parse (rejects unknown keys, `hash`, `clipId`, `projectId`, `revision`), then `superRefine` over §2.1 invariants, then the **write-boundary Unicode normalization** (NFC, preserving ZWJ/ZWNJ) on all user-visible strings **before** the value is returned for persistence or hashing (`PROP-08`). Normalization is a write-path obligation: a read path may verify NFC but must not silently re-normalize.

**Silent sources.** `source.hasAudio === false` requires `audio.kind === "none"`; `hasAudio === true` requires `audio.kind === "source"` with `sourceAssetId === source.assetId` (`B-02`). No silent media asset is invented.

**Rejected inputs.** `-0`, `NaN` and `Infinity` are rejected by the numeric refinements before canonicalization (`PROP-08`). Lone surrogates and invalid scalar sequences are rejected at the write boundary.

### 1.3 Decisions

| # | Design choice | Status |
|---|---|---|
| 1.1a | Documents are versioned and unknown versions are rejected, never coerced. | Derived from PRD (FR-014). |
| 1.1b | The v1 literal is `"1"`. | Recorded under owner's explicit delegation (`PROP-02`). |
| 1.2 | One canonical content document plus a separate server-owned revision envelope. | Approved by owner (`PROP-02`). |
| 1.3 | Integer-millisecond time with `*Ms` suffixes. | Approved by owner (`PROP-03`). |
| 1.4 | Half-open trim and top-left normalized crop on a 4-decimal grid. | Approved by owner (`PROP-04`). |
| 1.5 | `parseEditDocument` is the only boundary; the raw object schema is internal. | Derived from PRD (FR-014 determinism) + technical correction (`B-01`). |
| 1.6 | `Id` charset and document caps per `D1`. | Recorded under owner's explicit delegation (`D1`). |
| 1.7 | v1 has exactly one video segment starting at timeline 0. | Recorded under owner's explicit delegation (`D2`). |
| 1.8 | Audio is a discriminated union tied to `hasAudio`. | Technical correction (`B-02`). |
| 1.9 | `output` carries `profileId` + `profileVersion`; no `outputAspectRatio` literal. | Recorded under owner's explicit delegation (`PROP-11`). |

---

## 2. Invariants and enforcement

### 2.1 Invariant catalogue

Enforcement points: **Parse** = `parseEditDocument`/`superRefine`; **Repo** = repository/use-case; **DB** = database constraint; **Compiler** = pure EDL compiler; **API** = route middleware/authorization; **Test** = required test.

| ID | Invariant | Enforcement | Finding(s) |
|---|---|---|---|
| **I-01** | `document` is authorized for the route clip/project/tenant; envelope identity comes from the server, never the client. | API + Repo | B-09, H-20 |
| **I-02** | `source.assetId` is a `MediaAsset(kind="source")` in the same project/tenant whose `sha256` matches `source.sha256`. | Repo + DB | B-09, M-07 |
| **I-03** | `schemaVersion === "1"`; any other version is a typed hard failure. | Parse | B-15 |
| **I-04** | `segments.length === 1`. | Parse | B-14 |
| **I-05** | `sourceEndMs > sourceStartMs`; `durationMs === sourceEndMs - sourceStartMs`; `totalDurationMs` is derived, never persisted. | Parse + Compiler | H-14, H-15 |
| **I-06** | Timeline starts at 0; `timelineStartMs === 0` for the single segment. | Parse | B-14, H-15 |
| **I-07** | `0 <= sourceStartMs < sourceEndMs <= source.durationMs`; exact-end allowed; frame quantization per §3. | Parse + Compiler | H-14 |
| **I-08** | Crop is inside the frame, above the minimum size, and its **derived pixel** aspect matches the profile within `5e-4`. | Parse + Compiler | M-04 |
| **I-09** | `hasAudio === false ⇒ audio.kind === "none"`; `true ⇒ audio.kind === "source"` with matching asset. | Parse | B-02 |
| **I-10** | Mute overrides gain: effective gain `= muted ? -Infinity : gainDb`; a muted source still renders a silent AAC track. | Parse + Compiler | M-05 |
| **I-11** | Every cue has `endMs > startMs` and lies within `[0, totalDurationMs]`; cue ends are clamped to the quantized render end. | Parse + Compiler | H-14 |
| **I-12** | Cues do not overlap (`422 CAPTION_CUES_OVERLAP`). | Parse | `D3` |
| **I-13** | Cues are sorted by `(startMs, endMs, id)`; timing updates must preserve the invariant (re-sort) or fail. | Parse + Test | M-10 |
| **I-14** | Segment, cue and style IDs are unique within their arrays. | Parse | M-03 |
| **I-15** | Every `cue.styleId` and `defaultStyleId` resolves to exactly one style. | Parse | B-01 |
| **I-16** | Metadata keys match the reserved allowlist pattern and are bounded; only allowlisted metadata enters the hash. | Parse + Hash | M-02 |
| **I-17** | `revision` is a record/envelope field only and is excluded from the content hash. | Repo + Hash | B-06, D4 |
| **I-18** | Canonicalization is RFC 8785 JCS with defined array order, NFC, safe integers and no whitespace. | Hash + Test | B-06 |
| **I-19** | Stored revisions are re-verified: equal hash ⇒ compare canonical bytes; mismatch ⇒ `500 DOCUMENT_HASH_COLLISION`. | Repo | B-06, D4 |
| **I-20** | A command batch is atomic; failure at command `n` applies none; errors carry `commandIndex`; a no-op creates no revision. | Reducer + API | H-06 |
| **I-21** | `editRevision.clipId === renderJob.clipId`; `artifact.mediaAssetId` links a render asset; `artifact` belongs to the job. | Repo + DB | B-09 |
| **I-22** | `RenderJob.dedupeKey` is UNIQUE; concurrent creates resolve to one job; duplicate delivery does not create a second artifact. | DB + Repo | B-03 |
| **I-23** | Render status/progress use one vocabulary across TS, Prisma, API and SSE; indeterminate progress is `null`. | Parse + DB + API | B-04 |
| **I-24** | QA outcome maps deterministically to render status; QA `fail` ⇒ `failed`, never `completed`. | QA + API | B-12 |
| **I-25** | Download issuance authorizes caller + resource; delivery uses short-lived, non-cacheable URLs with safe headers. | API | H-11, A-04 |
| **I-26** | Every ID used in a path matches `D1`; separators/control chars are rejected before path construction. | Parse + Compiler | B-08 |
| **I-27** | Caption text cannot inject ASS override blocks, drawing commands or escaping line breaks; it is escaped or rejected. | Parse + Serializer | B-11, M-09 |
| **I-28** | Errors use a closed taxonomy; public errors never contain stderr, paths, provider text or storage keys. | API + Repo | H-10 |
| **I-29** | `profileVersion`/`profileHash`/`rendererVersion` appear in provenance, dedupe key and output key. | Repo + Compiler | B-05, H-08 |
| **I-30** | The idempotency key exists only in the `Idempotency-Key` header, with defined precedence/conflict/replay. | API | H-16 |

### 2.2 Enforcement points

| Layer | Owns |
|---|---|
| **Shared edit-document** | I-03…I-20 (parse/hash), I-26/I-27 (validation), pure reducers/selectors. |
| **Repository/use-case** | I-01, I-02, I-19, I-21, I-22, I-24, I-29, I-30. |
| **Database** | I-22 (`dedupeKey` UNIQUE), I-21 (FK constraints), revision `UNIQUE(clipId, revision)`, `UNIQUE(clipId, idempotencyKey)`. |
| **Compiler** | I-05…I-11, I-26, I-27, I-29. |
| **API** | I-01, I-23, I-25, I-28, I-30. |
| **Test** | Cross-tenant matrix, concurrency, golden argv, ASS metacharacters, Arabic corpus, path traversal, restart/interrupt. |

**Rule:** no cross-aggregate invariant (I-01, I-02, I-21, I-22, I-25) relies on the editor UI. They are enforced in the repository/use-case and, where possible, the database.

---

## 3. Integer-millisecond timing

**Half-open trim:** `[sourceStartMs, sourceEndMs)`. `0 <= sourceStartMs < sourceEndMs <= source.durationMs`. An interval may end exactly at `durationMs`; the last rendered instant is determined by frame quantization, not by the document (`PROP-04` clarification 1).

**Derived duration:** `segment.durationMs = sourceEndMs - sourceStartMs` (rejected if unequal); `totalDurationMs = sum(durationMs)` (with one segment, equal to the segment duration). `totalDurationMs` is **never** persisted in the document.

**Frame quantization at compile time** (profile fps `f`):

```
startFrame = floor(sourceStartMs * f / 1000)
endFrame   = ceil (sourceEndMs   * f / 1000)
clamp endFrame to the source frame count
```

Start never moves later and end never moves earlier, so quantization never cuts content. Each boundary moves `< 1` frame; rendered duration is never shorter and grows `< 2` frames. **No keyframe snapping.** QA tolerance: rendered duration in `[totalDurationMs, totalDurationMs + ceil(2000 / fps)]` integer ms (`O9`, `D9`, §12.3).

**`sourceTimeAt` semantics:** `sourceTimeAt(totalDurationMs)` returns `null` (end-exclusive); it never wraps or clamps. Gaps are invalid documents, not runtime cases, because contiguity is enforced.

**Cue clamp:** a cue may end exactly at `totalDurationMs`; if quantization shortens the rendered duration, the compiler clamps cue ends so no caption event extends past the render (tested).

**Status:** `intermediate` — half-open trim Approved by owner (`PROP-04`); quantization/localization Recorded under owner's explicit delegation (`O9`).

---

## 4. Trim, crop and 9:16 composition

**Crop geometry.** Crop is a top-left normalized rectangle on the 4-decimal grid: `x,y ∈ [0,1]`, `width,height ∈ (0,1]`, `x+width ≤ 1`, `y+height ≤ 1`.

**Derived pixel crop** (compiler):

```
cropW0 = width  * source.width
cropH0 = height * source.height
require |(cropW0 / cropH0) - (profile.width / profile.height)| <= 5e-4   // 422 CROP_ASPECT_MISMATCH
cropW  = max(2, roundToEven(cropW0))
cropH  = max(2, roundToEven(cropH0))
cropX  = round(x * source.width);  cropY = round(y * source.height)
clamp cropX/cropY so [cropX, cropX+cropW] and [cropY, cropY+cropH] stay inside the frame
```

Because even rounding can shift the ratio by `< 1 px`, the compiler then applies:

```
scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920
```

which removes at most one edge pixel and never distorts.

**Aspect rule.** The crop must already match the output aspect within `5e-4`; a mismatch is `422 CROP_ASPECT_MISMATCH`. The compiler never silently expands, pads or centre-crops a mismatched rectangle. The ratio test is evaluated on the **derived pixel** rectangle (`cropW0/cropH0`), not the normalized `width/height`, because normalized units are source-dimension-relative; this is the dimensionally correct reading of the approved `PROP-04` follow-up (`TECH-18`). The tolerance is applied **before** even-pixel rounding; the subsequent `scale`+`crop` absorbs the `< 1 px` shift.

**Minimum size.** `cropW0 ≥ 2` and `cropH0 ≥ 2` are required; near-zero rectangles are rejected (`M-04`).

**Status:** crop convention Approved by owner (`PROP-04`); aspect mapping and even-pixel mapping Recorded under owner's explicit delegation (`PROP-04` follow-up / `TECH-18`); dimensions profile-driven per `PROP-11`.

---

## 5. Typed edit commands and reducer

### 5.1 Command union

Request envelope (server-authoritative, `PROP-06`):

```ts
export interface EditRequest {
  readonly baseRevision: number;     // optimistic concurrency token
  readonly commands: readonly EditCommand[]; // max 100 (D1)
}

export type EditCommand =
  | { type: "SetClipRange";     segmentId: Id; sourceStartMs: number; sourceEndMs: number }
  | { type: "SetCropRect";      crop: NormCropRect }
  | { type: "AddCaptionCue";    cue: CaptionCue }
  | { type: "DeleteCaptionCue"; cueId: Id }
  | { type: "UpdateCaptionText"; cueId: Id; text: string }
  | { type: "UpdateCaptionTiming"; cueId: Id; startMs: number; endMs: number }
  | { type: "SetCaptionStyle";  style: CaptionStyle }
  | { type: "SetCaptionCueStyle"; cueId: Id; styleId: Id }
  | { type: "SetCueDirection";  cueId: Id; direction: "rtl" | "ltr" }
  | { type: "SetAudioGain";     gainDb: number; muted: boolean }
  | { type: "SetOutputProfile"; profileId: Id };
```

**Command rules:**
- `baseRevision` is request-level only; there is no per-command `CommandBase` (`CP-15`, `L-01`).
- `SetClipRange` in v1 requires `segmentId` to be the only segment; `timelineStartMs` stays `0`; no second segment may be created (`D2`).
- `AddCaptionCue` requires a unique `id` and an explicit `direction`; `DeleteCaptionCue` requires an existing `id`; `UpdateCaptionTiming` re-sorts cues or fails on overlap.
- `SetCaptionStyle` replaces the style with the same `id` if present, otherwise appends; `id` is immutable; style array order is not semantic and is canonicalized by `id` (`CP-20`).
- `SetOutputProfile` carries `profileId`; the server resolves the immutable registry and writes `{ profileId, profileVersion }`; a client cannot pin a retired version.
- No command carries a hash, identity, storage key, filter text or media path.
- `SetCaptionCueLanguage` and a cue-mute command are **not** in the approved `PROP-05` union; `language` is provenance and `direction` is the rendering input. Adding either is a future command, not a hidden M1 omission (`CP-18` applied with modification).

**Status:** Recorded under owner's explicit delegation (`PROP-05` option b).

### 5.2 Reducer semantics

```ts
export interface ReducerDeps { readonly profiles: ProfileRegistryView } // pure lookup, no I/O

export function applyCommands(
  doc: EditDocumentV1,
  commands: readonly EditCommand[],
  deps: ReducerDeps,
): Result<EditDocumentV1, CommandError>;
```

The reducer is pure: no I/O, no clock, no random. `SetOutputProfile` validates against the injected read-only registry view (`H-07`). A command that produces no change is a **no-op** and creates no revision.

### 5.3 Batch atomicity and command errors

```ts
export interface CommandError {
  readonly code: string;
  readonly message: string;
  readonly commandIndex: number;       // index in the request batch (H-06)
  readonly path?: ReadonlyArray<string | number>;
}
```

A batch is **all-or-nothing**: if command `n` fails, commands `1…n-1` are discarded and **no revision is written**. A failed batch returns `422 INVALID_COMMAND` (schema) or `422 DOCUMENT_INVALID` (cross-field). A no-op batch returns the current revision with `200` and writes nothing.

**Idempotency (`I-30`, `H-16`):** `Idempotency-Key` is header-only. A repeated key with the same request-body hash returns `200` with the original revision/job; a repeated key with a different body returns `409 IDEMPOTENCY_KEY_CONFLICT` and writes nothing. A missing header is allowed but provides no replay protection and is persisted as `null`.

---

## 6. Immutable revisions and canonical hashing

### 6.1 Canonicalization (RFC 8785 JCS)

Hash input is **exactly** the validated, NFC-normalized content `EditDocumentV1`; all envelope/audit fields are excluded (`PROP-02`, `PROP-07`, `PROP-08`, `D4`).

Rules:
1. RFC 8785 JCS: UTF-16 code-unit key ordering, ECMAScript number serialization, no insignificant whitespace, UTF-8 output bytes.
2. **Array order is significant and fixed:** `video.segments` in timeline order; `captions.cues` sorted by `(startMs, endMs, id)`; `captions.styles` sorted by `id`. Canonicalization does not reorder arrays; it requires them already in canonical order (enforced by I-13/I-14 and the reducer).
3. **Unicode:** NFC normalization at the write boundary before persistence and hashing, preserving ZWJ (U+200D) and ZWNJ (U+200C). The stored document and hashed document cannot differ.
4. **Numbers:** safe integers; crop on the 4-dp grid; source `fps` is a finite positive provenance number and is **not** used for quantization; the v1 profile fps is the fixed integer `30` and is the only fps used for quantization. `-0`, `NaN`, `Infinity` are rejected before canonicalization.
5. No whitespace; no passes over metadata except allowlisted bounded keys.

**Status:** Approved by owner (`PROP-08`). The canonicalizer is implemented once in the shared module (`TECH-17`).

### 6.2 Hash contract and three hash domains

```ts
export interface DigestPort { (utf8: Uint8Array): Promise<string> } // server: node:crypto SHA-256; web: WebCrypto

export function canonicalizeDocument(doc: EditDocumentV1): Uint8Array;      // pure JCS UTF-8
export function computeDocumentHash(bytes: Uint8Array, digest: DigestPort): Promise<string>; // 64 lowercase hex
```

The shared module imports neither `node:crypto` nor browser APIs; the digest is injected (`TECH-17`). The server computes the hash; the client can never supply it (`PROP-07`).

**Three distinct hash domains** (`PROP-10`), named distinctly in every DTO/log/audit:

| Domain | Input bytes | Meaning |
|---|---|---|
| `revisionHash` (`EditRevision.hash`) | JCS of content `EditDocumentV1` | canonical edit content (non-unique; scoped dedupe) |
| `sha256` (`MediaAsset.sha256`) | actual stored bytes | byte identity of a media object |
| `artifactHash` (`Artifact.hash`) | JCS of `ArtifactManifest` | logical artifact identity; **not** the media bytes' SHA-256 |

`ArtifactManifest = { type, version, mediaSha256: string | null, payload: object | null }`; render ⇒ `{ type:"render", version:1, mediaSha256:"<hex>", payload:null }`; `artifactHash = sha256(JCS(manifest))` (`D5`).

`EditRevision.hash` is **non-unique** (identical content across clips is valid). Dedupe is scoped by clip + revision hash + effective profile + renderer version (`PROP-07`).

### 6.3 Collision policy and read-time verification

- **Documents:** when a stored revision hash equals a newly computed hash, the server compares the **canonical bytes**. Equal bytes ⇒ same content; different bytes ⇒ hard failure `500 DOCUMENT_HASH_COLLISION`, no overwrite, security alert (`D4`).
- **Media:** dedupe trusts `MediaAsset.sha256` + byte length + recorded probe metadata. A full byte-for-byte media comparison is **not** performed in M1 and must not be claimed (`D4`).
- **Read-time verification:** the hash is recomputed and verified at least **before a render consumes a revision**, and optionally on `GET /edits/:revision` (technical closure). A mismatch fails closed and refuses to render.

### 6.4 Golden vectors

Normative vectors with fixture inputs and byte counts are in **Appendix E**. Reproduction: `computeDocumentHash(canonicalizeDocument(doc), serverDigest)`.

---

## 7. Persistence — MediaAsset, Artifact, EditRevision, RenderJob, UsageEvent

### 7.1 Prisma models (additive; M1 migration)

This corrects `05-DATA-MIGRATION.md`: `EditRevision → GeneratedClip` is **Restrict** (not Cascade), `EditRevision.idempotencyKey` is added, `Artifact.projectId` is added, and `RenderJob` gains the dedupe/lease/version/QA columns. `GeneratedClip` remains the clip aggregate; there is **no** `RenderArtifact` model (`PROP-09`, `PROP-10`).

```prisma
model GeneratedClip {                 // existing model; add inverse relations only
  // ...existing fields unchanged...
  editRevisions EditRevision[]
  renderJobs    RenderJob[]
}

model MediaAsset {
  id          String   @id @default(uuid())
  projectId   String?  // index-only scoping (no FK); orphans preserved
  kind        String   // "source" | "render" | ...
  bucket      String
  storageKey  String
  sha256      String
  bytes       BigInt
  contentType String
  probeJson   Json?
  createdBy   String?
  createdAt   DateTime @default(now())
  artifacts   Artifact[]
  @@index([projectId])
  @@index([sha256])
  @@index([kind])
}

model Artifact {
  id               String   @id @default(uuid())
  projectId        String?  // added: scoping convenience; not a substitute for the clip join
  type             String   // "render" in M1
  version          Int
  hash             String   // artifactHash (canonical manifest)
  payload          Json?    // null for render (D5)
  mediaAssetId     String?
  stageExecutionId String?  // added in M3A
  createdAt        DateTime @default(now())
  mediaAsset       MediaAsset? @relation(fields: [mediaAssetId], references: [id], onDelete: Restrict)
  renderJobs       RenderJob[]
  @@index([projectId])
  @@index([type])
  @@index([hash])
}

model EditRevision {
  id             String   @id @default(uuid())
  clipId         String
  revision       Int
  hash           String   // revisionHash (non-unique)
  document       Json     // validated content-only EditDocumentV1
  idempotencyKey String?  // added: unique per clip when non-null
  createdBy      String?  // nullable for legacy/system revisions
  createdAt      DateTime @default(now())
  clip           GeneratedClip @relation(fields: [clipId], references: [id], onDelete: Restrict)
  renderJobs     RenderJob[]
  @@unique([clipId, revision])
  @@unique([clipId, idempotencyKey])
  @@index([hash])
}

model RenderJob {
  id                String   @id @default(uuid())
  clipId            String
  editRevisionId    String
  artifactId        String?
  dedupeKey         String   @unique
  rendererVersion   String
  profileId         String
  profileVersion    Int
  profileHash       String
  status            String   @default("queued")
  progress          Int?     // null = indeterminate
  attempt           Int      @default(1)
  maxAttempts       Int      @default(3)
  lockedBy          String?
  leaseExpiresAt    DateTime?
  heartbeatAt       DateTime?
  cancelRequestedAt DateTime?
  qaOutcome         String?
  qaReport          Json?
  qaCheckedAt       DateTime?
  errorCode         String?
  errorMessage      String?  // sanitized, capped
  bullJobId         String?
  createdAt         DateTime @default(now())
  startedAt         DateTime?
  completedAt       DateTime?
  clip              GeneratedClip @relation(fields: [clipId], references: [id], onDelete: Restrict)
  editRevision      EditRevision @relation(fields: [editRevisionId], references: [id], onDelete: Restrict)
  artifact          Artifact? @relation(fields: [artifactId], references: [id], onDelete: SetNull)
  @@index([clipId])
  @@index([status])
  @@index([leaseExpiresAt])
}

model UsageEvent {
  id          String   @id @default(uuid())
  clipId      String?
  renderJobId String?
  kind        String
  bytes       BigInt?
  durationMs  Int?
  createdAt   DateTime @default(now())
  @@index([renderJobId])
  @@index([createdAt])
}
```

**Type enforcement:** `Artifact.type` and `MediaAsset.kind` are DB `String` columns; the application validates them against closed unions. The database does not enforce those unions, so the specification must not claim a DB-level enum for them (`H-01` is corrected by making the application boundary strict, not by pretending the column is an enum).

**Delete contract (`PROP-09`):** `GeneratedClip` deletion returns `409 EDIT_HISTORY_REQUIRES_RETENTION` when the clip has any `EditRevision`; project deletion returns the same code when any descendant clip has a revision. The revision/job `Restrict` constraints are the backstop for clip-level deletion; an FK violation maps to the same code. The legacy `DELETE /clips/:clipId` (legacy `Clip` model) is unchanged and has no revisions. **Project-level caveat:** the legacy `Project → GeneratedClip` FK remains `onDelete: Cascade` in M1, so the database does **not** independently backstop a project-level cascade. Project deletion relies on the repository guard returning `409` before the delete. Changing that FK is deferred with the retention policy (`O3`/`O4`, M6). Do not claim database-level protection for project deletion.

### 7.2 Persistence projection vs public DTO

| Type | Contains | Never serialized to a client |
|---|---|---|
| `MediaAssetRecord` | id, projectId, kind, bucket, storageKey, sha256, bytes, contentType, probeJson, createdBy, createdAt | yes (contains bucket/storageKey) |
| `MediaAssetDto` | id, kind, sha256, bytes (`ByteCountString`), contentType, probeSummary, createdAt | no (safe for API) |
| `ArtifactRecord` | full row incl. payload | yes |
| `ArtifactDto` | id, type, version, artifactHash, mediaAssetId, createdAt | no |
| `RenderJobRecord` | full row incl. lockedBy/lease/error | yes |
| `RenderJobDto` | id, status, progress, profile identity, qaOutcome, sanitized errorCode/message, timestamps | no |

`H-02` is closed by this split: public responses expose asset IDs, checksums, probe summaries and authorized URLs only — never `storageKey`/`bucket`.

### 7.3 Media-backed artifact write flow

Object storage and the relational database cannot share one ordinary atomic transaction. The approved flow (`PROP-10` term 4) is:

1. **Stage** the object under a server-generated temporary key.
2. **DB transaction:** insert `MediaAsset`, `Artifact` and link `RenderJob.artifactId` consistent with the job.
3. **Compensate** on failed persistence: delete the staged object; never leave a DB row referencing a missing object or an orphaned object referenced by a terminal job.
4. Mark the job terminal only after both sides are consistent.

It is explicitly **not** claimed that the database transaction makes the upload atomic.

### 7.4 Tenant scoping

`MediaAsset`/`Artifact`/`RenderJob` do not carry a trusted tenant column used for authorization. Every read joins through the clip/project ownership path (`TECH-13`): route clip → `GeneratedClip.projectId` → `Project.userId`/org. `MediaAsset.projectId` and `Artifact.projectId` are scoping conveniences, not the authorization source.

---

## 8. Render profile registry and compiler boundary

### 8.1 Immutable versioned registry — `vertical-1080x1920` v1

The profile is code-defined, immutable and hashed (`PROP-11`, `PROP-18`). Published entries are never edited; any change is a new `version` with a new `profileHash`.

```ts
export const RENDER_PROFILES = {
  "vertical-1080x1920": {
    1: { /* canonical object below */ },
  },
} as const;

export interface RenderProfile {
  readonly id: "vertical-1080x1920";
  readonly version: 1;
  readonly width: 1080;
  readonly height: 1920;
  readonly fps: 30;                       // fixed in the v1 profile; the only fps used for quantization
  readonly video: {
    readonly codec: "h264";
    readonly profile: "high";
    readonly level: "4.0";
    readonly pixelFormat: "yuv420p";
    readonly bitrateKbps: 8000;
    readonly maxBitrateKbps: 8000;
    readonly bufsizeKbps: 16000;
    readonly keyframeIntervalFrames: 60;  // 2 s at 30 fps (M-11)
    readonly preset: "medium";
    readonly colourPrimaries: "bt709";
    readonly colourTransfer: "bt709";
    readonly colourMatrix: "bt709";
    readonly colourRange: "tv";
    readonly sampleAspectRatio: "1:1";
  };
  readonly audio: {
    readonly codec: "aac"; readonly profile: "lc"; readonly bitrateKbps: 128;
    readonly sampleRateHz: 48000; readonly channels: 2; readonly keepSilentWhenMuted: true;
  };
  readonly container: { readonly format: "mp4"; readonly faststart: true };
  readonly safeArea: {
    readonly caption: { x: 0.06; y: 0.64; width: 0.88; height: 0.28 };
    readonly title:   { x: 0.06; y: 0.05; width: 0.88; height: 0.12 };
  };
  readonly maxDurationMs: 90000;
}
```

**Duration policy:** `totalDurationMs > maxDurationMs` ⇒ `422 DOCUMENT_EXCEEDS_MAX_DURATION`; never truncated. `90000` is an editorial/document cap, not a platform hard limit. Frame quantization may add up to 2 frames; platform-specific delivery limits are checked later under `O8`/M5 (`PROP-18`).

### 8.2 `profileHash` and `rendererVersion`

- **`profileHash`** = `sha256(JCS(profile))`, 64 lowercase hex, computed once at build/test and verified by test. Golden vector in Appendix E.
- **`rendererVersion`** = `sha256(JCS({ ffmpegVersion, ffmpegBuild, libassVersion, libx264Version, aacEncoder, fontSetSha256, threadPolicy, containerImageDigest }))`, 64 hex, computed at worker start from the actual binaries and the `O10` font-set hash (`TECH-05`). The exact values are **unverified** until `TECH-06`.

Both are recorded on `RenderJob` and included in provenance, the dedupe key and the output key (`I-29`).

### 8.3 Compiler contract

```ts
export interface ResolvedAssets {
  readonly ffmpegPath: string;
  readonly ffprobePath: string;
  readonly sourcePath: string;     // server-resolved from MediaAsset.storageKey
  readonly assFilePath: string;    // server-generated
  readonly fontsDir: string;       // bundled font dir (O10)
  readonly tempDir: string;        // server-generated, per-job
}

export type FilterNode =
  | { kind: "trim"; startMs: number; endMs: number }
  | { kind: "setpts" }
  | { kind: "crop"; w: number; h: number; x: number; y: number }
  | { kind: "scale"; w: number; h: number; mode: "force_original_aspect_ratio=increase" }
  | { kind: "pad"; w: number; h: number }
  | { kind: "ass"; path: string }
  | { kind: "volume"; gainDb: number; muted: boolean }
  | { kind: "anullsrc" }
  | { kind: "concat" };            // reserved; emits nothing in M1 (D6)

export type CompileResult =
  | { readonly ok: true;  readonly argv: readonly string[]; readonly plan: readonly FilterNode[] }
  | { readonly ok: false; readonly code: CompileFailureCode; readonly message: string };

export function compile(
  doc: EditDocumentV1,
  profile: RenderProfile,
  assets: ResolvedAssets,
): CompileResult;
```

`filterComplex: string` is **removed** from the public result (`B-07`, `CP-31`). Only the compiler converts `FilterPlan` to a filter string internally. Golden tests assert both `plan` and `argv`.

### 8.4 Resource limits and resolved assets

`-nostdin -hide_banner -loglevel error -progress pipe:1`, `-threads`/`-filter_threads` from config, `-max_muxing_queue_size`, `-y` (or a server-generated unique output path), and a per-job timeout. None of these values come from the client (`CP-32`).

**Status:** registry Approved under delegation (`PROP-11`); constants Approved under delegation (`PROP-18`); compiler boundary Approved under delegation (`PROP-12`); `rendererVersion` composition fixed but values unverified (`TECH-05`/`TECH-06`).

---

## 9. Safe FFmpeg compilation

### 9.1 Boundary rules

1. `child_process.execFile` only; **no shell**.
2. Executable, temp dir, font dir and output path are server-resolved.
3. Caption text appears only in a server-generated ASS file; never in `argv`.
4. IDs used in paths must match `D1`; paths are allowlisted/encoded.
5. An unsupported document/profile combination fails **before** spawn (`UNSUPPORTED_FEATURE`); never a partially built command.
6. No client-supplied path, filename, filter text or font path.

### 9.2 Typed filter plan → argv

Representative target argv (exact flags are golden-tested, not asserted here):

```
ffmpeg -nostdin -hide_banner -loglevel error -progress pipe:1 -y
  -ss <startSeconds> -to <endSeconds> -i <sourcePath>
  -vf "ass=<escapedAssPath>"            # caption burn-in, server path
  -filter_complex "<plan compiled internally>"
  -map "[v]" -map "[a]"
  -c:v libx264 -profile:v high -level 4.0 -pix_fmt yuv420p
  -b:v 8000k -maxrate 8000k -bufsize 16000k -g 60 -preset medium
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv
  -c:a aac -profile:a aac_low -b:a 128k -ar 48000 -ac 2
  -movflags +faststart <outputPath>
```

Every element is a separate argv string. Asserting `argv` (not a shell string) is mandatory.

### 9.3 Escaping and path safety

- Filter-option values escape `:`, `,`, `'`, `\`, `[`, `]` per FFmpeg filter syntax; prefer generated filter-script files over concatenation for complex graphs (`CP-33`).
- IDs never reach a path; object keys are built from validated `projectId`/`clipId`/`revisionHash`/`profileHash`/`rendererVersion` segments that are themselves allowlisted (`CP-35`).
- `subtitles`/`ass` paths are passed as a single argv element, never interpolated into a shell string.

**Output key (immutable):**

```
renders/{projectId}/{clipId}/{revisionHash}/{profileId}/{profileVersion}/{rendererVersion}.mp4
```

An existing key is never overwritten (`CP-35`).

### 9.4 Failure taxonomy (closed)

`CompileFailureCode = "ASSET_MISSING" | "PROFILE_MISMATCH" | "CROP_ASPECT_MISMATCH" | "UNSUPPORTED_FEATURE" | "EXEC_FAILED" | "TIMEOUT" | "INTERNAL"` (`M-13`).

Mapping to the API `code` in §14.1: `ASSET_MISSING → SOURCE_MEDIA_UNAVAILABLE`; `PROFILE_MISMATCH`/`UNSUPPORTED_FEATURE → DOCUMENT_INVALID`; `CROP_ASPECT_MISMATCH → CROP_ASPECT_MISMATCH`; `EXEC_FAILED`/`TIMEOUT`/`INTERNAL → INTERNAL`. No compile failure code is returned verbatim to a client.

---

## 10. Arabic and English captions, RTL

> **No production-readiness claim.** M1 does **not** claim Arabic shaping/RTL is production-ready until the `O10` font/licence condition and the Arabic/mixed golden corpus pass (§10.5, Appendix B). The current repository uses SRT + `subtitles=`/`drawtext` with system font paths; there is no ASS writer and no verified libass path (`A-03`). ASS is net-new M1 work.

### 10.1 Caption data model

Per-cue `direction: "rtl" | "ltr"` is required; `"auto"` is removed (`D7`). `language: "ar" | "en" | "und"` is provenance and font/shaping-selection input, not a direction decider. Each cue has exactly one `styleId`; styles are keyed by `id`.

**Mixed-run scope (explicit M1 delta).** v1 cues are single-direction paragraphs: embedded Latin/Arabic inside a cue keeps Unicode bidi ordering under the cue's declared direction, but the model does **not** support independent per-run direction/style segments. This is an explicit acceptance delta against PRD FR-013 corpus items 3/5/9 (mixed run, mixed-direction line, mid-sentence code-switch) until mixed-run support is designed (`H-17`). M1 must not claim full mixed-run support.

### 10.2 Direction and shaping policy

- Direction is explicit per cue; the renderer never guesses (`D7`).
- Paragraph alignment uses the cue `direction`; embedded opposite-script runs rely on libass/Unicode bidi shaping.
- Arabic letter joining/shaping is delegated to libass + the bundled font; `rendererVersion` includes the font-set hash so a font change is a different render.
- ZWJ/ZWNJ are preserved through NFC (`PROP-08`).
- Punctuation and number directionality follow Unicode bidi; no hand-rolled reordering.

### 10.3 ASS serializer

`writeAss(cues, styles, profile) → ASS` must:
1. Escape `\` → `\\`, `{` → `\{`, `}` → `\}`, CR/LF → `\N`; strip other control characters. Never allow a user-generated override block (`CP-21`, `M-09`).
2. Set `PlayResX=1080`, `PlayResY=1920`; convert `fontSizePx` (output px) to ASS script units consistently; wrap width derived from `safeArea.caption`.
3. Map `fontFamilyKey` to a bundled font file (never a client path); `fontsdir` points at bundled fonts.
4. Emit one `Dialogue` line per cue with clamped times; styles map `alignment` to ASS alignment codes; outline/primary colours converted to `&HBBGGRR&`.
5. Golden-frame tests for Arabic-only, English-only, mixed-direction and metacharacter cues (`TECH-07`).

**Status:** ASS escaping — Proposed — owner approval required until `TECH-07` passes; serializer shape is technical.

### 10.4 Font registry and licensing (`O10`, conditional)

Bundle **Noto Sans Arabic** (Regular, Bold) and **Inter** (Regular, Bold) under `apps/api/assets/fonts/` with upstream `OFL.txt`, recorded version and per-file SHA-256. `rendererVersion` includes the font-set hash. Fonts are referenced only by registry key. **No system-font fallback.** If licence/file verification fails, Arabic is removed from the M1 claim (owner scope decision) — do not silently substitute.

**Status:** Conditionally resolved (`O10`): decided subject to licence/file verification before M1-07.

### 10.5 Arabic claim gate

Arabic/RTL may be claimed only when all of the following pass: FFmpeg has libass (`TECH-06`); bundled fonts verified (`O10`); ASS serializer passes metacharacter and `PlayRes` tests (`TECH-07`); golden frames pass for Arabic-only, English-only and mixed-direction cues. Until then, M1 claims "explicit-direction caption plumbing with Arabic pending verification."

---

## 11. Render lifecycle, idempotency, retries, cancellation, progress

### 11.1 State machine

```
queued  → running → completed | completed_with_warnings | failed | cancelled | interrupted
queued  → cancelled
running → queued        (transient retry with attempt + 1, attempts remain)
running → interrupted   (lease lost and attempts exhausted)
```

- `cancelling` is **not** a status; it is derived from `cancelRequestedAt != null` while `running` (`X-02`).
- `interrupted` is reached only from `running` with no attempt remaining; a lost lease with attempts remaining returns to `queued` (`D8`).
- `completed_with_warnings` is a terminal success with a non-blocking QA anomaly (`PROP-13`, `PROP-14`).
- `interrupted` is the **terminal** status used only when a lease is lost and no attempt remains (`errorCode = INTERRUPTED_LEASE_EXPIRED`); while attempts remain the same row returns to `queued` with `attempt + 1`. `needs_review` is **not** a render status in M1: a QA `fail` is `failed` with `qaOutcome = "fail"`.
- Progress: `progress Int?` in `[0,100]`; `null` = indeterminate; monotonic within an attempt; reset on retry; never invented (`X-03`).

**Status:** Recorded under owner's explicit delegation (`PROP-13`).

### 11.2 Dedupe and uniqueness

Exact dedupe key:

```
render:${clipId}:${revisionHash}:${profileId}:${profileVersion}:${profileHash}:${rendererVersion}
```

Persisted on `RenderJob.dedupeKey` with a UNIQUE constraint. Duplicate delivery is a no-op: return the existing job, never a second concurrent job. A duplicate create returns `200` with the existing job; a newly created job returns `201`. Dedupe is scoped exactly as `PROP-07`; no global hash-only reuse. A retry keeps the same row/key and increments `attempt`. The job-to-artifact link is a compare-and-set on `artifactId IS NULL`, so a second completion attempt cannot attach a second artifact to one job.

**Global slot:** a database-backed global render slot (advisory lock or single-row lease) plus the per-job lease. M1 default global cap = 1, deployment-configurable; `OD-4` concurrency 1 is per process (`TECH-09`).

### 11.3 Lease, cancel, retry, restart

- `RenderJob` gains `lockedBy`, `leaseExpiresAt`, `heartbeatAt`, `attempt`, `maxAttempts`, `cancelRequestedAt`.
- Attempts: max **3** total; retry only transient classes (storage/network I/O, DB deadlock/serialization, non-cancellation process termination). Never retry validation, compile, unsupported profile, QA `fail`, cancellation or authorization.
- Backoff: 2 s, 8 s, ±20 % jitter, cap 60 s; no retry after the third failure.
- Shutdown: SIGTERM to the child, **10 s** grace, then SIGKILL. A shutdown that leaves the job unclean resets the same row to `queued` with `attempt + 1` when attempts remain; it becomes terminal `interrupted` only when no attempt remains. A shutdown never records `completed`/`completed_with_warnings`.
- Lease: heartbeat every 15 s; TTL 60 s; claim/reclaim is compare-and-set on `(id, leaseExpiresAt, attempt)`. Any worker may reclaim an expired lease. Lost worker ⇒ reset the same row to `queued` with `attempt + 1` if attempts remain; otherwise terminal `interrupted` with `INTERRUPTED_LEASE_EXPIRED`.
- Cancellation is cooperative and never a retry. A `queued` job cancels immediately to `cancelled`; a `running` job sets `cancelRequestedAt` and the worker transitions to `cancelled` only after the child is stopped and temp files are cleaned.
- Partial files are cleaned up or registered atomically (staged upload per §7.3).

**Status:** Recorded under owner's explicit delegation (`D8`).

### 11.4 Progress and events

Closed stage vocabulary shared with the pipeline. SSE `/events` requires the same authorization as the render GET, sends `Cache-Control: no-store`, heartbeats and reconnect semantics per `TECH-10` (open).

---

## 12. QA and FFprobe

### 12.1 QA schema

```ts
export const QaCheckSchema = z.strictObject({
  checkId: z.enum([
    "FILE_READABLE","CONTAINER_MP4","VIDEO_CODEC_H264","PIXEL_FORMAT_YUV420P",
    "DIMENSIONS_EXACT","SAR_1_1","FPS_MATCH","AUDIO_PRESENT","AUDIO_AAC_LC",
    "AUDIO_48K_STEREO","DURATION_TOLERANCE","CAPTION_TRACK_RENDERED","CAPTION_SAFE_AREA",
    // S-D D1 — M5 (FR-016 completion)
    "BLACK_FRAME","FROZEN_FRAME","AUDIO_CLIP","LOUDNESS","AV_SYNC",
    "OCR_LEGIBILITY","PIXEL_NONBLANK","SUBTITLE_STREAM",
  ]),
  status: z.enum(["pass","warn","fail"]),
  expected: z.string().max(200),
  observed: z.string().max(200),   // sanitized; no paths/stderr
  message: z.string().max(300).nullable(),
});

export const QaReportSchema = z.strictObject({
  version: z.literal(1),
  outcome: z.enum(["pass","pass_with_warnings","fail"]),
  checks: z.array(QaCheckSchema).max(32),
  artifactHash: Sha256Hex,
  profileHash: Sha256Hex,
});
```

`QaReport` is a Zod schema; `evidence`/`observed` never contain paths, stderr or storage keys (`M-15`). Stored inline on `RenderJob` (`qaOutcome`, `qaReport`, `qaCheckedAt`); no `QualityReport` table in M1 (`D9`).

### 12.2 M1 QA scope + M5 completion (S-D D1)

**In M1 (blocking unless marked warn):** file opens; container `mp4`; video `h264`/`yuv420p`; dimensions exactly 1080×1920; SAR 1:1; fps = profile; audio stream present, AAC-LC, 48000 Hz, 2 ch; duration within tolerance; caption track rendered (expected cue count in the compiled plan); every caption rectangle inside `safeArea.caption`.

**M5 (implemented — S-D D1; the former FR-016 delta `B-12`/`P-04` closes):**
- `BLACK_FRAME` / `FROZEN_FRAME` — `blackdetect`/`freezedetect` over the
  render; time inside the first/last 0.25 s is tolerated (fades); >20 % of
  the duration ⇒ blocking `fail`, any remainder ⇒ `warn`.
- `AUDIO_CLIP` — `volumedetect` peak ≥ −0.1 dBFS ⇒ `warn` (non-blocking).
- `LOUDNESS` — `loudnorm` integrated loudness outside **[−24, −9] LUFS**
  ⇒ `warn`; a silent track (peak ≤ −60 dB) passes trivially.
- `AV_SYNC` — ffprobe stream `start_time` delta beyond **two frame
  periods** ⇒ blocking `fail`; unmeasurable offsets ⇒ `warn`.
- `PIXEL_NONBLANK` (M1-11) — one gray frame at the longest cue's midpoint,
  cropped to the caption safe rect; white-glyph coverage outside
  **[0.02 %, 60 %]** ⇒ `warn` (contrast-based, warn-only).
- `OCR_LEGIBILITY` — tesseract on the same band vs the expected cue text
  (Dice ≥ 0.5); **appended only when `OCR_PATH` configures an engine** —
  an absent tool means "not applicable", never "verified"; mismatch or
  engine failure ⇒ `warn`.
- `SUBTITLE_STREAM` — a soft subtitle stream on the burned-in profile ⇒
  `warn`.

M5 analysis failures are always `warn` (fail-soft): a media-analysis
problem can never fail a render the M1 gate verified. Thresholds and the
warn/fail marks are recorded in `qa-warnings.md` D-QA-W2; measurements
live in `qa-m5.ts` (typed argv, sanitized output, M-15/M-16).

### 12.3 Outcome mapping and tolerance

- All blocking checks pass ⇒ `pass`.
- Non-blocking anomaly ⇒ `pass_with_warnings` ⇒ render `completed_with_warnings`.
- Any blocking check fails ⇒ `fail` ⇒ render `failed`, never `completed`.
- `needs_review` is **not** a render status in M1; the QA `fail` outcome is represented as render `failed` with `qaOutcome = "fail"` and a sanitized `errorCode`.
- Duration tolerance is the integer-ms interval `[totalDurationMs, totalDurationMs + ceil(2000 / fps)]` (+67 ms at the v1 profile `fps = 30`), i.e. two frame periods rounded up; dimensions/codecs/sample rate/channels are exact (`O9`, `D9`).

---

## 13. Secure artifact access

### 13.1 Download contract

`GET /api/v1/clips/:clipId/renders/:renderId/download` requires a valid session and clip/render authorization. On success: `302` with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and a `Location` pointing at a short-lived signed URL issued **only after** authorization. No JSON body containing a URL; no byte proxying in M1. The storage response sets `Content-Disposition` with RFC 5987 `filename*` plus an ASCII fallback (`TECH-11`).

- QA-passed render not yet packaged ⇒ `409 DOWNLOAD_NOT_READY`.
- Expired link ⇒ client re-requests and receives a fresh `302`; the API does not introspect storage expiry.
- Unauthorized/cross-tenant ⇒ `404` (no existence leak).

**Status:** Recorded under owner's explicit delegation (`PROP-15`).

### 13.2 Signed URL policy

- TTL default **60 s**, deployment-configurable in `[30, 300]` s.
- **Single use is not claimed.** The current HMAC scheme is bearer-style/stateless; `D10` does not require single use in M1.
- `expiresAt` validated as integer Unix seconds in the future and ≤ configured max; malformed ⇒ reject before issuing a redirect.
- No URL is logged or stored in telemetry; an audit event records issuance (actor, clip, render, time) **without** the URL.
- Automatic retry at most once; then the UI shows "regenerate link".
- Reuse vs replacement of the legacy HMAC issuer is `TECH-16` (open spike); the legacy route stays unchanged.

**Status:** Recorded under owner's explicit delegation (`D10`).

### 13.3 SSE

`GET /api/v1/clips/:clipId/renders/:renderId/events` requires the same authorization; sends `Cache-Control: no-store`, heartbeats, reconnect support; never leaks storage keys (`TECH-10` open).

### 13.4 `preview-source`

`GET /api/v1/clips/:clipId/preview-source` returns a short-lived time-bounded source URL/schema for the editor; it is authorized, never persisted, and never logged with the URL (`CP-50`, `O6`/`PROP-15`). Exact schema is technical; it is **not** a download of the full source.

### 13.5 OpenAPI source and route guard

M1 uses NestJS decorators as the single OpenAPI source; `zod-to-openapi` is not introduced in M1 (`06-API-CONTRACTS.md` §7). A CI route-list guard fails on deleted routes and permits only an explicit allowlist for intentional additions; deprecation markers are M2 (`TECH-12`, `TECH-14`).

---

## 14. Errors, limits and M1 non-goals

### 14.1 Error contract (RFC 9457)

`Content-Type: application/problem+json`; body `{ type, title, status, detail, code, traceId, errors?: [{ path, code, message }] }`. `code` is a closed enum of **21 values**: the 19 M1 codes (`REVISION_CONFLICT`, `INVALID_COMMAND`, `DOCUMENT_INVALID`, `INVALID_IDENTIFIER`, `DOCUMENT_LIMIT_EXCEEDED`, `DOCUMENT_EXCEEDS_MAX_DURATION`, `CAPTION_CUES_OVERLAP`, `EMPTY_CAPTION_TEXT`, `CROP_ASPECT_MISMATCH`, `SOURCE_MEDIA_UNAVAILABLE`, `DOCUMENT_HASH_COLLISION`, `EDIT_HISTORY_REQUIRES_RETENTION`, `IDEMPOTENCY_KEY_CONFLICT`, `RATE_LIMITED`, `DOWNLOAD_NOT_READY`, `DOWNLOAD_URL_EXPIRED`, `PAYLOAD_TOO_LARGE`, `INVALID_COMMAND_BATCH`, `INTERNAL`) plus `TRANSCRIPT_UNAVAILABLE` (B7) and `BUDGET_EXCEEDED` (C3c — HTTP 402, PRD §16 monthly cost cap).

`RenderJob.errorCode` is a **separate** persisted, closed worker enum (`ASSET_MISSING`, `PROFILE_MISMATCH`, `CROP_ASPECT_MISMATCH`, `UNSUPPORTED_FEATURE`, `EXEC_FAILED`, `TIMEOUT`, `INTERRUPTED_LEASE_EXPIRED`, `INTERNAL`). It is mapped to the API `code` per §9.4 and is never returned verbatim.

`traceId` is generated at the edge, propagated to logs, and returned; `detail`/`errors[].message` are sanitized. Raw stderr, storage keys and signed URLs never appear (`H-10`, `M-17`). `about:blank` is a valid `type` and is acceptable.

### 14.2 Rate limits, quotas and body caps

- HTTP body ≤ 1 MiB ⇒ `413 PAYLOAD_TOO_LARGE` before parsing (`D1`).
- Commands ≤ 100/batch ⇒ `422 INVALID_COMMAND_BATCH`.
- Cues ≤ 1000, styles ≤ 32, cue text ≤ 2000 UTF-16 code units, canonical document ≤ 256 KiB (`D1`).
- Per-user render rate limit and concurrent-render cap; `429 RATE_LIMITED` with `Retry-After`. Exact per-route rates and caps are deployment configuration with documented defaults; they are never client-supplied. Quotas are not billing until a billing policy exists.

### 14.3 M1 non-goals and explicit gaps

**Non-goals (`PROP-16`):** OpenReel or a replacement editor framework; browser export (preview only); legacy route/data deletion; worker-process extraction; Better Auth/organizations/rights-assertion expansion; AI discovery/ranking; multi-scene/P1 composition; per-platform encodes (`O8`); retention-policy changes; new runtime rendering/editor dependencies; any implementation before specification approval.

**Explicit gaps (not claimed as done):**
1. **Rights.** M1 may render media acquired before a `RightsAssertion` exists. This is a known, owner-acknowledged temporary gap; it must not be described as FR-004/FR-005 compliance (`H-18`, `P-01`, `CP-45`).
2. **Arabic.** Conditional on `O10` licence/font verification and the Arabic golden corpus; if fonts fail verification, M1 must not claim Arabic (`M-18`, `CP-46`, §10.5).

### 14.4 Decisions

| # | Design choice | Status |
|---|---|---|
| 14.1 | RFC 9457 problem details with closed `code` and `traceId`. | Recorded under owner's explicit delegation (`PROP-15`). |
| 14.2 | Authorized download returns `302 no-store/no-referrer`; no URL in JSON/logs. | Recorded under owner's explicit delegation (`PROP-15`). |
| 14.3 | M1 exclusions and the rights/font gaps as stated. | Recorded under owner's explicit delegation (`PROP-16`). |
| 14.4 | Rate/body/cue caps. | Recorded under owner's explicit delegation (`D1`). |

---

## Part C — Review checklist

### C.1 Approved-by-owner decisions (immutable)

`PROP-01` (shared module purity/entry point/boundary gate), `PROP-02` (content document + envelope), `PROP-03` (integer ms), `PROP-04` (half-open trim + top-left crop + clarifications), `PROP-07` (hash on revision, server-computed, verified before render, non-unique, scoped dedupe), `PROP-08` (RFC 8785 JCS + array order + NFC + numeric rules), `PROP-09` (five additive tables, `GeneratedClip` aggregate, `Restrict`, 409 guard), `PROP-10` (MediaAsset vs Artifact, three hash domains, validated payloads, staged write, BigInt mapping, `Restrict`/`SetNull`).

### C.2 Decision traceability (all 31)

Exact labels only. “Direct” = Approved by owner; “Delegated” = Recorded under owner's explicit delegation.

| Decision | Subject | Status (exact label) |
|---|---|---|
| PROP-01 | Shared EditDocument module location/purity | Approved by owner |
| PROP-02 | Content document + separate revision envelope | Approved by owner |
| PROP-03 | Integer-millisecond time | Approved by owner |
| PROP-04 | Half-open trim + top-left normalized crop | Approved by owner |
| PROP-05 | M1 track set + command union | Recorded under owner's explicit delegation |
| PROP-06 | Server-authoritative edit application | Recorded under owner's explicit delegation |
| PROP-07 | Hash on revision, server-computed | Approved by owner |
| PROP-08 | RFC 8785 JCS canonicalization | Approved by owner |
| PROP-09 | M1 persistence tables + clip aggregate | Approved by owner |
| PROP-10 | MediaAsset vs Artifact + three hash domains | Approved by owner |
| PROP-11 | Immutable versioned profile registry | Recorded under owner's explicit delegation |
| PROP-12 | Typed filter plan → argv | Recorded under owner's explicit delegation |
| PROP-13 | Render lifecycle + dedupe + duplicate delivery | Recorded under owner's explicit delegation |
| PROP-14 | M1 QA scope/outcomes | Recorded under owner's explicit delegation |
| PROP-15 | RFC 9457 errors + authorized download redirect | Recorded under owner's explicit delegation |
| PROP-16 | M1 exclusions + explicit gaps | Recorded under owner's explicit delegation |
| PROP-17 | UsageEvent in M1; M1-14 separate PR | Recorded under owner's explicit delegation |
| PROP-18 | Profile constants + duration policy | Recorded under owner's explicit delegation |
| D1 | Identifier charset + document caps | Recorded under owner's explicit delegation |
| D2 | Missing asset + single segment | Recorded under owner's explicit delegation |
| D3 | Caption overlap + documents-only history | Recorded under owner's explicit delegation |
| D4 | Hash collision + revision exclusion | Recorded under owner's explicit delegation |
| D5 | Render artifact payload empty + manifest hash | Recorded under owner's explicit delegation |
| D6 | Multi-segment concat + preset | Recorded under owner's explicit delegation (not applicable in M1) |
| D7 | Explicit caption direction (no `auto`) | Recorded under owner's explicit delegation |
| D8 | Retries/grace/DB lease/recovery | Recorded under owner's explicit delegation |
| D9 | Inline QA report + duration tolerance | Recorded under owner's explicit delegation |
| D10 | 60 s signed links, no cache, re-request | Recorded under owner's explicit delegation |
| O6 | Approximate labelled preview | Recorded under owner's explicit delegation |
| O9 | Over-limit reject + floor/ceil quantization | Recorded under owner's explicit delegation |
| O10 | Bundled verified OFL fonts | Conditionally resolved |

`PROP-04` follow-up (crop aspect) is a delegated closure recorded as `TECH-18`.

### C.3 Unresolved and non-M1 decisions (do not implement)

| Item | Status |
|---|---|
| O3, O4 (retention), O8 (per-platform encodes), O16 (post-M1 topology), O1/O13/O14 (Better Auth), O5 (AI providers), O11 (cleanup), O12 (direct upload), O15 (telemetry), OD-5 (Better Auth) | Unresolved — do not implement until decided (non-M1; earliest gate named in the register §7). |
| Any browser-authoritative rendering/export | Unresolved — do not implement until decided. |

### C.4 PRD traceability

| PRD | M1 status | Location |
|---|---|---|
| FR-001/002/003 | Out of M1 | §14.3 (legacy auth/project flow) |
| FR-004/005 | Out of M1; rights gap acknowledged | §14.3 gap 1 |
| FR-006/007/008/009/010/011 | Out of M1 | §14.3; M1 consumes probe/boundaries |
| FR-012 | M1 partial (vertical crop/9:16 only) | §4 |
| FR-013 | M1 partial (explicit direction; mixed-run delta) | §10.1 |
| FR-014 | M1 core | §1, §5, §6 |
| FR-015 | M1 core | §8, §9, §11 |
| FR-016 | M1 partial (technical + caption safe area) | §12.2 |
| FR-017 | M1 partial (individual download) | §13 |
| FR-018/019/020 | Out of M1 / partial usage | §7 (`UsageEvent`), §14.3 |

### C.5 Risks

| Risk | Mitigation |
|---|---|
| Path traversal via IDs/keys (L-10) | `D1` charset; server-generated keys; ID allowlist (§9.3). |
| ASS injection (L-10) | Serializer escaping; text only in ASS; metacharacter corpus (§10.3). |
| IDOR chain across revision/job/artifact/asset (L-10) | Authorization chain + cross-tenant matrix (§7.4, §13, Part E). |
| Render-cost DoS (L-10) | Rate limits, concurrency cap, body/cue caps (§11.2, §14.2). |
| Profile drift (B-05) | Versioned profile + `profileHash` + `rendererVersion` in keys (§8.2). |
| Unicode/hash instability (B-06) | NFC at write boundary; JCS; fixed array order; golden vectors (App E). |
| Arabic shaping defect (P-05) | `O10` + golden corpus gate; no premature claim (§10.5). |
| Silent media substitution (D2) | Reject missing/checksum-mismatched asset; no auto-relink (§2.1 I-02). |

### C.6 Technical questions

Open/closed technical closures are in Appendix C. None is an owner vote.

---

## Part D — Contract catalogue

| ID | Contract | Input → output | Owner |
|---|---|---|---|
| C-01 | `parseEditDocument` | unknown → `Result<EditDocumentV1, DocumentError>` | shared edit-document |
| C-02 | `validateInvariants` | doc → `InvariantResult[]` | shared edit-document |
| C-03 | `applyCommands` | doc + commands + registry view → `Result` | shared edit-document |
| C-04 | `canonicalizeDocument` | doc → JCS UTF-8 bytes | shared edit-document |
| C-05 | `computeDocumentHash` | bytes + `DigestPort` → 64 hex | shared edit-document |
| C-06 | `verifyRevisionHash` | stored revision → `Result` | API repo |
| C-07 | `resolveSourceAsset` | doc + tenant → `MediaAsset` | API media-assets |
| C-08 | `createRevision` | clipId + baseRevision + commands + key → `EditRevision` | API editing |
| C-09 | `createRenderJob` | revision + profileId + key → `RenderJob` | API rendering |
| C-10 | `claimRenderJob` | workerId + lease → `RenderLease` | render worker |
| C-11 | `compile` | doc + profile + assets → plan/argv | shared compiler |
| C-12 | `render` | lease → `MediaAsset` + `Artifact` | render worker |
| C-13 | `runQa` | artifact + profile → `QaReport` | API quality |
| C-14 | `mapQaOutcome` | `QaReport` → render status | API quality |
| C-15 | `issueDownload` | renderId + user → 302 | API exports |
| C-16 | `streamEvents` | renderId + user → SSE | API pipeline |
| C-17 | `problemDetails` | error + traceId → `ProblemDetails` | API filters |
| C-18 | `rateLimit` | route + user → allow/deny | API middleware |
| C-19 | `resolveFont` | `fontFamilyKey` → file+version+licence | shared captions |
| C-20 | `writeAss` | cues + styles + profile → ASS | shared captions |

**Contract rule:** no contract returns an internal storage key, signed URL, raw stderr, provider text or an unvalidated payload.

---

## Part E — Verification and acceptance gates

**Schema gate:** `parseEditDocument` rejects each invalid case; silent source representable; one segment enforced; ID/text bounds; crop minimum + even-pixel; metadata allowlist; TS/Prisma parity; public DTO hides keys; payload empty/validated; artifact hash defined; no cascade destroys revisions; immutability claim matches reality.

**Hashing gate:** revision excluded exactly once; array order defined; NFC + ZWJ/ZWNJ; metadata limits; read-time verification; collision policy; verified Zod 4 API; golden vectors reproduced (App E).

**Compiler gate:** no public `filterComplex`; golden argv; escaping (`: , ' \ [ ]`); path traversal rejected; floor/ceil boundaries; profile units/pixel format/SAR/colour/audio; closed failure taxonomy.

**Render gate:** concurrent `POST /renders` ⇒ one job/one artifact; dedupe unique; status/progress parity; lease/heartbeat/cancel/retry/restart races; partial-file cleanup; sanitized errors; `completed_with_warnings` mapping.

**QA gate:** typed closed-check report; deterministic outcome mapping; duration tolerance; caption smoke/golden; FR-016 delta recorded.

**API/security gate:** header-only idempotency + replay; rate limits/caps; cross-tenant matrix on every new route; `/events` and `/download` authorize; download headers; OpenAPI source pinned; RFC 9457 + traceId.

**Arabic gate:** libass present; fonts verified; ASS escaping; `PlayRes`/wrap; Arabic/English/mixed golden frames; no premature claim.

**Documentation gate:** one label per row; PRD defaults not promoted; traceability table; risks; non-goal numbering; decision log by date.

### E.1 Open technical gates (block implementation only)

These do **not** block specification approval; each blocks its named task until evidence exists.

| ID | Owner role | Required evidence | Gate | Blocks |
|---|---|---|---|---|
| TECH-02 | Shared-package engineer | Parse+validate+hash p95 at 1000 cues / 256 KiB, with hardware/Node version | M1-02 | implementation |
| TECH-05 | Platform/render engineer | `ffmpeg -version`, filters, linked libs, encoders, image digest, font-set hash; real `rendererVersion` | M1-06 | implementation |
| TECH-06 | Platform/render engineer | Proof the runtime image has libass/libx264/AAC, or an approved image change (`A-03`) | M1-06 | implementation |
| TECH-07 | Caption engineer | ASS escaping/`PlayRes`/wrap/`fontsdir`/metacharacter corpus pass | M1-07 | implementation |
| TECH-09 | Backend/platform engineer | Two-replica global-cap + lease test | M1-08 | implementation |
| TECH-10 | API engineer | SSE auth/heartbeat/reconnect/`no-store`/cross-tenant tests | M1-10 | implementation |
| TECH-11 | API engineer | RFC 5987 encode, Arabic filename, header-injection, ASCII fallback | M1-10 | implementation |
| TECH-12 | API engineer | Single OpenAPI source decision + generated-vs-DTO check | M1-10 | implementation |
| TECH-13 | Backend engineer | Verified `GeneratedClip`→project/tenant ownership join + query authz test | M1-05 | implementation |
| TECH-14 | Tooling engineer | Route-list guard tolerates additions, fails deletions, in CI | M1-14 | implementation |
| TECH-16 | Platform engineer | HMAC-vs-new-signer spike proving TTL/no-store/auth-before-issue | M1-10 | implementation |

---

## Part F — Decision log and change history

| Date | Change | Authority |
|---|---|---|
| 2026-12-04 | `PROP-01`…`PROP-10` approved by owner. | Owner |
| 2026-12-04 | `PROP-05`, `PROP-06`, `PROP-11`…`PROP-18`, `D1`…`D10`, `O6`, `O9`, `O10` recorded under delegation; `O10` conditional. | Delegation |
| 2026-12-04 | Reconciliation (63 findings, 17 contradictions, 10 PRD conflicts, 6 audit findings). | Planning |
| 2026-12-04 | `CP-01`…`CP-50` proposed. | Planning |
| 2026-12-06 | v2 candidate authored applying `CP-01`…`CP-50`, reconciling companion-artifact drift, and registering reproducible golden vectors. No repository change. | Planning |
| 2026-12-06 | v2.1 adversarial corrections: source fps provenance-only (no invented ceiling); caption text must be non-blank; project-level cascade caveat; terminal `interrupted`/`queued` retry coherence; `needs_review` explicitly absent; duplicate-create `200`/`201`; artifact attach CAS; NFD fixture labelled negative test; reference-vector caveat. No repository change. | Planning |
| 2026-12-06 | v2.2 second adversarial pass: removed the residual `fps>120` rejection; corrected the "profile fps provenance" wording; made the API error `code` set explicitly exact and separated the persisted `RenderJob.errorCode` enum with a compile-failure mapping; added the retry/shutdown state edges so `interrupted` is terminal-only; made the QA duration tolerance integer ms (`ceil(2000/fps)`). No repository change. | Planning |
| — | Owner specification-gate signature pending. | Owner |

**Companion-artifact corrections encoded here (do not re-litigate):**
1. `EditRevision → GeneratedClip` is `Restrict` (not the `Cascade` shown in `05`).
2. `RenderJob` gains `dedupeKey @unique`, `profileVersion`, `profileHash`, `rendererVersion`, `attempt`, `maxAttempts`, `lockedBy`, `leaseExpiresAt`, `heartbeatAt`, `cancelRequestedAt`, `qaOutcome`, `qaReport`, `qaCheckedAt`; `progress` is nullable.
3. `cancelling` is a derived flag, not a status; the API returns `cancelRequested: true` (`06` correction).
4. Idempotency key is header-only; body `idempotencyKey` removed (`06`/`14` correction).
5. `EditRevision.idempotencyKey` added; `Artifact.projectId` added.
6. `MediaAsset` keeps index-only scoping and orphan preservation (no project FK).
7. Three hash domains named distinctly; `Artifact.hash` is the canonical manifest, not media bytes.

---

## Appendix A — Legacy mapping and companion reconciliation

- `docs/EDIT-DOCUMENT.md` does not exist at HEAD `f7fa91f6`; `apps/api/prisma/schema.prisma` has no M1 tables and `GeneratedClip` is the current clip aggregate with cascade FKs to `Project`/`ProjectScene`/`ProjectSource` (`A-05`).
- M1 adds the five tables additively and inverse relations on `GeneratedClip`. Legacy `Clip`/`Job`/`Project` paths are unchanged.
- Current caption path is SRT + `subtitles=`/`drawtext` with system fonts; ASS/libass is net-new (`A-03`). Current HMAC download defaults to 3600 s and the route is `@Public()`; `D10`/`TECH-16` decide reuse vs replacement (`A-04`).
- Corrections to `05`/`06` are listed in Part F; the planning companions are not silently edited.

## Appendix B — Do-not-claim list

Do not claim any of the following before the named gate:
1. "All types are readonly" / "immutable at runtime" (only compile-time/partial; `TECH-15`).
2. "Arabic RTL/shaping is production-ready" (needs `O10` + golden corpus).
3. "The EDL is reproducible" (needs verified `profileHash`/`rendererVersion`).
4. "FR-016 QA is complete" (M1 is a subset; delta recorded).
5. "Multi-scene editing is supported" (one segment).
6. "Browser export is supported" (server-only).
7. "Better Auth is implemented" (legacy JWT only).
8. "Rights are verified" (gap acknowledged).
9. "Signed URLs are single-use" (not claimed).
10. "The ASS path already exists" (SRT/drawtext today).
11. "All provider output is validated" (payload empty/typed only).
12. "Mixed-run Arabic/English is fully supported" (per-cue delta).
13. "Project deletion is database-protected against revision loss" (the legacy `Project → GeneratedClip` cascade remains in M1; the repository `409` guard is the protection).
14. "These golden vectors were produced by the final implementation" (they are reference vectors the implementation must reproduce).

## Appendix C — Open technical closures

Open: `TECH-02`, `TECH-06`, `TECH-07`, `TECH-09`, `TECH-10`, `TECH-11`, `TECH-12`, `TECH-13`, `TECH-14`, `TECH-16`; `TECH-05` composition fixed/values unverified. Closed at specification/design level: `TECH-01`, `TECH-03`, `TECH-04`, `TECH-08`, `TECH-15`, `TECH-17`, `TECH-18` (each still requires its named test in the implementing task).

**Source fps:** no upper fps ceiling is asserted. Source `fps` is provenance and is not used for quantization; output timing uses the fixed v1 profile fps `30`. An implementation may add a defensive upper guard only as a recorded technical constant, never as an implicit document rule.

## Appendix D — Glossary

- **EDL / EditDocument** — the validated, content-only edit description.
- **Revision** — an immutable, content-hashed snapshot plus envelope identity.
- **`revisionHash` / `sha256` / `artifactHash`** — the three distinct hash domains (§6.2).
- **Profile / `profileHash`** — immutable render configuration and its JCS hash.
- **`rendererVersion`** — environment fingerprint (FFmpeg/libass/encoders/fonts/image).
- **Lease** — DB-backed per-job ownership with heartbeat and CAS reclaim.
- **Dedupe key** — scoped unique render identity (§11.2).
- **QA outcome** — `pass | pass_with_warnings | fail`.
- **Artifact** — typed, versioned logical result; render = `Artifact(type="render")` + `MediaAsset`.

## Appendix E — Golden hash vectors

**Canonicalizer:** RFC 8785 JCS (UTF-16 key order, ECMAScript numbers, no whitespace) → UTF-8 → SHA-256 → 64 lowercase hex. Arrays are pre-ordered (segments timeline order; cues `(startMs,endMs,id)`; styles `id`). Crop values on the 4-dp grid. All fixtures satisfy the physical crop-aspect rule `|cropW0/cropH0 − 1080/1920| ≤ 5e-4` (fixtures 0/1/4 derive `607.488/1080 ≈ 0.56249`; deviation from `0.5625` is `1.2e-5`).

**Vector status:** these are **reference vectors**, produced by an independent RFC 8785 reference canonicalizer during planning. The implementation must reproduce them byte-for-byte; a mismatch is an implementation defect, not grounds to change the vector. Vectors 2a/2b are a pair: 2a is the raw-input digest used only as a negative test, and 2b is the only form that may be persisted or hashed.

**Shared source:** `assetId="asset-source-1"`, `sha256="b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8"`, `durationMs=3600000`, `width=1920`, `height=1080`, `fps=30`, `rotation=0`, `sampleAspectRatio="1:1"`, `pixelFormat="yuv420p"`, `variableFrameRate=false`, `hasAudio=true`, `audioSampleRate=48000`, `audioChannels=2`; `output={profileId:"vertical-1080x1920",profileVersion:1}`; segment `{id:"seg-1",sourceStartMs:12000,sourceEndMs:42000,durationMs:30000,timelineStartMs:0}`; crop `{x:0.3418,y:0,width:0.3164,height:1}`; audio source `{sourceAssetId:"asset-source-1",gainDb:0,muted:false}`; default style below.

Default style: `{id:"style-default",fontFamilyKey:"inter",fontSizePx:64,bold:false,italic:false,primaryColor:"#FFFFFF",outlineColor:"#000000",outlineWidthPx:4,alignment:"bottom-center",maxLineChars:32}`.

| Fixture | Definition delta | Canonical bytes | SHA-256 |
|---|---|---:|---|
| `fixture-0-minimal-silent` | `source.hasAudio=false`, `audioSampleRate=null`, `audioChannels=null`, `audio={kind:"none"}`, `captions.cues=[]`, `metadata={"spikeclip.locale":"en"}` | 926 | `4e44255620f4fb54d4d22f744e4b9659543f1e05a0e33ddb8bd983c961296ca2` |
| `fixture-1-arabic-mixed` | `captions.defaultStyleId="style-ar"`, styles `[style-ar(noto-sans-arabic,60),style-en]`, cues `cue-a` `مرحبا بكم في SpikeClip، نبدأ الآن.` and `cue-b` `This part is English, then نعود للعربية.` (both `ar`/`rtl`/`style-ar`), `metadata={"spikeclip.locale":"ar"}` | 1501 | `428557284a0f81f68011b35d2451f2ecced404ee50c9b44a6bf00dff30a76f26` |
| `fixture-2a-nfd-input` | cue text `Cafe` + U+0301 (raw NFD input; **negative-test** vector — `parseEditDocument` normalizes to 2b before persistence/hashing, so 2a must never be stored as a `revisionHash`) | 1100 | `2e9fc4241a02ad8241e60beee961689a53fb9b4680c1e5b4b5132c1bd3ad449c` |
| `fixture-2b-nfc-persisted` | same cue text NFC (`Café`) — the form actually persisted and hashed | 1099 | `88cab64e70e564efba997155acfa5c75688581a676aaf5117f5179a8492a750b` |
| `fixture-3-zwj-zwnj` | cues `می` + U+200C + `خواهم` and `خانواده` + U+200D + `ها`, `ar`/`rtl`, `style-ar(noto-sans-arabic)` | 1237 | `b80f0966d670c7a7abdb8592d9e7ef6754b0a260488fda0e9e7472c4079b7cd7` |
| `fixture-4-numeric-edge` | `source.fps=29.97`, `source.durationMs=2147483647`, segment `{0,90000,90000,0}`, crop `{0.0625,0,0.3164,1}`, `audio.gainDb=-6.5`, `metadata={"spikeclip.locale":"en"}` | 988 | `fae6ff50b0b6f290fb29da9f40f56339928bbf60f6fdee7907054bf1e800ec7c` |
| `profile-vertical-1080x1920-v1` | §8.1 profile object | 692 | `a93090b81d3ab83ade09067e9eb749916b589e2d57cb61b54248cbe83b560d9a` |
| `artifact-manifest-render` | `{type:"render",version:1,mediaSha256:"b70b…96e8",payload:null}` | 125 | `419d541123ef400698981ad49222631c02e4d0efa7ebea3d7f5c904efc3d682d` |

**Worked canonical bytes — `fixture-0-minimal-silent`:**

```
{"audio":{"kind":"none"},"captions":{"cues":[],"defaultStyleId":"style-default","styles":[{"alignment":"bottom-center","bold":false,"fontFamilyKey":"inter","fontSizePx":64,"id":"style-default","italic":false,"maxLineChars":32,"outlineColor":"#000000","outlineWidthPx":4,"primaryColor":"#FFFFFF"}]},"metadata":{"spikeclip.locale":"en"},"output":{"profileId":"vertical-1080x1920","profileVersion":1},"schemaVersion":"1","source":{"assetId":"asset-source-1","audioChannels":null,"audioSampleRate":null,"durationMs":3600000,"fps":30,"hasAudio":false,"height":1080,"pixelFormat":"yuv420p","rotation":0,"sampleAspectRatio":"1:1","sha256":"b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8","variableFrameRate":false,"width":1920},"timebase":"ms","video":{"crop":{"height":1,"width":0.3164,"x":0.3418,"y":0},"segments":[{"durationMs":30000,"id":"seg-1","sourceEndMs":42000,"sourceStartMs":12000,"timelineStartMs":0}]}}
```

**Worked canonical bytes — `profile-vertical-1080x1920-v1`:**

```
{"audio":{"bitrateKbps":128,"channels":2,"codec":"aac","keepSilentWhenMuted":true,"profile":"lc","sampleRateHz":48000},"container":{"faststart":true,"format":"mp4"},"fps":30,"height":1920,"id":"vertical-1080x1920","maxDurationMs":90000,"safeArea":{"caption":{"height":0.28,"width":0.88,"x":0.06,"y":0.64},"title":{"height":0.12,"width":0.88,"x":0.06,"y":0.05}},"version":1,"video":{"bitrateKbps":8000,"bufsizeKbps":16000,"codec":"h264","colourMatrix":"bt709","colourPrimaries":"bt709","colourRange":"tv","colourTransfer":"bt709","keyframeIntervalFrames":60,"level":"4.0","maxBitrateKbps":8000,"pixelFormat":"yuv420p","preset":"medium","profile":"high","sampleAspectRatio":"1:1"},"width":1080}
```

**Worked canonical bytes — `artifact-manifest-render`:**

```
{"mediaSha256":"b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8","payload":null,"type":"render","version":1}
```

**Rejected numeric inputs (no hash):** `-0`, `NaN`, `Infinity`, non-safe integers, a source `fps` that is not finite and `> 0` (there is **no** upper fps ceiling in M1), crop off the 4-dp grid, and a crop whose derived pixel ratio is outside `5e-4` all fail `parseEditDocument` before hashing.

---

**End of v2.2 candidate.** `docs/EDIT-DOCUMENT.md` remains uncreated; promotion requires an agent switch and the owner design-gate decision.
