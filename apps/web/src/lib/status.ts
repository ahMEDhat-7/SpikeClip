/**
 * Human status words and names (C11, C12). Raw enum values such as
 * `awaiting_rights` or `pass_with_warnings` never reach the UI directly.
 */
export type StatusTone = "neutral" | "active" | "success" | "warning" | "danger" | "info";

export interface StatusInfo {
  readonly label: string;
  readonly tone: StatusTone;
}

/**
 * Maps every known raw status to its key under `workspace.status`, so UI
 * surfaces can localize the human word while `formatStatus` stays the
 * English fallback for non-UI callers and unknown values.
 */
const STATUS_KEY: Record<string, string> = {
  pending: "pending",
  queued: "queued",
  waiting: "waiting",
  draft: "draft",
  idle: "notStarted",
  skipped: "manualStep",
  deferred: "later",
  running: "inProgress",
  in_progress: "inProgress",
  processing: "processing",
  rendering: "rendering",
  analyzing: "analyzing",
  downloading: "downloading",
  acquiring: "fetchingVideo",
  active: "active",
  completed: "done",
  complete: "done",
  done: "done",
  succeeded: "done",
  ready: "ready",
  available: "ready",
  pass: "passed",
  passed: "passed",
  pass_with_warnings: "readyWithWarnings",
  warning: "needsLook",
  awaiting_rights: "needsRights",
  unavailable: "unavailable",
  cancelled: "cancelled",
  canceled: "cancelled",
  failed: "failed",
  error: "failed",
  fail: "failed",
  expired: "expired",
};

export function statusTranslationKey(raw: string | null | undefined): string | null {
  if (!raw) return "unknown";
  return STATUS_KEY[raw.toLowerCase()] ?? null;
}

const STATUS: Record<string, StatusInfo> = {
  pending: { label: "Waiting", tone: "neutral" },
  queued: { label: "Queued", tone: "neutral" },
  waiting: { label: "Waiting", tone: "neutral" },
  draft: { label: "Draft", tone: "neutral" },
  idle: { label: "Not started", tone: "neutral" },
  skipped: { label: "Manual step", tone: "neutral" },
  deferred: { label: "Later", tone: "neutral" },
  running: { label: "In progress", tone: "active" },
  processing: { label: "Processing", tone: "active" },
  rendering: { label: "Rendering", tone: "active" },
  analyzing: { label: "Analyzing", tone: "active" },
  downloading: { label: "Downloading", tone: "active" },
  acquiring: { label: "Fetching video", tone: "active" },
  in_progress: { label: "In progress", tone: "active" },
  active: { label: "Active", tone: "active" },
  completed: { label: "Done", tone: "success" },
  complete: { label: "Done", tone: "success" },
  done: { label: "Done", tone: "success" },
  ready: { label: "Ready", tone: "success" },
  available: { label: "Ready", tone: "success" },
  succeeded: { label: "Done", tone: "success" },
  pass: { label: "Passed", tone: "success" },
  passed: { label: "Passed", tone: "success" },
  pass_with_warnings: { label: "Ready with warnings", tone: "warning" },
  warning: { label: "Needs a look", tone: "warning" },
  awaiting_rights: { label: "Needs rights", tone: "warning" },
  unavailable: { label: "Unavailable", tone: "warning" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  canceled: { label: "Cancelled", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
  error: { label: "Failed", tone: "danger" },
  fail: { label: "Failed", tone: "danger" },
  expired: { label: "Expired", tone: "warning" },
};

function titleCase(raw: string): string {
  const words = raw.replace(/[_-]+/g, " ").trim();
  return words.length === 0 ? "Unknown" : words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatStatus(raw: string | null | undefined): StatusInfo {
  if (!raw) return { label: "Unknown", tone: "neutral" };
  return STATUS[raw.toLowerCase()] ?? { label: titleCase(raw), tone: "neutral" };
}

/** `m:ss` (or `h:mm:ss`) for a time in seconds; tabular-friendly. */
export function formatClipTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "–";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function formatRange(start: number, end: number): string {
  return `${formatClipTime(start)}–${formatClipTime(end)}`;
}

/** `12s`, `1m 05s` */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "–";
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

/** "Clip 2 · 0:32–0:47" — rank-based, never an id fragment. */
export function clipName(rank: number | null | undefined, start?: number, end?: number): string {
  const base = rank !== null && rank !== undefined && rank > 0 ? `Clip ${rank}` : "Clip";
  return start !== undefined && end !== undefined ? `${base} · ${formatRange(start, end)}` : base;
}

/** "Run #3 · 24 Dec" */
export function runName(index: number, createdAt: string | null | undefined): string {
  const date = createdAt ? new Date(createdAt) : null;
  const when =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString(undefined, { day: "numeric", month: "short" })
      : null;
  return when ? `Run #${index} · ${when}` : `Run #${index}`;
}

/** 0–1 or 0–100 score → 0–100 integer, or null. */
export function scorePercent(score: number | null | undefined): number | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  const pct = score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/** Heat bucket 0–4 for a 0–100 score. */
export function heatLevel(pct: number | null): 0 | 1 | 2 | 3 | 4 {
  if (pct === null) return 0;
  if (pct >= 85) return 4;
  if (pct >= 70) return 3;
  if (pct >= 50) return 2;
  if (pct >= 30) return 1;
  return 0;
}
