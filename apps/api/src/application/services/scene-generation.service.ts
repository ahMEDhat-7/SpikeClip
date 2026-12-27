import { Injectable, Logger, Inject, Optional } from "@nestjs/common";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { extractTopScenes, generateFallbackScenes, overlapRatio } from "@spikeclip/shared";
import type { HeatmapSpike } from "@spikeclip/shared";
import { SemanticMomentsService } from "./semantic-moments.service";

/**
 * Stage 05 discovery orchestration (docs/PIPELINE-SPECIFICATION.md §7).
 *
 * Official YouTube Data API metadata is used for public video facts. The API
 * does not expose the Studio heatmap, so duration-based fallback is explicit;
 * when the source has been transcribed —
 * transcript-driven semantic candidates are appended so discovery is never
 * heatmap-only (FR-008). Semantic candidates that describe a moment already
 * persisted by a retention signal are dropped instead of duplicated.
 */

function parseIsoDurationSeconds(value: string): number {
  const match = /^PT(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+(?:\\.\\d+)?)S)?$/.exec(value);
  if (!match) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

@Injectable()
export class SceneGenerationService {
  private readonly logger = new Logger(SceneGenerationService.name);

  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(PROJECT_SCENE_REPOSITORY) private readonly sceneRepo: ProjectSceneRepository,
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtube: YoutubeStudioProvider,
    // Optional so callers without a transcript path keep working; the worker
    // module always provides it.
    @Optional() private readonly momentsService?: SemanticMomentsService,
  ) {}

  async generateScenes(projectId: string, sourceId: string): Promise<{ sceneCount: number; sourceStatus: string }> {
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new Error("Source not found");
    }

    await this.sourceRepo.update(sourceId, { sourceStatus: "analyzing" });

    try {
      const metadata = await this.youtube.getPublicVideo(source.youtubeVideoId);
      // Public YouTube Data API metadata does not expose viewer-retention
      // heatmaps. Never infer or fabricate replay signals from metadata.
      const heatmap: HeatmapSpike[] = [];
      const analyticsJson = {
        viewCount: Number(metadata.viewCount) || 0,
        uploadDate: metadata.publishedAt,
        channelName: metadata.channelTitle,
      };

      const persist: Array<{
        startTime: number;
        endTime: number;
        duration: number;
        score: number;
        analysisJson: Record<string, unknown>;
      }> = [];

      if (heatmap.length > 0) {
        const scenes = extractTopScenes(heatmap);
        for (const scene of scenes) {
          const peakPct = Math.round(scene.peak_intensity * 100);
          const avgPct = Math.round(scene.avg_intensity * 100);
          const inTarget = scene.duration >= 15 && scene.duration <= 60;
          const rank = persist.length + 1;
          const explanation = `High viewer replay activity (peak: ${peakPct}%, avg: ${avgPct}%). Duration ${inTarget ? "fits" : "outside"} target range. Ranked #${rank} of ${scenes.length} candidates.`;
          persist.push({
            startTime: scene.start_time,
            endTime: scene.end_time,
            duration: scene.duration,
            score: scene.score,
            analysisJson: {
              discovery: "heatmap",
              peakIntensity: scene.peak_intensity,
              avgIntensity: scene.avg_intensity,
              confidence: scene.confidence,
              capped: scene.capped,
              explanation,
            },
          });
        }
      } else {
        this.logger.log(`No heatmap for source ${sourceId}, using fallback discovery`);
        const fallbackScenes = generateFallbackScenes(parseIsoDurationSeconds(metadata.duration));
        for (const scene of fallbackScenes) {
          persist.push({
            startTime: scene.start_time,
            endTime: scene.end_time,
            duration: scene.duration,
            score: scene.score,
            analysisJson: {
              discovery: "fallback",
              peakIntensity: scene.peak_intensity,
              avgIntensity: scene.avg_intensity,
              confidence: scene.confidence,
              capped: scene.capped,
              explanation: scene.explanation,
            },
          });
        }
      }

      // Transcript-driven candidates (FR-008): appended only when they do not
      // restate a moment a retention signal already persisted.
      let semanticCreated = 0;
      let semanticSkipped = 0;
      if (this.momentsService) {
        const result = await this.momentsService.discover(sourceId, "general");
        if (result.status === "ok") {
          for (const moment of result.moments) {
            const duplicate = persist.some(
              (candidate) =>
                overlapRatio(
                  { startSec: candidate.startTime, endSec: candidate.endTime },
                  moment,
                ) >= 0.6,
            );
            if (duplicate) {
              semanticSkipped++;
              continue;
            }
            persist.push({
              startTime: moment.startSec,
              endTime: moment.endSec,
              duration: moment.endSec - moment.startSec,
              score: moment.score / 100,
              analysisJson: {
                discovery: "semantic",
                strategy: moment.strategy,
                signals: moment.signals,
                evidence: moment.evidence,
                explanation: moment.explanation,
                objective: moment.objective,
                weightsVersion: moment.weightsVersion,
                contentMapVersion: result.contentMapVersion,
              },
            });
            semanticCreated++;
          }
          if (semanticSkipped > 0) {
            this.logger.log(
              `Source ${sourceId}: ${semanticSkipped} semantic candidate(s) consolidated into existing scenes`,
            );
          }
        }
      }

      if (persist.length === 0) {
        await this.sourceRepo.update(sourceId, {
          sourceStatus: "error",
          errorMessage:
            "No discovery strategy produced candidate scenes (heatmap, duration fallback and transcript)",
        });
        return { sceneCount: 0, sourceStatus: "error" };
      }

      await this.sourceRepo.update(sourceId, {
        sourceStatus: "completed",
        analyticsJson,
      });

      // S-D D2 (FR-009): one ranking order across strategies — candidates
      // are persisted by score descending (retention replay scores and the
      // weighted semantic scores share the 0…1 scale), so `rank` reflects
      // the ranking rather than discovery order. Deterministic tie-break on
      // the source start time.
      persist.sort((a, b) => b.score - a.score || a.startTime - b.startTime);

      let rank = 0;
      for (const candidate of persist) {
        rank++;
        await this.sceneRepo.create({
          projectId,
          sourceId,
          startTime: candidate.startTime,
          endTime: candidate.endTime,
          duration: candidate.duration,
          score: candidate.score,
          rank,
          analysisJson: candidate.analysisJson,
        });
      }

      this.logger.log(
        `Generated ${persist.length} scenes for source ${sourceId} (${persist.length - semanticCreated} retention/fallback, ${semanticCreated} semantic)`,
      );
      return { sceneCount: persist.length, sourceStatus: "completed" };
    } catch (error) {
      await this.sourceRepo.update(sourceId, {
        sourceStatus: "error",
        errorMessage: error instanceof Error ? error.message : "Analysis failed",
      });
      throw error;
    }
  }
}
