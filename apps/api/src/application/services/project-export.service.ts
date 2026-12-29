import { Injectable, Inject, Logger, BadRequestException, NotFoundException } from "@nestjs/common";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { GENERATED_CLIP_REPOSITORY, type GeneratedClipRepository } from "../../domain/repositories/generated-clip.repository";
import { USER_REPOSITORY, type UserRepository } from "../../domain/repositories/user.repository";
import { ProjectAccessService } from "./project-access.service";
import { QUEUE_SERVICE, type QueueService } from "../../domain/services/queue";
import { UNLIMITED } from "@spikeclip/shared";
import { PrismaService } from "../../infrastructure/database/prisma.service";

@Injectable()
export class ProjectExportService {
  private readonly logger = new Logger(ProjectExportService.name);

  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(PROJECT_SCENE_REPOSITORY) private readonly sceneRepo: ProjectSceneRepository,
    @Inject(GENERATED_CLIP_REPOSITORY) private readonly clipRepo: GeneratedClipRepository,
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    private readonly access: ProjectAccessService,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly prisma: PrismaService,
  ) {}

  async exportClips(
    userId: string,
    projectId: string,
    sceneIds: string[],
    config?: { platform?: string; quality?: string; format?: string },
  ) {
    // Exporting is an `exportClips` capability: every organization role may
    // do it, only non-members and unknown projects get 404.
    await this.access.requireExport(projectId, userId);

    if (!Array.isArray(sceneIds) || sceneIds.length === 0) {
      throw new BadRequestException("At least one scene ID is required");
    }
    if (new Set(sceneIds).size !== sceneIds.length) {
      throw new BadRequestException("Duplicate scene IDs are not allowed");
    }

    // Fetch scenes and verify they belong to the project
    const scenes = await Promise.all(
      sceneIds.map((id) => this.sceneRepo.findById(id)),
    );
    const invalidScene = scenes.find(
      (s) => !s || s.projectId !== projectId,
    );
    if (invalidScene) {
      throw new BadRequestException("One or more scenes do not belong to this project");
    }

    const sources = await Promise.all(
      scenes.map((scene) => this.sourceRepo.findById(scene!.sourceId)),
    );
    const invalidSource = sources.find(
      (source) => !source || source.projectId !== projectId || !source.rightsConfirmed,
    );
    if (invalidSource) {
      throw new BadRequestException("Every exported scene must have a project-owned source with confirmed processing rights");
    }

    // Do not accept export jobs that can only fail later in the worker. A
    // YouTube URL is metadata; exports require the authorized original object.
    const unavailableMedia = sources.find(
      (source) =>
        !source ||
        source.mediaStatus !== "available" ||
        typeof source.storageKey !== "string" ||
        source.storageKey.length === 0 ||
        source.storageKey.startsWith("sources/scoped/"),
    );
    if (unavailableMedia) {
      throw new BadRequestException(
        "Upload the authorized original video before exporting clips.",
      );
    }

    const invalidTimeRange = scenes.some((scene, index) => {
      const source = sources[index];
      return (
        !scene ||
        !Number.isFinite(scene.startTime) ||
        !Number.isFinite(scene.endTime) ||
        scene.startTime < 0 ||
        scene.endTime <= scene.startTime ||
        (source?.duration !== null &&
          source?.duration !== undefined &&
          source.duration > 0 &&
          scene.endTime > source.duration)
      );
    });
    if (invalidTimeRange) {
      throw new BadRequestException("Every exported scene must have a valid time range within its source duration");
    }

    // Check the current allowance for a useful error, then reserve the batch
    // with one conditional SQL update to make the decision race-safe.
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundException("User not found");
    }
    await this.userRepo.checkAndResetMonthlyUsage(userId, user.analysesResetAt);
    const refreshedUser = await this.userRepo.findById(userId);
    if (!refreshedUser) {
      throw new NotFoundException("User not found");
    }
    if (refreshedUser.clipsLimit !== UNLIMITED && refreshedUser.clipsUsed + sceneIds.length > refreshedUser.clipsLimit) {
      throw new BadRequestException(
        `Clip export limit reached. You have ${refreshedUser.clipsLimit - refreshedUser.clipsUsed} clips remaining on your current plan.`,
      );
    }
    const reserved = await this.userRepo.incrementClips(userId, sceneIds.length);
    if (!reserved) {
      throw new BadRequestException("Clip export limit reached on your current plan");
    }

    const clipIds: string[] = [];
    let pendingClipId: string | undefined;

    try {
      for (let index = 0; index < scenes.length; index += 1) {
        const scene = scenes[index]!;
        const source = sources[index]!;

        const clip = await this.clipRepo.create({
          projectId,
          sceneId: scene.id,
          sourceId: source.id,
          platform: config?.platform,
          aspectRatio: "9:16",
          duration: scene.duration,
        });
        pendingClipId = clip.id;

        const payload = {
          clipId: clip.id,
          projectId,
          sourceId: source.id,
          sceneId: scene.id,
          videoUrl: source.youtubeUrl,
          startTime: scene.startTime,
          endTime: scene.endTime,
          platform: config?.platform,
          quality: config?.quality,
          format: config?.format,
        };
        // Mark the durable row as queued before recording dispatch intent;
        // maintenance can reconstruct an outbox event if this process dies
        // between these writes.
        const dedupeKey = `project.export.requested:${clip.id}`;
        // The queued domain transition and its dispatch intent are one commit.
        // A crash can therefore leave either a draft clip with no intent, or a
        // queued clip with a durable intent, never queued work without intent.
        await this.prisma.$transaction(async (tx) => {
          const queued = await tx.generatedClip.updateMany({
            where: { id: clip.id, status: "draft" },
            data: { status: "queued" },
          });
          if (queued.count !== 1) {
            throw new Error(`Clip ${clip.id} could not transition from draft to queued`);
          }
          await tx.outboxEvent.upsert({
            where: { dedupeKey },
            create: {
              eventType: "project.export.requested",
              aggregateId: clip.id,
              schemaVersion: 1,
              dedupeKey,
              payload,
            },
            update: {},
          });
        });
        try {
          await this.queueService.addProjectExportJob(payload);
          await this.prisma.outboxEvent.updateMany({
            where: { dedupeKey, status: "pending" },
            data: {
              status: "delivered",
              deliveredAt: new Date(),
              leaseToken: null,
              leaseUntil: null,
              lastError: null,
            },
          });
        } catch (dispatchError) {
          // Keep the clip and its durable intent; the maintenance relay will
          // dispatch it when Redis is healthy. It is not an unqueued failure.
          this.logger.warn(
            `Project export dispatch deferred to outbox clipId=${clip.id}: ${dispatchError instanceof Error ? dispatchError.message.slice(0, 160) : "queue unavailable"}`,
          );
        }

        clipIds.push(clip.id);
        pendingClipId = undefined;
      }
    } catch (error) {
      // Keep quota for jobs that were successfully enqueued. Remove the
      // current unqueued row and release all remaining reservations.
      if (pendingClipId) {
        await this.clipRepo.delete(pendingClipId).catch((cleanupError) => {
          this.logger.error(`Failed to remove unqueued clip ${pendingClipId}: ${cleanupError}`);
        });
      }
      const unusedReservations = sceneIds.length - clipIds.length;
      if (unusedReservations > 0) {
        const released = await this.userRepo.decrementClips(userId, unusedReservations).catch((releaseError) => {
          this.logger.error(`Failed to release ${unusedReservations} clip quota reservations: ${releaseError}`);
          return false;
        });
        if (!released) {
          this.logger.error(`Clip quota reservation release did not update user ${userId}`);
        }
      }
      throw error;
    }

    this.logger.log(`Enqueued ${clipIds.length} clip export(s) for project ${projectId}`);

    return { clipIds, count: clipIds.length };
  }
}
