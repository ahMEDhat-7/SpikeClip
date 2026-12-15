export {
  convertSecondsToTimestamp,
  mergeHeatmapSpikes,
  capAndScoreBlocks,
  selectTopScenes,
  extractTopScenes,
  validateAlgorithmConfig,
  normalizeHeatmapValues,
  padScenes,
  AlgorithmConfigError,
} from "./merge";

export { generateFallbackScenes, type FallbackScene } from "./fallback-discovery";

export {
  DISCOVERY_STRATEGIES,
  SIGNAL_FACTORS,
  POSITIVE_FACTORS,
  OBJECTIVE_PROFILES,
  OBJECTIVE_PROFILE_VERSION,
  discoverSemanticMoments,
  rankMoments,
  consolidateCandidates,
  overlapRatio,
  startsWithWord,
  containsWord,
  type DiscoveryStrategy,
  type SignalFactor,
  type SignalReading,
  type CandidateEvidence,
  type CandidateMoment,
  type ObjectiveProfileName,
  type SemanticDiscoveryOptions,
  type RankOptions,
  type RankedMoment,
  type ConsolidateOptions,
  type TimeWindow,
} from "./semantic-discovery";
