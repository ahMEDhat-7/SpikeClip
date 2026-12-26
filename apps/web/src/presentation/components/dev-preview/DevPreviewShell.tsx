"use client";

import { useState, useRef, useCallback } from "react";
import Link from "next/link";
import {
  FolderKanban,
  Workflow,
  SlidersHorizontal,
  Sparkles,
  User,
  Building2,
  ShieldCheck,
  MailOpen,
  Plus,
  Search,
  ArrowUpRight,
  Download,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  CheckCircle2,
  Clock,
  AlertCircle,
  Loader2,
  MinusCircle,
  Hand,
  Coins,
  AudioLines,
  Clapperboard,
  HardDrive,
  Package,
  Activity,
  LayoutGrid,
  List,
  MessageSquare,
  ListChecks,
  MonitorPlay,
} from "lucide-react";
import type {
  CaptionCue,
  NormCropRect,
  StudioAction,
  VideoSegment,
} from "@spikeclip/shared";
import { PLATFORMS, type Platform } from "@/domain/entities/platform";
import { formatFileSize } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SceneResults } from "@/presentation/components/scenes/SceneResults";
import { SourceList } from "@/presentation/components/projects/SourceList";
import { PlatformSelector } from "@/presentation/components/studio/PlatformSelector";
import { CaptionCueTable } from "@/presentation/components/editor/CaptionCueTable";
import { CropControls } from "@/presentation/components/editor/CropControls";
import { SegmentControls } from "@/presentation/components/editor/SegmentControls";
import { ChatPanel, type ChatMessage } from "@/presentation/components/studio/ChatPanel";
import { ActionListPanel } from "@/presentation/components/studio/ActionListPanel";
import {
  ProjectSettingsFields,
  type ProjectSettingsValues,
} from "@/presentation/components/projects/ProjectSettingsFields";
import { SceneEditor } from "@/presentation/components/scenes/SceneEditor";
import { UrlSourceInput } from "@/presentation/components/projects/UrlSourceInput";
import {
  PREVIEW_PROJECTS,
  PREVIEW_SOURCES,
  PREVIEW_PIPELINE_STAGES,
  PREVIEW_SCENES,
  PREVIEW_CLIPS,
  PREVIEW_EXPORT_PACKAGES,
  PREVIEW_USAGE,
  PREVIEW_INITIAL_SEGMENT,
  PREVIEW_INITIAL_CROP,
  PREVIEW_INITIAL_CUES,
  PREVIEW_INITIAL_MESSAGES,
  PREVIEW_INITIAL_ACTIONS,
  PREVIEW_PROFILE,
  PREVIEW_ORGS,
  PREVIEW_ORG_MEMBERS,
  PREVIEW_ORG_INVITES,
  PREVIEW_AUDIT_EVENTS,
  PREVIEW_HEATMAP,
  PREVIEW_SUGGESTED_SCENES,
  type OrgRole,
  type PreviewStageStatus,
  type PreviewSource,
  type PreviewOrgMember,
} from "@/lib/dev-preview-fixtures";

type ScreenKey =
  | "projects"
  | "analyze"
  | "project-detail"
  | "clip-editor"
  | "studio"
  | "profile"
  | "organizations"
  | "org-detail"
  | "invite";

const SCREENS: Array<{ id: ScreenKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "analyze", label: "Analyze", icon: Activity },
  { id: "project-detail", label: "Project Detail", icon: Workflow },
  { id: "clip-editor", label: "Clip Editor", icon: SlidersHorizontal },
  { id: "studio", label: "Studio", icon: Sparkles },
  { id: "profile", label: "Profile", icon: User },
  { id: "organizations", label: "Organizations", icon: Building2 },
  { id: "org-detail", label: "Org Detail", icon: ShieldCheck },
  { id: "invite", label: "Invite", icon: MailOpen },
];

function StageIcon({ status }: { status: PreviewStageStatus }) {
  switch (status) {
    case "completed":
      return <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" aria-hidden="true" />;
    case "running":
      return <Loader2 className="h-3.5 w-3.5 text-primary animate-spin shrink-0" aria-hidden="true" />;
    case "failed":
      return <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0" aria-hidden="true" />;
    case "manual":
      return <Hand className="h-3.5 w-3.5 text-warning shrink-0" aria-hidden="true" />;
    case "skipped":
      return <MinusCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />;
    default:
      return <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />;
  }
}

function stageStatusClass(status: PreviewStageStatus): string {
  switch (status) {
    case "completed":
      return "text-success";
    case "running":
      return "text-primary";
    case "failed":
      return "text-destructive";
    case "manual":
      return "text-warning";
    default:
      return "text-muted-foreground";
  }
}

