import type {
  CaptionCue,
  HeatmapSpike,
  NormCropRect,
  ScoredBlock,
  StudioAction,
  VideoSegment,
} from "@spikeclip/shared";
import type { ChatMessage } from "@/presentation/components/studio/ChatPanel";
import type { ProjectSettingsValues } from "@/presentation/components/projects/ProjectSettingsFields";

export interface PreviewProject {
  id: string;
  name: string;
  description: string;
  status: "active" | "completed" | "draft";
  language: "ar" | "en" | "auto";
  sourceCount: number;
  sceneCount: number;
  clipCount: number;
  updatedAt: string;
  settings: ProjectSettingsValues;
}

export interface PreviewSource {
  id: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  sourceStatus: string;
  mediaStatus: string;
  viewCount: number | null;
  rightsConfirmed: boolean;
}

export interface PreviewScene {
  id: string;
  sourceId: string;
  startTime: number;
  endTime: number;
  duration: number;
  score: number | null;
  rank: number | null;
  status: string;
}

export type PreviewStageStatus =
  | "completed"
  | "running"
  | "pending"
  | "failed"
  | "skipped"
  | "manual";

export interface PreviewPipelineStage {
  id: string;
  key: string;
  label: string;
  status: PreviewStageStatus;
  attempt: number;
  durationSec: number | null;
  detail: string;
}

export interface PreviewClip {
  id: string;
  title: string;
  platform: string;
  durationSec: number;
  status: "completed" | "queued" | "failed";
  qaPassed: boolean;
  bytes: number | null;
  language: "ar" | "en" | "mixed";
}

export interface PreviewExportPackage {
  id: string;
  status: "ready" | "queued" | "running" | "failed";
  includedCount: number;
  clipCount: number;
  bytes: number | null;
  createdAt: string;
  errorMessage: string | null;
}

export interface PreviewUsage {
  transcriptionRuns: number;
  transcriptionMinutes: number;
  rendersTotal: number;
  rendersSucceeded: number;
  rendersFailed: number;
  storageBytes: number;
  exportsCompleted: number;
  exportsTotal: number;
  estimatedCostUsd: number;
  costVersion: string;
}

export interface PreviewProfile {
  name: string;
  email: string;
  plan: "free" | "pro" | "team";
  analysesUsed: number;
  analysesLimit: number;
  storageUsedBytes: number;
  storageLimitBytes: number;
  memberSince: string;
  providers: Array<{ name: string; connected: boolean; detail: string }>;
}

export type OrgRole = "owner" | "admin" | "editor" | "viewer";

export interface PreviewOrg {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  memberCount: number;
  projectCount: number;
  plan: "team" | "studio" | "free";
  createdAt: string;
}

export interface PreviewOrgMember {
  id: string;
  name: string;
  email: string;
  role: OrgRole;
  joinedAt: string;
}

export interface PreviewInvite {
  id: string;
  email: string;
  role: Exclude<OrgRole, "owner">;
  sentAt: string;
  expiresAt: string;
}

export interface PreviewAuditEvent {
  id: string;
  actor: string;
  action: string;
  target: string;
  timestamp: string;
}

export const PREVIEW_PROJECTS: PreviewProject[] = [
  {
    id: "proj-cairo-podcast",
    name: "Tech Podcast Ep. 14 — Arabic + English",
    description: "Long-form founder interview covering AI video pipelines, bilingual captions, and creator retention.",
    status: "active",
    language: "ar",
    sourceCount: 2,
    sceneCount: 8,
    clipCount: 5,
    updatedAt: "2026-12-25T09:15:00Z",
    settings: {
      mode: "assisted",
      language: "ar",
      clipCount: 6,
      durationProfile: "30-60",
      objective: "educational",
      outputProfile: "vertical-916",
    },
  },
  {
    id: "proj-launch-keynote",
    name: "Product Launch Keynote 2026",
    description: "High-density product demo clips tailored for YouTube Shorts and LinkedIn vertical feeds.",
    status: "completed",
    language: "en",
    sourceCount: 1,
    sceneCount: 12,
    clipCount: 9,
    updatedAt: "2026-12-24T17:42:00Z",
    settings: {
      mode: "automatic",
      language: "en",
      clipCount: 9,
      durationProfile: "30-45",
      objective: "promotional",
      outputProfile: "vertical-916",
    },
  },
  {
    id: "proj-cairo-founders",
    name: "Cairo Founders Roundtable",
    description: "Code-switching Arabic and English panel session on bootstrapped SaaS distribution.",
    status: "draft",
    language: "auto",
    sourceCount: 1,
    sceneCount: 0,
    clipCount: 0,
    updatedAt: "2026-12-23T11:08:00Z",
    settings: {
      mode: "assisted",
      language: "auto",
      clipCount: 5,
      durationProfile: "45-60",
      objective: "storytelling",
      outputProfile: "vertical-916",
    },
  },
];

