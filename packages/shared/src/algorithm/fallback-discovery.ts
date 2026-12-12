/**
 * Fallback scene discovery when no heatmap data is available.
 * Divides the video into evenly-spaced candidate segments and returns
 * the top N as ScoredBlocks, favoring the first third (intro hook) and
 * last third (conclusion) over the middle.
 */

export interface FallbackScene {
  start_time: number;
  end_time: number;
  duration: number;
  score: number;
  peak_intensity: number;
  avg_intensity: number;
  confidence: "fallback_uniform";
  capped: false;
  explanation: string;
}

/**
 * Generate fallback scenes from video duration alone.
 * @param videoDurationSec Total video duration in seconds
 * @param targetCount Number of scenes to return (default 3)
 * @param targetDurationSec Target clip duration in seconds (default 45)
 */
export function generateFallbackScenes(
  videoDurationSec: number,
  targetCount = 3,
  targetDurationSec = 45,
): FallbackScene[] {
  if (videoDurationSec <= 0 || !Number.isFinite(videoDurationSec)) return [];

  // Cap clip duration to half the video
  const clipDuration = Math.min(targetDurationSec, videoDurationSec / 2);
  if (clipDuration < 10) return [];

  // Divide video into N segments; take start of each
  const count = Math.min(targetCount, Math.floor(videoDurationSec / clipDuration));
  if (count === 0) return [];

  const step = videoDurationSec / count;
  const scenes: FallbackScene[] = [];

  for (let i = 0; i < count; i++) {
    const start = Math.round(i * step);
    const end = Math.min(Math.round(start + clipDuration), videoDurationSec);
    if (end <= start) continue;

    // Score: favor first and last segments; penalize middle
    const position = i / Math.max(count - 1, 1); // 0=start, 1=end
    const distanceFromEdge = Math.min(position, 1 - position);
    const positionScore = 1 - distanceFromEdge * 0.4;
    const score = Math.round(positionScore * 100) / 100;

    const posLabel = i === 0 ? "opening" : i === count - 1 ? "closing" : "middle";
    scenes.push({
      start_time: start,
      end_time: end,
      duration: end - start,
      score,
      peak_intensity: score,
      avg_intensity: score * 0.8,
      confidence: "fallback_uniform",
      capped: false,
      explanation: `Uniform fallback: ${posLabel} segment (no heatmap data available). Score based on position in video.`,
    });
  }

  // Sort by score descending
  return scenes.sort((a, b) => b.score - a.score);
}
