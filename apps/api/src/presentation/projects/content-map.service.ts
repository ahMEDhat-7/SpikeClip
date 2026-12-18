import { Injectable, Inject, Logger, NotFoundException, BadRequestException } from "@nestjs/common";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { QUEUE_SERVICE, type QueueService } from "../../domain/services/queue";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { BudgetService } from "../../application/services/budget.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";

export interface ContentMapResponse {
  id: string;
  projectId: string;
  projectSourceId: string;
  version: number;
  provider: string;
  model: string;
  language: string | null;
  segments: unknown;
  provenanceJson: unknown;
  createdAt: Date;
}

/**
 * Stage 04 content understanding HTTP surface (docs/PIPELINE-SPECIFICATION.md
 * §6). `requestTranscription` only enqueues — long media processing never runs
 * inside the HTTP request lifecycle (AGENTS.md).
 */
@Injectable()
export class ContentMapService {
  private readonly logger = new Logger(ContentMapService.name);

  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly budget: BudgetService,
  ) {}

  async requestTranscription(userId: string, projectId: string, sourceId: string): Promise<{ jobId: string; status: "queued" }> {
    // Queuing transcription mutates pipeline state: editors and above only.
    const source = await this.resolveSource(userId, projectId, sourceId, "edit");
    if (!source.rightsConfirmed) {
      throw new BadRequestException("Source rights must be confirmed before transcription");
    }
    // C3c — PRD §16 fail-closed monthly cap: after authz, before the ASR
    // spend this job initiates.
    await this.budget.assertWithinBudget();
    const jobId = await this.queueService.addTranscriptionJob({ projectId, sourceId });
    this.logger.log(`Queued transcription for source ${sourceId} (job ${jobId})`);
    return { jobId, status: "queued" };
  }

  /**
   * Tenant check only — used by routes (e.g. moment discovery) that must
   * answer for a source that may not have a ContentMap yet.
   * Throws 404 for both unknown projects and cross-tenant access.
   */
  async assertAccess(userId: string, projectId: string, sourceId: string): Promise<void> {
    await this.resolveSource(userId, projectId, sourceId, "view");
  }

  async getContentMap(userId: string, projectId: string, sourceId: string): Promise<ContentMapResponse> {
    await this.resolveSource(userId, projectId, sourceId, "view");
    const record = await this.prisma.contentMap.findFirst({
      where: { projectSourceId: sourceId },
      orderBy: { version: "desc" },
    });
    if (!record) {
      throw new NotFoundException("Content map not found");
    }
    return {
      id: record.id,
      projectId: record.projectId,
      projectSourceId: record.projectSourceId,
      version: record.version,
      provider: record.provider,
      model: record.model,
      language: record.language,
      segments: record.segments,
      provenanceJson: record.provenanceJson,
      createdAt: record.createdAt,
    };
  }

  /**
   * Throws 404 for unknown projects and cross-tenant access (no leaks).
   * `capability` is "edit" for state-changing calls and "view" for reads, so
   * a viewer-role member can read a ContentMap but never queue work.
   */
  private async resolveSource(
    userId: string,
    projectId: string,
    sourceId: string,
    capability: "view" | "edit",
  ) {
    if (capability === "edit") {
      await this.access.requireEdit(projectId, userId);
    } else {
      await this.access.requireView(projectId, userId);
    }
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new NotFoundException("Source not found");
    }
    return source;
  }
}