export const PREVIEW_SOURCES: PreviewSource[] = [
  {
    id: "src-1",
    youtubeVideoId: "dQw4w9WgXcQ",
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    title: "بودكاست التقنية #14: بناء منتجات فيديو ذكية للعالم العربي",
    thumbnailUrl: null,
    duration: 2840,
    sourceStatus: "completed",
    mediaStatus: "available",
    viewCount: 184200,
    rightsConfirmed: true,
  },
  {
    id: "src-2",
    youtubeVideoId: "9bZkp7q19f0",
    youtubeUrl: "https://www.youtube.com/watch?v=9bZkp7q19f0",
    title: "Keynote Q&A: Bilingual Captioning & Retention Metrics",
    thumbnailUrl: null,
    duration: 1125,
    sourceStatus: "pending",
    mediaStatus: "not_downloaded",
    viewCount: 42800,
    rightsConfirmed: false,
  },
];

export const PREVIEW_PIPELINE_STAGES: PreviewPipelineStage[] = [
  { id: "st-1", key: "rights_check", label: "Confirm rights", status: "completed", attempt: 1, durationSec: 1.2, detail: "Owner attestation recorded" },
  { id: "st-2", key: "acquire_media", label: "Acquire source media", status: "completed", attempt: 1, durationSec: 38.4, detail: "1080p MP4 verified (sha256)" },
  { id: "st-3", key: "probe_media", label: "Probe streams & metadata", status: "completed", attempt: 1, durationSec: 2.1, detail: "1920×1080 · 30fps · 48kHz stereo" },
  { id: "st-4", key: "extract_audio", label: "Extract audio track", status: "completed", attempt: 1, durationSec: 6.8, detail: "Normalized WAV persisted" },
  { id: "st-5", key: "transcribe", label: "Transcribe (ASR)", status: "completed", attempt: 2, durationSec: 94.5, detail: "ar/en code-switching word timestamps" },
  { id: "st-6", key: "understand_content", label: "Understand content", status: "running", attempt: 1, durationSec: null, detail: "Mapping semantic chapters & hooks" },
  { id: "st-7", key: "detect_scenes", label: "Detect & rank scenes", status: "pending", attempt: 0, durationSec: null, detail: "Waiting for content map" },
  { id: "st-8", key: "build_edl", label: "Build edit documents", status: "pending", attempt: 0, durationSec: null, detail: "Versioned EDL per scene" },
  { id: "st-9", key: "review_edits", label: "Review captions & crop", status: "manual", attempt: 0, durationSec: null, detail: "Assisted mode pause gate" },
  { id: "st-10", key: "render_clips", label: "Render vertical clips", status: "pending", attempt: 0, durationSec: null, detail: "FFmpeg 1080×1920 H.264" },
  { id: "st-11", key: "qa_package", label: "QA & export package", status: "skipped", attempt: 0, durationSec: null, detail: "Runs after renders pass QA" },
];

export const PREVIEW_SCENES: PreviewScene[] = [
  { id: "scn-1", sourceId: "src-1", startTime: 150, endTime: 196, duration: 46, score: 0.94, rank: 1, status: "ready" },
  { id: "scn-2", sourceId: "src-1", startTime: 440, endTime: 482, duration: 42, score: 0.89, rank: 2, status: "ready" },
  { id: "scn-3", sourceId: "src-1", startTime: 812, endTime: 848, duration: 36, score: 0.82, rank: 3, status: "ready" },
  { id: "scn-4", sourceId: "src-1", startTime: 1320, endTime: 1365, duration: 45, score: 0.71, rank: 4, status: "ready" },
  { id: "scn-5", sourceId: "src-1", startTime: 2104, endTime: 2138, duration: 34, score: 0.56, rank: 5, status: "ready" },
];