export function DevPreviewShell() {
  const [screen, setScreen] = useState<ScreenKey>("projects");
  const [populated, setPopulated] = useState(true);

  // Projects state
  const [projectQuery, setProjectQuery] = useState("");
  const [projectView, setProjectView] = useState<"grid" | "list">("list");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newProjectSettings, setNewProjectSettings] = useState<ProjectSettingsValues>(
    PREVIEW_PROJECTS[0].settings,
  );
  const [studioMobilePane, setStudioMobilePane] = useState<"chat" | "preview" | "actions">("preview");

  // Project Detail state
  const [sources, setSources] = useState<PreviewSource[]>(PREVIEW_SOURCES);
  const [selectedSceneIds, setSelectedSceneIds] = useState<Set<string>>(
    () => new Set([PREVIEW_SCENES[0].id]),
  );
  const [projectSettings, setProjectSettings] = useState<ProjectSettingsValues>(
    PREVIEW_PROJECTS[0].settings,
  );

  // Clip Editor state
  const [segment, setSegment] = useState<VideoSegment>(PREVIEW_INITIAL_SEGMENT);
  const [crop, setCrop] = useState<NormCropRect>(PREVIEW_INITIAL_CROP);
  const [cues, setCues] = useState<CaptionCue[]>(PREVIEW_INITIAL_CUES);
  const [activeCueId, setActiveCueId] = useState<string>(PREVIEW_INITIAL_CUES[0].id);

  // Studio state
  const [platform, setPlatform] = useState<Platform>(PLATFORMS[0]);
  const [messages, setMessages] = useState<ChatMessage[]>(PREVIEW_INITIAL_MESSAGES);
  const [actions, setActions] = useState<StudioAction[]>(PREVIEW_INITIAL_ACTIONS);
  const [isPlaying, setIsPlaying] = useState(false);
  const undoStack = useRef<StudioAction[][]>([PREVIEW_INITIAL_ACTIONS]);
  const undoIndex = useRef(0);

  // Org Detail state
  const [members, setMembers] = useState<PreviewOrgMember[]>(PREVIEW_ORG_MEMBERS);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<OrgRole, "owner">>("editor");
  const [inviteSentMessage, setInviteSentMessage] = useState<string | null>(null);
  const [inviteDecision, setInviteDecision] = useState<"pending" | "accepted" | "declined">("pending");

  // Profile state
  const [displayName, setDisplayName] = useState(PREVIEW_PROFILE.name);
  const [profileSaved, setProfileSaved] = useState(false);

  const pushUndo = useCallback((next: StudioAction[]) => {
    undoStack.current = undoStack.current.slice(0, undoIndex.current + 1);
    undoStack.current.push(next);
    undoIndex.current = undoStack.current.length - 1;
  }, []);

  const handleUndo = useCallback(() => {
    if (undoIndex.current <= 0) return;
    undoIndex.current -= 1;
    setActions(undoStack.current[undoIndex.current]);
  }, []);

  const handleRedo = useCallback(() => {
    if (undoIndex.current >= undoStack.current.length - 1) return;
    undoIndex.current += 1;
    setActions(undoStack.current[undoIndex.current]);
  }, []);

  const handleRemoveAction = useCallback(
    (index: number) => {
      const next = actions.filter((_, i) => i !== index);
      setActions(next);
      pushUndo(next);
    },
    [actions, pushUndo],
  );

  const handleClearAll = useCallback(() => {
    setActions([]);
    pushUndo([]);
  }, [pushUndo]);

  const handleSendStudioMessage = useCallback(
    (prompt: string) => {
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: prompt,
        timestamp: Date.now(),
      };
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now() + 1}`,
        role: "assistant",
        content: `Preview action queued for "${prompt}".`,
        timestamp: Date.now() + 1,
        actions: [{ action: "set_speed" }],
      };
      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      const nextActions: StudioAction[] = [
        ...actions,
        { action: "set_speed", rate: 1.1, preservePitch: true },
      ];
      setActions(nextActions);
      pushUndo(nextActions);
    },
    [actions, pushUndo],
  );

  const toggleScene = (sceneId: string) => {
    setSelectedSceneIds((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) next.delete(sceneId);
      else next.add(sceneId);
      return next;
    });
  };

  const handleConfirmRights = (sourceId: string) => {
    setSources((prev) =>
      prev.map((s) => (s.id === sourceId ? { ...s, rightsConfirmed: true } : s)),
    );
  };

  const handleCueTextChange = (cueId: string, text: string) => {
    setCues((prev) => prev.map((c) => (c.id === cueId ? { ...c, text } : c)));
  };

  const handleCueTimingChange = (cueId: string, startMs: number, endMs: number) => {
    setCues((prev) => prev.map((c) => (c.id === cueId ? { ...c, startMs, endMs } : c)));
  };

  const handleAddCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].endMs : 0;
    const next: CaptionCue = {
      id: `cue-${Date.now()}`,
      startMs: lastEnd,
      endMs: lastEnd + 3000,
      text: "New caption line — نص جديد",
      language: "ar",
      direction: "rtl",
      styleId: "style-default",
    };
    setCues((prev) => [...prev, next]);
    setActiveCueId(next.id);
  };

  const activeCue = cues.find((c) => c.id === activeCueId) ?? cues[0] ?? null;

  const filteredProjects = populated
    ? PREVIEW_PROJECTS.filter((p) => {
        const q = projectQuery.trim().toLowerCase();
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
      })
    : [];

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-background">
      {/* Precision command bar switcher */}
      <div className="sticky top-16 z-40 border-b border-hairline bg-background/95 backdrop-blur-md">
        <div className="container mx-auto px-4 sm:px-6 py-2.5 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 lg:pb-0 -mx-1 px-1">
            {SCREENS.map(({ id, label, icon: Icon }) => {
              const active = screen === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScreen(id)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 h-8 text-xs font-medium transition-colors duration-150 cursor-pointer ${
                    active
                      ? "bg-surface-hover text-foreground border border-hairline-strong"
                      : "text-muted-foreground hover:text-foreground hover:bg-surface border border-transparent"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0">
            <div
              className="inline-flex rounded-md border border-hairline bg-surface-2 p-0.5"
              role="group"
              aria-label="Fixture state"
            >
              <button
                type="button"
                onClick={() => setPopulated(true)}
                aria-pressed={populated}
                className={`px-2.5 h-7 rounded-[5px] text-xs font-medium transition-colors cursor-pointer ${
                  populated
                    ? "bg-card text-foreground border border-hairline"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                Populated
              </button>
              <button
                type="button"
                onClick={() => setPopulated(false)}
                aria-pressed={!populated}
                className={`px-2.5 h-7 rounded-[5px] text-xs font-medium transition-colors cursor-pointer ${
                  !populated
                    ? "bg-card text-foreground border border-hairline"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                Empty
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Screen canvas */}
      <div className="container mx-auto px-4 sm:px-6 py-8">
        {screen === "projects" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight">Projects</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  Long-form sources, ranked scenes, and deterministic clip exports.
                </p>
              </div>
              <Button size="sm" onClick={() => setShowCreateForm((v) => !v)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showCreateForm ? "Close form" : "New project"}
              </Button>
            </div>

            {showCreateForm && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Create project</CardTitle>
                  <CardDescription>
                    Configure defaults for scene ranking and vertical clip rendering.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="preview-proj-name" className="text-xs font-medium text-muted-foreground">
                      Project name
                    </label>
                    <Input id="preview-proj-name" placeholder="e.g. Founder Podcast Ep. 15" />
                  </div>
                  <ProjectSettingsFields
                    idPrefix="preview-create"
                    values={newProjectSettings}
                    onChange={setNewProjectSettings}
                  />
                  <div className="flex justify-end gap-2 pt-2 border-t border-hairline">
                    <Button variant="outline" size="sm" onClick={() => setShowCreateForm(false)}>
                      Cancel
                    </Button>
                    <Button size="sm" onClick={() => setShowCreateForm(false)}>
                      Create project
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-px overflow-hidden rounded-[8px] border border-hairline bg-hairline">
              <div className="bg-card px-4 py-3.5 space-y-1">
                <p className="text-xs text-muted-foreground">Total projects</p>
                <p className="font-mono text-xl font-semibold leading-none tabular-nums">
                  {populated ? PREVIEW_PROJECTS.length : 0}
                </p>
              </div>
              <div className="bg-card px-4 py-3.5 space-y-1">
                <p className="text-xs text-muted-foreground">Showing</p>
                <p className="font-mono text-xl font-semibold leading-none tabular-nums">
                  {filteredProjects.length}
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1 bg-card px-4 py-3.5 space-y-1">
                <p className="text-xs text-muted-foreground">Channel source</p>
                <p className="text-sm font-medium leading-tight truncate">
                  {populated ? "MENA Creator Studio" : "Paste URL or connect"}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <Input
                  value={projectQuery}
                  onChange={(e) => setProjectQuery(e.target.value)}
                  placeholder="Filter projects..."
                  className="ps-8"
                  aria-label="Filter projects"
                />
              </div>
              <div className="flex items-center gap-3 self-end sm:self-auto">
                <p className="text-xs text-muted-foreground font-mono tabular-nums">
                  {filteredProjects.length} project{filteredProjects.length === 1 ? "" : "s"}
                </p>
                <div className="inline-flex rounded-md border border-hairline bg-surface-2 p-0.5" role="group" aria-label="View mode">
                  <button
                    type="button"
                    aria-label="Grid view"
                    aria-pressed={projectView === "grid"}
                    onClick={() => setProjectView("grid")}
                    className={`flex h-7 w-7 items-center justify-center rounded-[5px] cursor-pointer ${
                      projectView === "grid"
                        ? "bg-card text-foreground border border-hairline"
                        : "text-muted-foreground hover:text-foreground border border-transparent"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="List view"
                    aria-pressed={projectView === "list"}
                    onClick={() => setProjectView("list")}
                    className={`flex h-7 w-7 items-center justify-center rounded-[5px] cursor-pointer ${
                      projectView === "list"
                        ? "bg-card text-foreground border border-hairline"
                        : "text-muted-foreground hover:text-foreground border border-transparent"
                    }`}
                  >
                    <List className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-hairline py-16 text-center px-4">
                <FolderKanban className="h-7 w-7 text-muted-foreground/70" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium">No projects yet</p>
                <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                  Create a project to attach YouTube sources, confirm usage rights, and generate ranked vertical clips.
                </p>
                <Button size="sm" className="mt-4" onClick={() => setShowCreateForm(true)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create first project
                </Button>
              </div>
            ) : projectView === "grid" ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProjects.map((project) => (
                  <Card
                    key={project.id}
                    className="flex flex-col justify-between transition-colors hover:border-hairline-strong hover:bg-surface-hover/40"
                  >
                    <CardContent className="p-5 flex-1 flex flex-col justify-between gap-5">
                      <div className="space-y-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setScreen("project-detail")}
                          className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold tracking-tight hover:text-primary transition-colors cursor-pointer"
                        >
                          <span className="truncate">{project.name}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </button>
                        <p className="line-clamp-2 text-xs text-muted-foreground leading-relaxed">
                          {project.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-hairline text-xs font-mono tabular-nums text-muted-foreground">
                        <span>{project.sceneCount} scenes · {project.clipCount} clips</span>
                        <span className="capitalize font-sans font-medium text-foreground/80">{project.status}</span>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : (
              <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-card overflow-hidden">
                {filteredProjects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => setScreen("project-detail")}
                    className="w-full text-start px-4 sm:px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between hover:bg-surface-hover transition-colors duration-150 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground truncate">
                          {project.name}
                        </span>
                        <span
                          className={`text-xs font-medium capitalize ${
                            project.status === "completed"
                              ? "text-success"
                              : project.status === "active"
                                ? "text-primary"
                                : "text-muted-foreground"
                          }`}
                        >
                          {project.status}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-1">
                        {project.description}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground font-mono tabular-nums shrink-0">
                      <span>{project.sourceCount} src</span>
                      <span>{project.sceneCount} scenes</span>
                      <span>{project.clipCount} clips</span>
                      <span className="text-foreground/70">{project.language}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {screen === "analyze" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight">Analyze</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  Inspect YouTube replay intensity, refine suggested scenes, and send peaks straight to Studio.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setScreen("project-detail")}>
                  Project Detail
                </Button>
                <Button size="sm" onClick={() => setScreen("studio")}>
                  Open Studio
                </Button>
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Source URL</CardTitle>
                <CardDescription className="text-xs">
                  Add a YouTube link to extract replay heatmap spikes and transcript timings.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <UrlSourceInput onAddUrl={async () => undefined} />
              </CardContent>
            </Card>

            <SceneEditor
              key={populated ? "analyze-populated" : "analyze-empty"}
              heatmap={populated ? PREVIEW_HEATMAP : []}
              suggestedScenes={populated ? PREVIEW_SUGGESTED_SCENES : []}
              scenesLimit={5}
              showExport={populated}
              onExport={() => setScreen("studio")}
            />
          </div>
        )}

        {screen === "project-detail" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <button
                  type="button"
                  onClick={() => setScreen("projects")}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  Projects /
                </button>
                <h1 className="font-display text-2xl font-semibold tracking-tight mt-1">
                  {PREVIEW_PROJECTS[0].name}
                </h1>
                <p className="text-sm text-muted-foreground mt-1">
                  {PREVIEW_PROJECTS[0].description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button variant="outline" size="sm" onClick={() => setScreen("clip-editor")}>
                  Open Editor
                </Button>
                <Button size="sm" onClick={() => setScreen("studio")}>
                  Open Studio
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 space-y-6 min-w-0">
                {/* Sources */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-base tabular-nums">
                      Sources ({populated ? sources.length : 0})
                    </CardTitle>
                    <Button variant="outline" size="sm">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add source
                    </Button>
                  </CardHeader>
                  <CardContent>
                    <SourceList
                      sources={populated ? sources : []}
                      onConfirmRights={handleConfirmRights}
                      onGenerateScenes={() => undefined}
                      onRemove={(id) => setSources((prev) => prev.filter((s) => s.id !== id))}
                    />
                  </CardContent>
                </Card>

                {/* Scenes */}
                <SceneResults
                  scenes={populated ? PREVIEW_SCENES : []}
                  selectedSceneIds={populated ? selectedSceneIds : new Set()}
                  onToggleScene={toggleScene}
                  onOpenEditor={() => setScreen("clip-editor")}
                  onRefresh={() => undefined}
                  onExport={async () => undefined}
                />

                {/* Clips */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base tabular-nums">
                      Clips ({populated ? PREVIEW_CLIPS.length : 0})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        No rendered clips yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-hairline border-t border-b border-hairline">
                        {PREVIEW_CLIPS.map((clip) => (
                          <div
                            key={clip.id}
                            className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1">
                              <p
                                className="text-sm font-medium truncate"
                                dir={clip.language === "ar" ? "rtl" : "ltr"}
                              >
                                {clip.title}
                              </p>
                              <p className="text-xs text-muted-foreground font-mono tabular-nums mt-0.5">
                                {clip.platform} · {clip.durationSec}s
                                {clip.bytes !== null ? ` · ${formatFileSize(clip.bytes)}` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <span
                                className={`text-xs font-medium capitalize ${
                                  clip.status === "completed"
                                    ? "text-success"
                                    : clip.status === "failed"
                                      ? "text-destructive"
                                      : "text-primary"
                                }`}
                              >
                                {clip.status}
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setScreen("clip-editor")}
                              >
                                Edit
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Usage */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Usage</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-px overflow-hidden rounded-[8px] border border-hairline bg-hairline">
                      <div className="bg-surface/40 p-3.5 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <AudioLines className="h-3.5 w-3.5" aria-hidden="true" />
                          Transcription
                        </div>
                        <p className="text-lg font-semibold font-mono leading-none tabular-nums">
                          {populated ? `${PREVIEW_USAGE.transcriptionRuns} runs` : "0 runs"}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {populated ? `${PREVIEW_USAGE.transcriptionMinutes} min` : "0 min"}
                        </p>
                      </div>
                      <div className="bg-surface/40 p-3.5 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                          Renders
                        </div>
                        <p className="text-lg font-semibold font-mono leading-none tabular-nums">
                          {populated ? PREVIEW_USAGE.rendersTotal : 0}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {populated
                            ? `${PREVIEW_USAGE.rendersSucceeded} ok · ${PREVIEW_USAGE.rendersFailed} failed`
                            : "0 ok · 0 failed"}
                        </p>
                      </div>
                      <div className="bg-surface/40 p-3.5 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                          Storage
                        </div>
                        <p className="text-lg font-semibold font-mono leading-none tabular-nums">
                          {populated ? formatFileSize(PREVIEW_USAGE.storageBytes) : "0 B"}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {populated ? "3 asset kinds" : "0 asset kinds"}
                        </p>
                      </div>
                      <div className="bg-surface/40 p-3.5 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Package className="h-3.5 w-3.5" aria-hidden="true" />
                          Exports
                        </div>
                        <p className="text-lg font-semibold font-mono leading-none tabular-nums">
                          {populated
                            ? `${PREVIEW_USAGE.exportsCompleted}/${PREVIEW_USAGE.exportsTotal}`
                            : "0/0"}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {populated ? "32.7 MB" : "0 B"}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        Estimated cost:{" "}
                        <span className="font-mono font-medium text-foreground">
                          ${populated ? PREVIEW_USAGE.estimatedCostUsd.toFixed(2) : "0.00"}
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">estimate table {PREVIEW_USAGE.costVersion}</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Right column: Pipeline + Exports + Settings */}
              <div className="space-y-6 min-w-0">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <div>
                      <CardTitle className="text-base">Pipeline</CardTitle>
                      <CardDescription className="text-xs font-mono tabular-nums mt-0.5">
                        {populated ? "5/11 stages · Understand content" : "No runs yet"}
                      </CardDescription>
                    </div>
                    <Button size="sm" variant="outline">
                      Run
                    </Button>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        Start a run to track all 11 pipeline stages.
                      </p>
                    ) : (
                      <ol className="divide-y divide-hairline border-t border-b border-hairline">
                        {PREVIEW_PIPELINE_STAGES.map((stage) => (
                          <li key={stage.id} className="flex items-start gap-2.5 py-2.5">
                            <div className="mt-0.5">
                              <StageIcon status={stage.status} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <p className="text-xs font-medium text-foreground truncate">
                                  {stage.label}
                                </p>
                                <span className={`text-[11px] font-medium capitalize shrink-0 ${stageStatusClass(stage.status)}`}>
                                  {stage.status}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {stage.detail}
                                {stage.attempt > 1 ? ` · attempt ${stage.attempt}` : ""}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-base">Export packages</CardTitle>
                    <Button size="sm" variant="outline" disabled={!populated}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Create
                    </Button>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-4 text-center text-sm text-muted-foreground">
                        No packages yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-hairline border-t border-b border-hairline">
                        {PREVIEW_EXPORT_PACKAGES.map((pkg) => (
                          <li key={pkg.id} className="flex items-center justify-between gap-3 py-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium font-mono truncate">
                                Package {pkg.id.slice(0, 8)}
                              </p>
                              <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                                {pkg.includedCount}/{pkg.clipCount} clips
                                {pkg.bytes !== null ? ` · ${formatFileSize(pkg.bytes)}` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-xs font-medium capitalize ${
                                  pkg.status === "ready" ? "text-success" : "text-primary"
                                }`}
                              >
                                {pkg.status}
                              </span>
                              {pkg.status === "ready" && (
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Download package">
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Project settings</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ProjectSettingsFields
                      idPrefix="preview-detail"
                      values={projectSettings}
                      onChange={setProjectSettings}
                    />
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        )}

        {screen === "clip-editor" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight">Clip Editor</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  Deterministic segment range, 9:16 crop geometry, and bilingual RTL/LTR captions.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm">
                  Reset draft
                </Button>
                <Button size="sm">Save revision v4</Button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 9:16 preview */}
              <Card className="lg:col-span-4">
                <CardHeader>
                  <CardTitle className="text-base">Preview frame</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="mx-auto max-w-[260px] aspect-[9/16] rounded-[10px] border border-hairline bg-[#0a0a0c] relative overflow-hidden flex flex-col justify-between p-4">
                    <div className="text-[11px] font-mono tabular-nums text-white/60">
                      1080×1920 · 9:16
                    </div>
                    {populated && activeCue ? (
                      <div
                        dir={activeCue.direction}
                        lang={activeCue.language === "und" ? undefined : activeCue.language}
                        className="rounded-md bg-black/75 border border-white/15 px-3 py-2 text-center text-sm font-medium leading-relaxed text-white"
                      >
                        {activeCue.text}
                      </div>
                    ) : (
                      <div className="text-center text-xs text-white/50">No active cue</div>
                    )}
                    <div className="text-[11px] font-mono tabular-nums text-white/50 text-center">
                      {(segment.sourceStartMs / 1000).toFixed(1)}s – {(segment.sourceEndMs / 1000).toFixed(1)}s
                    </div>
                  </div>

                  {populated && cues.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {cues.map((cue, idx) => (
                        <button
                          key={cue.id}
                          type="button"
                          onClick={() => setActiveCueId(cue.id)}
                          className={`rounded-md border px-2 h-7 text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                            cue.id === activeCue?.id
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-hairline bg-surface text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          #{idx + 1} {cue.direction.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Right controls */}
              <div className="lg:col-span-8 space-y-6 min-w-0">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Clip range</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <SegmentControls
                      segment={segment}
                      sourceDurationMs={2_840_000}
                      onChange={(sourceStartMs, sourceEndMs) =>
                        setSegment((prev) => ({
                          ...prev,
                          sourceStartMs,
                          sourceEndMs,
                          durationMs: sourceEndMs - sourceStartMs,
                        }))
                      }
                    />
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Crop geometry</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CropControls
                      crop={crop}
                      sourceWidth={1920}
                      sourceHeight={1080}
                      onChange={setCrop}
                    />
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Captions (Arabic RTL + English)</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CaptionCueTable
                      cues={populated ? cues : []}
                      activeCueId={activeCue?.id}
                      onTextChange={handleCueTextChange}
                      onTimingChange={handleCueTimingChange}
                      onDelete={(id) => setCues((prev) => prev.filter((c) => c.id !== id))}
                      onAdd={handleAddCue}
                    />
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        )}

        {screen === "studio" && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight">Studio</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Platform framing, natural-language editing commands, and undoable action stack.
              </p>
            </div>

            <PlatformSelector selected={platform} onSelect={setPlatform} />

            <div className="rounded-[10px] border border-hairline overflow-hidden bg-background flex flex-col lg:h-[600px]">
              <div
                className="flex lg:hidden border-b border-hairline bg-surface-2/60 px-2 py-1.5 gap-1 shrink-0"
                role="tablist"
                aria-label="Studio workspace panes"
              >
                {(
                  [
                    { id: "chat", label: "Chat", icon: MessageSquare, count: populated ? messages.length : 0 },
                    { id: "preview", label: "Preview", icon: MonitorPlay, count: null },
                    { id: "actions", label: "Actions", icon: ListChecks, count: populated ? actions.length : 0 },
                  ] as const
                ).map(({ id, label, icon: Icon, count }) => {
                  const active = studioMobilePane === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStudioMobilePane(id)}
                      className={`flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium cursor-pointer ${
                        active
                          ? "bg-card text-foreground border border-hairline"
                          : "text-muted-foreground hover:text-foreground border border-transparent"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{label}</span>
                      {count !== null && count > 0 && (
                        <span className="font-mono text-caption tabular-nums text-muted-foreground">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
                <div
                  className={`${
                    studioMobilePane === "chat" ? "flex flex-col flex-1 min-h-[420px]" : "hidden"
                  } lg:flex lg:flex-col lg:w-80 lg:min-h-0 lg:flex-none shrink-0 lg:border-e border-hairline`}
                >
                  <ChatPanel
                    messages={populated ? messages : []}
                    onSendMessage={handleSendStudioMessage}
                    onSuggestionClick={handleSendStudioMessage}
                  />
                </div>

                <div
                  className={`${
                    studioMobilePane === "preview" ? "flex flex-col flex-1" : "hidden"
                  } lg:flex lg:flex-col lg:flex-1 min-w-0 min-h-0`}
                >
                  <div className="flex-1 flex items-center justify-center bg-surface-2/60 p-6">
                    <div className="w-full max-w-[260px] aspect-[9/16] rounded-[10px] border border-hairline bg-[#0a0a0c] flex flex-col justify-between p-4">
                      <div className="flex items-center justify-between text-[11px] font-mono text-white/60">
                        <span>{platform.name}</span>
                        <span>{platform.aspectRatio}</span>
                      </div>
                      <div className="text-center space-y-2">
                        <p dir="rtl" lang="ar" className="text-sm font-medium text-white">
                          أول 3 ثواني بتفرق
                        </p>
                        <p className="text-xs text-white/70">First 3 seconds decide retention</p>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-white/50 text-center">
                        max {platform.maxDuration}s
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-hairline bg-background">
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Skip back 5 seconds">
                        <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={isPlaying ? "Pause" : "Play"}
                        onClick={() => setIsPlaying((v) => !v)}
                      >
                        {isPlaying ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Skip forward 5 seconds">
                        <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <span className="ms-2 font-mono tabular-nums text-xs text-muted-foreground">
                        2:30.0 — 3:16.0
                      </span>
                    </div>
                    <span className="hidden xl:inline text-[11px] text-muted-foreground">
                      <kbd className="rounded border border-hairline bg-surface px-1.5 py-0.5 font-mono text-caption">
                        Space
                      </kbd>{" "}
                      play ·{" "}
                      <kbd className="rounded border border-hairline bg-surface px-1.5 py-0.5 font-mono text-caption">
                        ⌘Z
                      </kbd>{" "}
                      undo
                    </span>
                  </div>
                </div>

                <div
                  className={`${
                    studioMobilePane === "actions" ? "flex flex-col flex-1 min-h-[380px]" : "hidden"
                  } lg:flex lg:flex-col lg:w-72 lg:min-h-0 lg:flex-none shrink-0 lg:border-s border-hairline`}
                >
                  <ActionListPanel
                    actions={populated ? actions : []}
                    onRemoveAction={handleRemoveAction}
                    onClearAll={handleClearAll}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    canUndo={undoIndex.current > 0}
                    canRedo={undoIndex.current < undoStack.current.length - 1}
                    onExport={() => undefined}
                    sceneLabel="Scene: 150.0s — 196.0s"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {screen === "profile" && (
          <div className="max-w-3xl space-y-6">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight">Profile</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Account identity, subscription allocation, and connected sign-in methods.
              </p>
            </div>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-foreground text-background font-semibold text-sm shrink-0">
                    NH
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-base truncate">{displayName}</CardTitle>
                    <CardDescription className="truncate">{PREVIEW_PROFILE.email}</CardDescription>
                  </div>
                  <span className="sm:ms-auto font-mono text-xs font-medium capitalize text-primary">
                    {PREVIEW_PROFILE.plan} plan
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="profile-name" className="text-xs font-medium text-muted-foreground">
                      Display name
                    </label>
                    <Input
                      id="profile-name"
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        setProfileSaved(false);
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-email" className="text-xs font-medium text-muted-foreground">
                      Email address
                    </label>
                    <Input id="profile-email" value={PREVIEW_PROFILE.email} disabled />
                  </div>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-hairline">
                  <p className="text-xs text-muted-foreground font-mono tabular-nums">
                    Member since {PREVIEW_PROFILE.memberSince}
                  </p>
                  <div className="flex items-center gap-3">
                    {profileSaved && <span className="text-xs text-success">Saved</span>}
                    <Button size="sm" onClick={() => setProfileSaved(true)}>
                      Save changes
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Allocation</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-hairline bg-hairline">
                  <div className="bg-surface/40 p-4 space-y-2">
                    <p className="text-xs text-muted-foreground">Monthly analyses</p>
                    <p className="font-mono text-xl font-semibold tabular-nums">
                      {populated ? `${PREVIEW_PROFILE.analysesUsed} / ${PREVIEW_PROFILE.analysesLimit}` : "0 / 100"}
                    </p>
                    <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full"
                        style={{
                          width: populated
                            ? `${Math.round((PREVIEW_PROFILE.analysesUsed / PREVIEW_PROFILE.analysesLimit) * 100)}%`
                            : "0%",
                        }}
                      />
                    </div>
                  </div>
                  <div className="bg-surface/40 p-4 space-y-2">
                    <p className="text-xs text-muted-foreground">Private storage</p>
                    <p className="font-mono text-xl font-semibold tabular-nums">
                      {populated
                        ? `${formatFileSize(PREVIEW_PROFILE.storageUsedBytes)} / ${formatFileSize(PREVIEW_PROFILE.storageLimitBytes)}`
                        : `0 B / ${formatFileSize(PREVIEW_PROFILE.storageLimitBytes)}`}
                    </p>
                    <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                      <div
                        className="h-full bg-foreground rounded-full"
                        style={{
                          width: populated
                            ? `${Math.round((PREVIEW_PROFILE.storageUsedBytes / PREVIEW_PROFILE.storageLimitBytes) * 100)}%`
                            : "0%",
                        }}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Connected sign-in methods</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-hairline border-t border-b border-hairline">
                  {PREVIEW_PROFILE.providers.map((provider) => (
                    <li key={provider.name} className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-sm font-medium">{provider.name}</p>
                        <p className="text-xs text-muted-foreground">{provider.detail}</p>
                      </div>
                      <span className="text-xs font-medium text-success">Connected</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        )}

        {screen === "organizations" && (
          <div className="max-w-4xl space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight">Organizations</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  Shared workspaces with role-based permissions and audit trails.
                </p>
              </div>
              <Button size="sm" onClick={() => setScreen("org-detail")}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New workspace
              </Button>
            </div>

            {!populated ? (
              <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-hairline py-16 text-center px-4">
                <Building2 className="h-7 w-7 text-muted-foreground/70" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium">No organizations yet</p>
                <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                  Create an organization to collaborate on projects, share exports, and review audit events.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-card overflow-hidden">
                {PREVIEW_ORGS.map((org) => (
                  <button
                    key={org.id}
                    type="button"
                    onClick={() => setScreen("org-detail")}
                    className="w-full text-start px-4 sm:px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between hover:bg-surface-hover transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium truncate">{org.name}</p>
                        <span className="text-xs font-mono text-primary capitalize">{org.role}</span>
                      </div>
                      <p className="text-xs font-mono text-muted-foreground mt-0.5">/{org.slug}</p>
                    </div>
                    <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-muted-foreground shrink-0">
                      <span>{org.memberCount} members</span>
                      <span>{org.projectCount} projects</span>
                      <span className="capitalize">{org.plan}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {screen === "org-detail" && (
          <div className="max-w-5xl space-y-6">
            <div>
              <button
                type="button"
                onClick={() => setScreen("organizations")}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                Organizations /
              </button>
              <h1 className="font-display text-2xl font-semibold tracking-tight mt-1">
                {PREVIEW_ORGS[0].name}
              </h1>
              <p className="text-xs font-mono text-muted-foreground mt-1">
                /{PREVIEW_ORGS[0].slug} · Created {PREVIEW_ORGS[0].createdAt}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base tabular-nums">
                      Members ({populated ? members.length : 0})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">No members yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <ul className="divide-y divide-hairline border-t border-b border-hairline min-w-[440px]">
                          {members.map((member) => (
                            <li key={member.id} className="flex items-center justify-between gap-3 py-3">
                              <div className="min-w-0">
                                <p className="text-sm font-medium truncate">{member.name}</p>
                                <p className="text-xs text-muted-foreground truncate">{member.email}</p>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <span className="text-[11px] font-mono tabular-nums text-muted-foreground hidden sm:inline">
                                  {member.joinedAt}
                                </span>
                                <select
                                  value={member.role}
                                  disabled={member.role === "owner"}
                                  aria-label={`Role for ${member.name}`}
                                  onChange={(e) => {
                                    const nextRole = e.target.value as OrgRole;
                                    setMembers((prev) =>
                                      prev.map((m) => (m.id === member.id ? { ...m, role: nextRole } : m)),
                                    );
                                  }}
                                  className="h-8 rounded-md border border-input bg-card px-2 text-xs font-medium capitalize focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:opacity-60"
                                >
                                  <option value="owner">owner</option>
                                  <option value="admin">admin</option>
                                  <option value="editor">editor</option>
                                  <option value="viewer">viewer</option>
                                </select>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Audit trail</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">No audit events recorded.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[460px] text-xs">
                          <thead className="text-start text-muted-foreground border-b border-hairline">
                            <tr>
                              <th className="py-2 pe-3 font-medium">Event</th>
                              <th className="py-2 pe-3 font-medium">Actor</th>
                              <th className="py-2 pe-3 font-medium">Target</th>
                              <th className="py-2 text-end font-medium">Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline">
                            {PREVIEW_AUDIT_EVENTS.map((ev) => (
                              <tr key={ev.id}>
                                <td className="py-2.5 pe-3 font-mono text-foreground">{ev.action}</td>
                                <td className="py-2.5 pe-3 text-muted-foreground">{ev.actor}</td>
                                <td className="py-2.5 pe-3 font-mono text-muted-foreground">{ev.target}</td>
                                <td className="py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                                  {ev.timestamp}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div className="space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Invite member</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!inviteEmail.trim()) return;
                        setInviteSentMessage(`Invitation queued for ${inviteEmail.trim()} (${inviteRole}).`);
                        setInviteEmail("");
                      }}
                    >
                      <div className="space-y-1.5">
                        <label htmlFor="invite-email" className="text-xs font-medium text-muted-foreground">
                          Email
                        </label>
                        <Input
                          id="invite-email"
                          type="email"
                          placeholder="teammate@studio.com"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="invite-role" className="text-xs font-medium text-muted-foreground">
                          Role
                        </label>
                        <select
                          id="invite-role"
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value as Exclude<OrgRole, "owner">)}
                          className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
                        >
                          <option value="admin">Admin</option>
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      </div>
                      <Button type="submit" size="sm" className="w-full">
                        Send invite
                      </Button>
                      {inviteSentMessage && (
                        <p className="text-xs text-success">{inviteSentMessage}</p>
                      )}
                    </form>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base tabular-nums">
                      Pending invites ({populated ? PREVIEW_ORG_INVITES.length : 0})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {!populated ? (
                      <p className="py-4 text-center text-sm text-muted-foreground">No pending invitations.</p>
                    ) : (
                      <ul className="divide-y divide-hairline border-t border-b border-hairline">
                        {PREVIEW_ORG_INVITES.map((inv) => (
                          <li key={inv.id} className="py-2.5 space-y-0.5">
                            <p className="text-sm font-medium truncate">{inv.email}</p>
                            <p className="text-xs text-muted-foreground font-mono tabular-nums capitalize">
                              {inv.role} · expires {inv.expiresAt}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        )}

        {screen === "invite" && (
          <div className="max-w-md mx-auto py-12">
            <Card>
              <CardHeader className="text-center space-y-2">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-hairline bg-surface">
                  <MailOpen className="h-4 w-4 text-primary" aria-hidden="true" />
                </div>
                <CardTitle className="text-lg">Join {PREVIEW_ORGS[0].name}</CardTitle>
                <CardDescription>
                  Nadia Hassan invited you as an <span className="font-medium text-foreground">editor</span> to collaborate on projects, bilingual captions, and exports.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-md border border-hairline bg-surface-2 px-3.5 py-2.5 text-xs font-mono tabular-nums text-muted-foreground flex items-center justify-between">
                  <span>/{PREVIEW_ORGS[0].slug}</span>
                  <span>Expires 2026-12-30</span>
                </div>

                {inviteDecision === "pending" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={() => setInviteDecision("declined")}>
                      Decline
                    </Button>
                    <Button onClick={() => setInviteDecision("accepted")}>
                      Accept invite
                    </Button>
                  </div>
                ) : (
                  <div className="text-center space-y-3 pt-1">
                    <p
                      className={`text-sm font-medium ${
                        inviteDecision === "accepted" ? "text-success" : "text-muted-foreground"
                      }`}
                    >
                      {inviteDecision === "accepted"
                        ? "Invitation accepted — workspace ready."
                        : "Invitation declined."}
                    </p>
                    <Button asChild variant="outline" size="sm">
                      <Link href="/">Return home</Link>
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
