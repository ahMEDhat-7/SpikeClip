/**
 * M1-10 — render job publisher port (swappable in tests).
 *
 * The API's render-create route persists the `RenderJob` row first, then
 * publishes `{ jobId }` to `QueueName.RENDER`. The production adapter
 * reuses the SAME BullMQ queue and connection options as the worker
 * (`render.worker.ts`); the e2e suite overrides the token with a stub
 * that only records published ids, so the API suite never needs the
 * consume-side worker or a running consumer.
 */
import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { QueueName } from "@spikeclip/shared";
import { renderConnectionOptions } from "../../infrastructure/render/render.worker";

export interface RenderJobPayload {
  readonly jobId: string;
}

export const V1_RENDER_JOB_PUBLISHER = "V1_RENDER_JOB_PUBLISHER";

export interface RenderJobPublisher {
  /** Enqueue the job; resolves with the BullMQ job id. */
  publish(jobId: string): Promise<string>;
}

@Injectable()
export class BullMqRenderJobPublisher implements RenderJobPublisher, OnModuleDestroy {
  private queue: Queue<RenderJobPayload> | null = null;

  publish(jobId: string): Promise<string> {
    const queue = this.queue ?? (this.queue = this.buildQueue());
    return queue.add("render", { jobId }, { jobId: `render-${jobId}` }).then((job) => job.id ?? `render-${jobId}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue !== null) {
      await this.queue.close();
      this.queue = null;
    }
  }

  private buildQueue(): Queue<RenderJobPayload> {
    return new Queue<RenderJobPayload>(QueueName.RENDER, {
      connection: renderConnectionOptions,
      defaultJobOptions: {
        // Mirrors the worker's retention so producer/consumer agree.
        removeOnComplete: { age: 3600, count: 100 },
        removeOnFail: { age: 86400, count: 50 },
      },
    });
  }
}