export const PREVIEW_CLIPS: PreviewClip[] = [
  { id: "clp-1", title: "Hook — Why bilingual captions lift retention", platform: "YouTube Shorts", durationSec: 46, status: "completed", qaPassed: true, bytes: 18_420_000, language: "mixed" },
  { id: "clp-2", title: "التركيز على أول ثلاث ثواني في الفيديو", platform: "TikTok", durationSec: 42, status: "completed", qaPassed: true, bytes: 15_910_000, language: "ar" },
  { id: "clp-3", title: "Building deterministic FFmpeg pipelines", platform: "Instagram Reels", durationSec: 36, status: "queued", qaPassed: false, bytes: null, language: "en" },
  { id: "clp-4", title: "Audio loudness target check", platform: "TikTok", durationSec: 45, status: "failed", qaPassed: false, bytes: null, language: "en" },
];

export const PREVIEW_EXPORT_PACKAGES: PreviewExportPackage[] = [
  {
    id: "pkg-8f42ab91e0",
    status: "ready",
    includedCount: 2,
    clipCount: 2,
    bytes: 34_330_000,
    createdAt: "2026-12-25T08:40:00Z",
    errorMessage: null,
  },
  {
    id: "pkg-29cc1047d3",
    status: "queued",
    includedCount: 0,
    clipCount: 4,
    bytes: null,
    createdAt: "2026-12-25T09:12:00Z",
    errorMessage: null,
  },
];

export const PREVIEW_USAGE: PreviewUsage = {
  transcriptionRuns: 2,
  transcriptionMinutes: 47.3,
  rendersTotal: 4,
  rendersSucceeded: 2,
  rendersFailed: 1,
  storageBytes: 648_000_000,
  exportsCompleted: 1,
  exportsTotal: 2,
  estimatedCostUsd: 0.42,
  costVersion: "v2026-12",
};

export const PREVIEW_INITIAL_SEGMENT: VideoSegment = {
  id: "seg-1",
  sourceStartMs: 150_000,
  sourceEndMs: 196_000,
  durationMs: 46_000,
  timelineStartMs: 0,
};

export const PREVIEW_INITIAL_CROP: NormCropRect = {
  x: 0.3418,
  y: 0,
  width: 0.3164,
  height: 1,
};

export const PREVIEW_INITIAL_CUES: CaptionCue[] = [
  {
    id: "cue-1",
    startMs: 0,
    endMs: 4200,
    text: "أهم سر في الفيديوهات القصيرة هو أول ثلاث ثواني فقط.",
    language: "ar",
    direction: "rtl",
    styleId: "style-default",
  },
  {
    id: "cue-2",
    startMs: 4200,
    endMs: 8600,
    text: "لما تعمل hook واضح باستخدام AI captions الناس بتكمل للآخر.",
    language: "ar",
    direction: "rtl",
    styleId: "style-default",
  },
  {
    id: "cue-3",
    startMs: 8600,
    endMs: 13000,
    text: "Every edit stays deterministic inside a versioned EDL document.",
    language: "en",
    direction: "ltr",
    styleId: "style-default",
  },
  {
    id: "cue-4",
    startMs: 13000,
    endMs: 17800,
    text: "والنتيجة: retention أعلى من غير ما تضيع وقت في المونتاج.",
    language: "ar",
    direction: "rtl",
    styleId: "style-default",
  },
];

export const PREVIEW_INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: "msg-1",
    role: "user",
    content: "Add bold bilingual hook captions at the top and tighten audio loudness.",
    timestamp: Date.parse("2026-12-25T09:10:00Z"),
  },
  {
    id: "msg-2",
    role: "assistant",
    content: "Applied a top hook overlay and balanced source audio with soft fade-in/out.",
    timestamp: Date.parse("2026-12-25T09:10:08Z"),
    actions: [
      { action: "add_captions" },
      { action: "mix_audio" },
    ],
  },
  {
    id: "msg-3",
    role: "assistant",
    content: "",
    timestamp: Date.parse("2026-12-25T09:11:02Z"),
    clarification: {
      question: "Should we also add a subtle zoom-in effect for the opening 4 seconds?",
      suggestions: ["Add subtle zoom-in", "Keep framing locked", "Speed up to 1.1x"],
    },
  },
];

export const PREVIEW_INITIAL_ACTIONS: StudioAction[] = [
  {
    action: "add_captions",
    text: "أول 3 ثواني بتفرق — First 3s matter",
    font: "inter",
    size: 52,
    color: "#FFFFFF",
    position: "top",
    start: 0,
    end: 4,
    animation: "fade",
    style: "bold",
    opacity: 1,
    backgroundEnabled: true,
    strokeWidth: 2,
    shadowRadius: 2,
  },
  {
    action: "mix_audio",
    volume: 0.25,
    originalVolume: 1,
    fadeIn: 0.3,
    fadeOut: 0.4,
    startTime: 0,
    tone: "warm",
  },
  {
    action: "apply_effect",
    type: "zoom_in",
    intensity: 0.35,
    startTime: 0,
    endTime: 4,
  },
];

