import { Injectable, Logger, Inject, Optional } from "@nestjs/common";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { extractTopScenes, generateFallbackScenes, overlapRatio, type HeatmapSpike } from "@spikeclip/shared";
import { SemanticMomentsService } from "./semantic-moments.service";

/**
 * Stage 05 discovery orchestration (docs/PIPELINE-SPECIFICATION.md §7).
 *
 * Official YouTube Data API metadata supplies public video facts. When the
 * project owner has eligible creator authorization, YouTube Analytics
 * audience-retention reports are used as a discovery signal. Missing or
 * ineligible reports fall back explicitly to duration and transcript signals;
 * no public Studio heatmap or synthetic retention data is claimed.
 */

function parseIsoDurationSeconds(value: string): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value);
  if (!match) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

type RetentionPoint = Awaited<ReturnType<YoutubeStudioProvider["getVideoRetention"]>>[number];

function buildRetentionSpikes(points: RetentionPoint[], durationSec: number): HeatmapSpike[] {
  const byRatio = new Map<number, RetentionPoint>();
  for (const point of points) {
    if (
      Number.isFinite(point.elapsedVideoTimeRatio) &&
      point.elapsedVideoTimeRatio >= 0 &&
      point.elapsedVideoTimeRatio < 1 &&
      Number.isFinite(point.audienceWatchRatio) &&
      point.audienceWatchRatio > 0
    ) {
      // Keep one deterministic sample per elapsed-time position.
      byRatio.set(point.elapsedVideoTimeRatio, point);
    }
  }

  const ordered = [...byRatio.values()].sort(
    (a, b) => a.elapsedVideoTimeRatio - b.elapsedVideoTimeRatio,
  );
  return ordered.flatMap((point, index) => {
    const nextRatio = ordered[index + 1]?.elapsedVideoTimeRatio ?? 1;
    const start_time = Math.max(0, Math.floor(point.elapsedVideoTimeRatio * durationSec));
    const end_time = Math.min(durationSec, Math.ceil(nextRatio * durationSec));
    if (end_time <= start_time) return [];
    return [{ start_time, end_time, value: point.audienceWatchRatio }];
  });
}

function validReportDate(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const date = value.slice(0, 10);
  const parsed = new Date(date + "T00:00:00.000Z");
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : date;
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

  async generateScenes(projectId: string, sourceId: string, userId?: string): Promise<{ sceneCount: number; sourceStatus: string }> {
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new Error("Source not found");
    }

    await this.sourceRepo.update(sourceId, { sourceStatus: "analyzing" });

    try {
      const metadata = await this.youtube.getPublicVideo(source.youtubeVideoId);
      // Public Data API metadata supplies video facts. Creator retention is
      // queried separately through the authorized Analytics API when eligible.
      const durationSec = parseIsoDurationSeconds(metadata.duration);
      const persist: Array<{
        startTime: number;
        endTime: number;
        duration: number;
        score: number;
        analysisJson: Record<string, unknown>;
      }> = [];

      let retentionStatus: "not_requested" | "unavailable" | "no_report" | "available" = "not_requested";
      let retentionPoints: RetentionPoint[] = [];
      const startDate = validReportDate(source.publishedAt) ?? validReportDate(metadata.publishedAt);
      const endDate = new Date().toISOString().slice(0, 10);

      if (userId && startDate && startDate <= endDate && durationSec > 0) {
        try {
          retentionPoints = await this.youtube.getVideoRetention(userId, source.youtubeVideoId, startDate, endDate);
          retentionStatus = retentionPoints.length > 0 ? "available" : "no_report";
        } catch (error) {
          // Retention is an optional, creator-authorized signal. Missing
          // account scopes, non-owned videos, unavailable reports, quota or
          // provider outages must not block the authorized-media pipeline.
          retentionStatus = "unavailable";
          this.logger.warn(
            "Creator retention unavailable for source " + sourceId + ": " +
            (error instanceof Error ? error.name : "provider_error"),
          );
        }
      }

      const retentionSpikes = buildRetentionSpikes(retentionPoints, durationSec);
      if (retentionStatus === "available" && retentionSpikes.length === 0) {
        retentionStatus = "no_report";
      }
      const retentionScenes = retentionSpikes.length > 0 ? extractTopScenes(retentionSpikes) : [];
      for (const scene of retentionScenes) {
        const samples = retentionPoints.filter((point) =>
          point.elapsedVideoTimeRatio >= scene.start_time / durationSec &&
          point.elapsedVideoTimeRatio <= scene.end_time / durationSec,
        );
        const relativeSamples = samples
          .map((point) => point.relativeRetentionPerformance)
          .filter(Number.isFinite);
        persist.push({
          startTime: scene.start_time,
          endTime: scene.end_time,
          duration: scene.duration,
          score: scene.score,
          analysisJson: {
            discovery: "youtube_analytics_retention",
            provider: "youtube-analytics",
            metrics: ["audienceWatchRatio", "relativeRetentionPerformance"],
            confidence: scene.confidence,
            peakIntensity: scene.peak_intensity,
            avgIntensity: scene.avg_intensity,
            sampleCount: samples.length,
            relativeRetentionPerformance: relativeSamples.length > 0
              ? relativeSamples.reduce((sum, value) => sum + value, 0) / relativeSamples.length
              : null,
          },
        });
      }

      if (persist.length === 0) {
        this.logger.log(
          "No usable creator-retention candidates for source " + sourceId +
          "; using explicitly labelled duration fallback",
        );
        const fallbackScenes = generateFallbackScenes(durationSec);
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

      const analyticsJson = {
        viewCount: Number(metadata.viewCount) || 0,
        uploadDate: metadata.publishedAt,
        channelName: metadata.channelTitle,
        retention: {
          status: retentionStatus,
          provider: retentionStatus === "available" ? "youtube-analytics" : null,
          sampleCount: retentionPoints.length,
          startDate,
          endDate,
        },
      };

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
            "No discovery strategy produced candidate scenes (duration fallback and transcript)",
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
        `Generated ${persist.length} scenes for source ${sourceId} (${persist.length - semanticCreated} duration-fallback, ${semanticCreated} semantic)`,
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
