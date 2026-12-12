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
