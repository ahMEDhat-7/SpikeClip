import type { StudioAction } from "@spikeclip/shared";

export const QUEUE_SERVICE = "QUEUE_SERVICE";

/**
 * S-B stage-job enqueue options — a structural subset of BullMQ's
 * `JobsOptions`, so the domain port stays framework-free while remaining
 * directly passable to `Queue.add`.
 */
export interface StageJobOptions {
  jobId?: string;
  attempts?: number;
  backoff?: { type: "fixed" | "exponential" | "custom"; delay?: number };
  /** BullMQ `KeepJobs`: object form requires `age` (seconds). */
  removeOnComplete?: { age: number; count?: number };
  removeOnFail?: { age: number; count?: number };
}

export interface ExportJobConfig {
  clipId: string;
  sceneIndex: number;
  videoUrl: string;
  startTime: number;
  endTime: number;
  vertical?: boolean;
  platform?: string;
  format?: string;
  quality?: string;
  captions?: Array<{
    text: string;
    font: string;
    size: number;
    color: string;
    position: string;
    textAlign?: string;
    startFrame?: number;
    endFrame?: number;
    animation: string;
    textStyle?: string;
    opacity?: number;
    backgroundColor?: string;
    backgroundEnabled?: boolean;
    strokeWidth?: number;
    shadowRadius?: number;
    x?: number;
    y?: number;
  }>;
  music?: {
    fileKey: string;
    volume: number;
    originalVolume: number;
    fadeIn: number;
    fadeOut: number;
  };
  templateId?: string;
  templateConfig?: Record<string, unknown>;
  actions?: StudioAction[];
}

export interface ProjectExportJobData {
  clipId: string;
  projectId: string;
  sourceId: string;
  sceneId: string;
  videoUrl: string;
  startTime: number;
  endTime: number;
  platform?: string;
  quality?: string;
  format?: string;
}

export interface TranscriptionJobData {
  projectId: string;
  sourceId: string;
}

export interface ExportPackageJobData {
  exportId: string;
}

export interface QueueService {
  addAnalysisJob(jobId: string, data: { url: string; userId: string }): Promise<void>;
  addExportJob(jobId: string, data: ExportJobConfig, dependsOn?: string): Promise<void>;
  addSourceJob(jobId: string, data: { userId: string; start: number; end: number }): Promise<string>;
  addSceneGenerationJob(data: { sourceId: string; projectId: string; userId: string }): Promise<string>;
  addProjectExportJob(data: ProjectExportJobData): Promise<string>;
  addTranscriptionJob(data: TranscriptionJobData): Promise<string>;
  addExportPackageJob(data: ExportPackageJobData): Promise<string>;
  /**
   * S-B: enqueue one pipeline stage job. The caller supplies the deterministic
   * jobId/attempts/backoff (see `pipeline-orchestrator.enqueueStage`), so this
   * is a thin pass-through to the `pipeline` queue.
   */
  addPipelineStage(
    data: { runId: string; stage: string },
    opts?: StageJobOptions,
  ): Promise<void>;
  getJobCounts(): Promise<{
    analysis: { waiting: number; active: number; completed: number; failed: number };
    export: { waiting: number; active: number; completed: number; failed: number };
    source: { waiting: number; active: number; completed: number; failed: number };
  }>;
  /**
   * C5 (audit S-5): job counts for EVERY queue this process constructs,
   * keyed by queue name — the /api/metrics scrape exports these as
   * `spikeclip_queue_jobs` depth gauges. Unlike `getJobCounts()` (the
   * health-check subset), this covers all API-side queues so render/
   * packaging/retention backlogs are visible to Prometheus.
   */
  getAllJobCounts(): Promise<
    Record<string, { waiting: number; active: number; completed: number; failed: number }>
  >;
}