export const PREVIEW_PROFILE: PreviewProfile = {
  name: "Nadia Hassan",
  email: "nadia@spikeclip.studio",
  plan: "team",
  analysesUsed: 18,
  analysesLimit: 100,
  storageUsedBytes: 4_820_000_000,
  storageLimitBytes: 50_000_000_000,
  memberSince: "2026-08-14",
  providers: [
    { name: "Google OAuth", connected: true, detail: "nadia@spikeclip.studio" },
    { name: "Email & Password", connected: true, detail: "Last changed 2 months ago" },
  ],
};

export const PREVIEW_ORGS: PreviewOrg[] = [
  {
    id: "org-mena-media",
    name: "MENA Creator Studio",
    slug: "mena-creator-studio",
    role: "owner",
    memberCount: 6,
    projectCount: 14,
    plan: "team",
    createdAt: "2026-08-20",
  },
  {
    id: "org-cairo-labs",
    name: "Cairo Product Labs",
    slug: "cairo-product-labs",
    role: "editor",
    memberCount: 4,
    projectCount: 5,
    plan: "free",
    createdAt: "2026-10-04",
  },
];

export const PREVIEW_ORG_MEMBERS: PreviewOrgMember[] = [
  { id: "mem-1", name: "Nadia Hassan", email: "nadia@spikeclip.studio", role: "owner", joinedAt: "2026-08-20" },
  { id: "mem-2", name: "Omar El-Sayed", email: "omar@spikeclip.studio", role: "admin", joinedAt: "2026-08-29" },
  { id: "mem-3", name: "Salma Mansour", email: "salma@spikeclip.studio", role: "editor", joinedAt: "2026-09-12" },
  { id: "mem-4", name: "Daniel Carter", email: "daniel@spikeclip.studio", role: "viewer", joinedAt: "2026-11-01" },
];

export const PREVIEW_ORG_INVITES: PreviewInvite[] = [
  { id: "inv-1", email: "youssef@creatorhouse.co", role: "editor", sentAt: "2026-12-23", expiresAt: "2026-12-30" },
];

export const PREVIEW_AUDIT_EVENTS: PreviewAuditEvent[] = [
  { id: "aud-1", actor: "Nadia Hassan", action: "rights.confirmed", target: "source/src-1", timestamp: "2026-12-25 08:12" },
  { id: "aud-2", actor: "Omar El-Sayed", action: "export.package.created", target: "pkg-8f42ab91", timestamp: "2026-12-25 08:40" },
  { id: "aud-3", actor: "Salma Mansour", action: "edl.revision.saved", target: "clip/clp-1 (v3)", timestamp: "2026-12-25 09:04" },
  { id: "aud-4", actor: "Nadia Hassan", action: "member.invited", target: "youssef@creatorhouse.co", timestamp: "2026-12-23 14:22" },
];

export const PREVIEW_HEATMAP: HeatmapSpike[] = Array.from({ length: 64 }, (_, i) => {
  const start = i * 10;
  const end = start + 10;
  const base = 0.22 + Math.sin(i * 0.22) * 0.14;
  const peak1 = Math.exp(-Math.pow((i - 15) / 3.2, 2)) * 0.68;
  const peak2 = Math.exp(-Math.pow((i - 34) / 3.6, 2)) * 0.58;
  const peak3 = Math.exp(-Math.pow((i - 51) / 2.8, 2)) * 0.51;
  const value = Math.min(0.98, Math.max(0.08, Number((base + peak1 + peak2 + peak3).toFixed(3))));
  return { start_time: start, end_time: end, value };
});

export const PREVIEW_SUGGESTED_SCENES: ScoredBlock[] = [
  {
    start_time: 130,
    end_time: 180,
    duration: 50,
    peak_intensity: 0.94,
    avg_intensity: 0.72,
    score: 0.94,
    confidence: "high",
    capped: false,
  },
  {
    start_time: 310,
    end_time: 370,
    duration: 60,
    peak_intensity: 0.86,
    avg_intensity: 0.64,
    score: 0.86,
    confidence: "high",
    capped: false,
  },
  {
    start_time: 490,
    end_time: 530,
    duration: 40,
    peak_intensity: 0.79,
    avg_intensity: 0.58,
    score: 0.79,
    confidence: "high",
    capped: false,
  },
];
