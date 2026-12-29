type RecordValue = Record<string, unknown>;
function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasOnlyKeys(value: RecordValue, required: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key));
}
function nonEmptyString(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
export interface SourceJobContract { jobId: string; userId: string; start: number; end: number }
export function isSourceJobContract(value: unknown): value is SourceJobContract {
  if (!isRecord(value) || !hasOnlyKeys(value, ["jobId", "userId", "start", "end"])) return false;
  return nonEmptyString(value.jobId) && nonEmptyString(value.userId) &&
    typeof value.start === "number" && Number.isFinite(value.start) && value.start >= 0 &&
    typeof value.end === "number" && Number.isFinite(value.end) && value.end > value.start && value.end <= 10_800;
}
export interface SceneGenerationJobContract { sourceId: string; projectId: string; userId: string }
export function isSceneGenerationJobContract(value: unknown): value is SceneGenerationJobContract {
  return isRecord(value) && hasOnlyKeys(value, ["sourceId", "projectId", "userId"]) &&
    nonEmptyString(value.sourceId) && nonEmptyString(value.projectId) && nonEmptyString(value.userId);
}
export interface HeatmapJobContract { jobId: string; url: string; userId: string }
export function isHeatmapJobContract(value: unknown): value is HeatmapJobContract {
  if (!isRecord(value) || !hasOnlyKeys(value, ["jobId", "url", "userId"])) return false;
  if (!nonEmptyString(value.jobId) || !nonEmptyString(value.userId) || !nonEmptyString(value.url, 2048)) return false;
  try {
    const url = new URL(value.url);
    return url.protocol === "https:" &&
      (url.hostname === "youtube.com" || url.hostname.endsWith(".youtube.com") ||
       url.hostname === "youtu.be" || url.hostname === "www.youtube-nocookie.com");
  } catch { return false; }
}
const CLIP_OPTIONAL_KEYS = ["vertical", "platform", "format", "quality", "captions", "music", "templateId", "templateConfig", "actions"] as const;
export function isClipExportJobContract(value: unknown): value is RecordValue {
  if (!isRecord(value) || !hasOnlyKeys(value, ["jobId", "clipId", "sceneIndex", "startTime", "endTime"], CLIP_OPTIONAL_KEYS)) return false;
  if (!nonEmptyString(value.jobId) || !nonEmptyString(value.clipId) ||
      !Number.isSafeInteger(value.sceneIndex) || (value.sceneIndex as number) < 0 ||
      typeof value.startTime !== "number" || !Number.isFinite(value.startTime) || value.startTime < 0 ||
      typeof value.endTime !== "number" || !Number.isFinite(value.endTime) ||
      value.endTime <= value.startTime || value.endTime > 10_800) return false;
  if (value.vertical !== undefined && typeof value.vertical !== "boolean") return false;
  for (const key of ["platform", "format", "quality", "templateId"] as const) {
    if (value[key] !== undefined && !nonEmptyString(value[key], 64)) return false;
  }
  if (value.captions !== undefined && !Array.isArray(value.captions)) return false;
  if (value.actions !== undefined && !Array.isArray(value.actions)) return false;
  if (value.music !== undefined && !isRecord(value.music)) return false;
  if (value.templateConfig !== undefined && !isRecord(value.templateConfig)) return false;
  return true;
}
export function isExportPackageJobContract(value: unknown): value is { exportId: string } {
  return isRecord(value) && hasOnlyKeys(value, ["exportId"]) && nonEmptyString(value.exportId);
}
export function isTranscriptionJobContract(value: unknown): value is { projectId: string; sourceId: string } {
  return isRecord(value) && hasOnlyKeys(value, ["projectId", "sourceId"]) &&
    nonEmptyString(value.projectId) && nonEmptyString(value.sourceId);
}
