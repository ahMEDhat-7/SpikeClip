import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  parseStoredTranscript,
  consolidateCandidates,
  discoverSemanticMoments,
  rankMoments,
  type ObjectiveProfileName,
  type RankedMoment,
} from "@spikeclip/shared";
import {
  CONTENT_MAP_REPOSITORY,
  type ContentMapRepository,
} from "../../domain/repositories/content-map.repository";

/**
 * Stage 05/06 read side — transcript-driven moment discovery and ranking
 * (docs/PIPELINE-SPECIFICATION.md §7–§8, FR-008/FR-009).
 *
 * Discovery is a pure function of the stored ContentMap, so this service only
 * loads and validates the transcript, then delegates. It never mutates state:
 * persisting candidates is the scene-generation worker's job.
 */
@Injectable()
export class SemanticMomentsService {
  private readonly logger = new Logger(SemanticMomentsService.name);

  constructor(
    @Inject(CONTENT_MAP_REPOSITORY) private readonly contentMapRepo: ContentMapRepository,
  ) {}

  async discover(
    sourceId: string,
    objective: ObjectiveProfileName = "general",
  ): Promise<SemanticMomentsResult> {
    const record = await this.contentMapRepo.findLatestBySource(sourceId);
    if (!record) {
      return emptyResult(sourceId, objective, "no_transcript");
    }

    // Stored provider output is re-validated at read time: a corrupt or
    // provider-drifted payload must never reach discovery as `any`.
    const parsed = parseStoredTranscript(record.segments);
    if (!parsed.ok) {
      this.logger.warn(
        `ContentMap ${record.id} for source ${sourceId} failed transcript validation: ${parsed.error.slice(0, 300)}`,
      );
      return emptyResult(sourceId, objective, "invalid_transcript");
    }

    const discovered = discoverSemanticMoments(parsed.segments, {
      maxCandidates: 24,
    });
    const consolidated = consolidateCandidates(discovered);
    const ranked = rankMoments(consolidated, { objective });

    return {
      sourceId,
      status: "ok",
      transcriptAvailable: true,
      contentMapId: record.id,
      contentMapVersion: record.version,
      provider: record.provider,
      model: record.model,
      language: record.language,
      objective,
      weightsVersion: ranked[0]?.weightsVersion ?? "1",
      discoveredCount: discovered.length,
      momentCount: ranked.length,
      moments: ranked,
    };
  }
}

export type SemanticMomentsStatus = "ok" | "no_transcript" | "invalid_transcript";

export interface SemanticMomentsResult {
  readonly sourceId: string;
  readonly status: SemanticMomentsStatus;
  readonly transcriptAvailable: boolean;
  readonly contentMapId: string | null;
  readonly contentMapVersion: number | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly language: string | null;
  readonly objective: ObjectiveProfileName;
  readonly weightsVersion: string;
  /** Candidates before consolidation (multiple strategies may describe one moment). */
  readonly discoveredCount: number;
  readonly momentCount: number;
  readonly moments: readonly RankedMoment[];
}

function emptyResult(
  sourceId: string,
  objective: ObjectiveProfileName,
  status: SemanticMomentsStatus,
): SemanticMomentsResult {
  return {
    sourceId,
    status,
    transcriptAvailable: false,
    contentMapId: null,
    contentMapVersion: null,
    provider: null,
    model: null,
    language: null,
    objective,
    weightsVersion: "1",
    discoveredCount: 0,
    momentCount: 0,
    moments: [],
  };
}
