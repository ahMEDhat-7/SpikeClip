import type {
  PipelineRunStatus as SharedPipelineRunStatus,
  PipelineStage,
  StageExecutionStatus,
} from "@spikeclip/shared";

export interface Project {
  id: string;
  userId: string;
  youtubeConnectionId: string | null;
  name: string;
  description: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  /** PRD §10 production settings (B2) — `ProjectSettings` or null. */
  settings?: unknown;
}

export interface ProjectSource {
  id: string;
  projectId: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  publishedAt: string | null;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
  privacyStatus: string | null;
  metadataJson: unknown;
  analyticsJson: unknown;
  rightsConfirmed: boolean;
  rightsConfirmedAt: string | null;
  rightsConfirmedBy: string | null;
  sourceStatus: string;
  mediaStatus: string;
  storageKey: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectScene {
  id: string;
  projectId: string;
  sourceId: string;
  startTime: number;
  endTime: number;
  duration: number;
  score: number | null;
  rank: number | null;
  analysisJson: unknown;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeneratedClip {
  id: string;
  projectId: string;
  sceneId: string;
  sourceId: string;
  status: string;
  platform: string | null;
  aspectRatio: string | null;
  duration: number | null;
  editorConfigJson: unknown;
  outputStorageKey: string | null;
  fileUrl: string | null;
  size: number | null;
  progress: number;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ProjectWithDetails {
  project: Project;
  sources: ProjectSource[];
  scenes: ProjectScene[];
  clips: GeneratedClip[];
}

/** Lifecycle values are owned by the shared pipeline contract. */
export type PipelineRunStatusValue = SharedPipelineRunStatus;
export type PipelineStageStatusValue = StageExecutionStatus;

export interface PipelineStageView {
  stage: PipelineStage;
  order: number;
  status: PipelineStageStatusValue;
  attempts: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  artifact: Record<string, unknown> | null;
}

export interface PipelineRunView {
  id: string;
  projectId: string;
  sourceId: string;
  mode: string;
  status: PipelineRunStatusValue;
  currentStage: string | null;
  errorMessage: string | null;
  settings: Record<string, unknown>;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  stages: PipelineStageView[];
}

/** S-C (C7) — export package views (FR-017), matches `ExportPackageRecord`. */
export interface ExportPackageView {
  id: string;
  projectId: string;
  status: string;
  clipCount: number;
  includedCount: number;
  excludedCount: number;
  bytes: number | null;
  errorMessage: string | null;
  attempt: number;
  createdAt: string;
  completedAt: string | null;
}

export interface StartPipelineRunBody {
  sourceId: string;
  idempotencyKey?: string;
  settings?: Record<string, unknown>;
}

export interface ProjectApiPort {
  list(): Promise<Project[]>;
  get(projectId: string): Promise<Project>;
  create(data: { name: string; description?: string; youtubeConnectionId?: string; settings?: Record<string, unknown> }): Promise<Project>;
  update(projectId: string, data: { name?: string; description?: string; settings?: Record<string, unknown> }): Promise<Project>;
  remove(projectId: string): Promise<void>;
  getDetails(projectId: string): Promise<ProjectWithDetails>;
  listSources(projectId: string): Promise<ProjectSource[]>;
  addSource(projectId: string, videoId: string): Promise<ProjectSource>;
  addSourceByUrl(projectId: string, url: string): Promise<ProjectSource>;
  confirmSourceRights(projectId: string, sourceId: string): Promise<ProjectSource>;
  uploadSourceMedia(projectId: string, sourceId: string, file: File, onProgress?: (progress: number) => void, signal?: AbortSignal): Promise<ProjectSource>;
  removeSource(projectId: string, sourceId: string): Promise<void>;
  listScenes(projectId: string): Promise<ProjectScene[]>;
  generateScenes(projectId: string, sourceId: string): Promise<{ status: string; bullJobId?: string; sourceId?: string; message?: string }>;
  updateScene(projectId: string, sceneId: string, data: { startTime?: number; endTime?: number; status?: string }): Promise<ProjectScene>;
  removeScene(projectId: string, sceneId: string): Promise<void>;
  listClips(projectId: string): Promise<GeneratedClip[]>;
  getClip(projectId: string, clipId: string): Promise<GeneratedClip>;
  removeClip(projectId: string, clipId: string): Promise<void>;
  exportClips(projectId: string, sceneIds: string[], config?: { platform?: string; quality?: string; format?: string }): Promise<{ clipIds: string[]; count: number }>;
  /** S-C (C5) — pipeline run API (S-B). */
  listRuns(projectId: string): Promise<PipelineRunView[]>;
  startRun(projectId: string, body: StartPipelineRunBody): Promise<PipelineRunView>;
  getRun(projectId: string, runId: string): Promise<PipelineRunView>;
  cancelRun(projectId: string, runId: string): Promise<PipelineRunView>;
  /** S-C (C7) — export packages (FR-017). */
  listExports(projectId: string): Promise<ExportPackageView[]>;
  createExport(projectId: string): Promise<ExportPackageView>;
  downloadExport(projectId: string, exportId: string): Promise<{ url: string }>;
}
