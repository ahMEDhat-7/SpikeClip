/**
 * EditDocument — public module entry point (v2.2 §1.1, PROP-01).
 *
 * Consumers import ONLY from this entry point (via `@spikeclip/shared`),
 * never from deep paths. Purity: this tree imports only `zod` plus local
 * modules (enforced by the purity test in `__tests__/edit-document.purity.test.ts`).
 */
export type {
  IdType,
  NormCropRect,
  SourceMedia,
  OutputTarget,
  VideoSegment,
  VideoTrack,
  AudioTrack,
  CaptionCue,
  CaptionTrack,
  Metadata,
  EditDocumentV1,
  EditRevisionEnvelope,
} from "./schema";
export {
  Id,
  Sha256Hex,
  ByteCountString,
  NormCropRectSchema,
  SourceMediaSchema,
  OutputTargetSchema,
  VideoSegmentSchema,
  VideoTrackSchema,
  AudioTrackSchema,
  CaptionCueSchema,
  CaptionTrackSchema,
  MetadataSchema,
  EditDocumentCoreSchema,
} from "./schema";

// The EditDocument caption-style schema is re-exported under a
// version-prefixed alias because the pre-existing legacy `studio-actions`
// module already occupies the bare name `CaptionStyleSchema` at the package
// root. Bare names remain importable from the module's deep path
// `packages/shared/src/edit-document` (consumers of the package root must
// never import deep paths — PROP-01).
export type { CaptionStyle as EditCaptionStyle } from "./schema";
export { CaptionStyleSchema as EditCaptionStyleSchema } from "./schema";

export type {
  DocumentErrorCode,
  DocumentError,
  CommandError,
  Result,
} from "./errors";
export { err } from "./errors";

export {
  parseEditDocument,
  verifyStoredDocument,
  normalizeUserText,
  hasLoneSurrogate,
  MAX_DOCUMENT_BYTES,
  type ParseOptions,
} from "./parse";
export { validateInvariants, checkCropAspect, checkMaxDuration, totalDurationMs } from "./invariants";
export {
  MAX_COMMANDS_PER_BATCH,
  EDIT_COMMAND_TYPES,
  validateCommands,
  type EditCommand,
  type EditCommandType,
  type EditRequest,
} from "./commands";
export {
  applyCommands,
  type ProfileRecordView,
  type ProfileRegistryView,
  type ReducerDeps,
} from "./reducer";
export { sourceTimeAt, orderedCues, orderedStyles, primarySegment } from "./selectors";
export {
  adaptStudioActions,
  ADAPTER_ERROR_CODES,
  type AdapterContext,
  type AdapterError,
  type AdapterErrorCode,
} from "./studio-adapter";
export { canonicalizeDocument } from "./canonicalize";
export type { DigestPort } from "./hash";
export { computeDocumentHash, hashDocument, toLowerHex } from "./hash";
export {
  RENDER_PROFILES,
  PROFILE_REGISTRY,
  getPublishedProfile,
  currentProfile,
  computeProfileHash,
  type RenderProfile,
} from "./profiles";
export type { FilterNode, FilterNodeKind } from "./filter-plan";
export {
  compile,
  quantizeBoundaries,
  escapeFilterValue,
  type ResolvedAssets,
  type CompileResult,
  type CompileFailureCode,
  type CompileOptions,
  type QuantizedBoundaries,
} from "./compiler";
export {
  buildOutputKey,
  DEFAULT_THREAD_POLICY,
  MAX_MUXING_QUEUE_SIZE,
  seekStartSeconds,
  seekEndSeconds,
  frameSpanSeconds,
  silentSource,
  type ThreadPolicy,
  type OutputKeySegments,
  type OutputKeyResult,
  type ArgvInput,
} from "./argv";
export {
  writeAss,
  PLAY_RES_X,
  PLAY_RES_Y,
  ASS_STYLE_FORMAT,
  ASS_EVENT_FORMAT,
  AssSerializationError,
} from "./captions/ass";
export {
  FONT_REGISTRY,
  FONT_SET_SHA256,
  BUNDLED_FONT_FILES,
  resolveFont,
  FontResolutionError,
  type FontFamilyKey,
  type BundledFont,
} from "./captions/fonts";
