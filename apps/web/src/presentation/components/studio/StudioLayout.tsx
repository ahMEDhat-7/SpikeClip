"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Loader2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  MessageSquare,
  ListChecks,
  MonitorPlay,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ChatPanel, type ChatMessage } from "./ChatPanel";
import { ActionListPanel } from "./ActionListPanel";
import type { StudioAction } from "@spikeclip/shared";

interface StudioLayoutProps {
  projectId: string;
  sceneId: string;
  jobId: string;
  sourceUrl: string;
  platform: string;
  sceneStart: number;
  sceneEnd: number;
  projectName: string;
}

interface TranslateResponse {
  actions: StudioAction[];
  ffmpegCommand: string;
  summary?: string;
  clarification?: { question: string; suggestions: string[] };
}

interface PreviewResponse {
  previewUrl: string;
  cached: boolean;
}

type MobilePane = "chat" | "preview" | "actions";

export function StudioLayout({
  projectId,
  sceneId,
  jobId,
  sourceUrl,
  platform,
  sceneStart,
  sceneEnd,
  projectName,
}: StudioLayoutProps) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("preview");
  const [actions, setActions] = useState<StudioAction[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [history, setHistory] = useState<Array<{ role: string; content: string }>>([]);

  const undoStack = useRef<StudioAction[][]>([[]]);
  const redoStack = useRef<StudioAction[][]>([]);
  const undoIndex = useRef(0);

  const pushUndo = useCallback((newActions: StudioAction[]) => {
    undoStack.current = undoStack.current.slice(0, undoIndex.current + 1);
    undoStack.current.push(newActions);
    undoIndex.current = undoStack.current.length - 1;
    redoStack.current = [];
  }, []);

  const handleUndo = useCallback(() => {
    if (undoIndex.current <= 0) return;
    undoIndex.current--;
    setActions(undoStack.current[undoIndex.current]);
  }, []);

  const handleRedo = useCallback(() => {
    if (undoIndex.current >= undoStack.current.length - 1) return;
    undoIndex.current++;
    setActions(undoStack.current[undoIndex.current]);
  }, []);

  const handleRemoveAction = useCallback(
    (index: number) => {
      const newActions = actions.filter((_, i) => i !== index);
      setActions(newActions);
      pushUndo(newActions);
    },
    [actions, pushUndo]
  );

  const handleClearAll = useCallback(() => {
    setActions([]);
    pushUndo([]);
  }, [pushUndo]);

  const handleSendMessage = useCallback(
    async (prompt: string) => {
      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: "user",
        content: prompt,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setIsLoading(true);

      try {
        const res = await fetch("/api/studio/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            prompt,
            sceneStart,
            sceneEnd,
            platform,
            currentActions: actions,
            history,
          }),
        });

        if (!res.ok) {
          throw new Error("Translation failed");
        }

        const data: TranslateResponse = await res.json();

        if (data.clarification) {
          const clarifyMsg: ChatMessage = {
            id: `assistant-${Date.now()}`,
            role: "assistant",
            content: "",
            timestamp: Date.now(),
            clarification: data.clarification,
          };
          setMessages((prev) => [...prev, clarifyMsg]);
        } else if (data.actions && data.actions.length > 0) {
          const newActions = [...actions, ...data.actions];
          setActions(newActions);
          pushUndo(newActions);

          const assistantMsg: ChatMessage = {
            id: `assistant-${Date.now()}`,
            role: "assistant",
            content: data.summary ?? `Applied ${data.actions.length} action(s)`,
            timestamp: Date.now(),
            actions: data.actions,
          };
          setMessages((prev) => [...prev, assistantMsg]);

          setHistory((prev) => [
            ...prev,
            { role: "user", content: prompt },
            { role: "assistant", content: data.summary ?? "Actions applied" },
          ]);
        }
      } catch {
        const errorMsg: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: "Sorry, something went wrong. Please try again.",
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, errorMsg]);
      } finally {
        setIsLoading(false);
      }
    },
    [actions, sceneStart, sceneEnd, platform, history, pushUndo]
  );

  const handleSuggestionClick = useCallback(
    (suggestion: string) => {
      void handleSendMessage(suggestion);
    },
    [handleSendMessage]
  );

  const handleGeneratePreview = useCallback(async () => {
    if (actions.length === 0) return;
    setIsGeneratingPreview(true);
    try {
      const res = await fetch(`/api/studio/preview/${jobId}/0`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ actions, platform }),
      });

      if (!res.ok) throw new Error("Preview generation failed");

      const data: PreviewResponse = await res.json();
      setPreviewUrl(data.previewUrl);
    } catch {
      // Preview generation failed silently
    } finally {
      setIsGeneratingPreview(false);
    }
  }, [actions, jobId, platform]);

  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      const res = await fetch(`/api/studio/preview/${jobId}/0`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ actions, platform }),
      });

      if (!res.ok) throw new Error("Export failed");

      const data: PreviewResponse = await res.json();
      const link = document.createElement("a");
      link.href = data.previewUrl;
      link.download = `clip-${sceneId}.mp4`;
      link.click();
    } catch {
      // Export failed
    } finally {
      setIsExporting(false);
    }
  }, [actions, jobId, platform, sceneId]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }, []);

  const skipBack = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(sceneStart, videoRef.current.currentTime - 5);
    }
  }, [sceneStart]);

  const skipForward = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.min(sceneEnd, videoRef.current.currentTime + 5);
    }
  }, [sceneEnd]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => setIsPlaying(false);

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded);

    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isEditing) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (event.code === "Space" && target?.tagName !== "BUTTON" && target?.tagName !== "A") {
        event.preventDefault();
        togglePlay();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleUndo, togglePlay]);

  const platformLabel = platform.replace("-", " ").replace(/\b\w/g, (l) => l.toUpperCase());

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-background overflow-hidden">
      {/* Studio top bar */}
      <header className="flex flex-wrap items-center gap-2.5 border-b border-hairline bg-background px-4 sm:px-5 py-2.5 shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push(`/projects/${projectId}`)}
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Project</span>
        </Button>
        <span className="text-border hidden sm:inline" aria-hidden="true">/</span>
        <span className="truncate text-sm font-medium text-foreground max-w-[180px] sm:max-w-xs">
          {projectName}
        </span>

        <div className="ms-auto flex items-center gap-3 shrink-0">
          <span className="hidden md:inline font-mono text-xs text-muted-foreground tabular-nums">
            {platformLabel} · {(sceneEnd - sceneStart).toFixed(1)}s
          </span>
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/projects/${projectId}/editor?sceneId=${encodeURIComponent(sceneId)}&platform=${encodeURIComponent(platform)}`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Clip Editor</span>
              <span className="sm:hidden">Editor</span>
            </Link>
          </Button>
        </div>
      </header>

      {/* Mobile / Tablet pane switcher */}
      <div
        className="flex lg:hidden border-b border-hairline bg-surface-2/60 px-2 py-1.5 gap-1 shrink-0"
        role="tablist"
        aria-label="Studio workspace panes"
      >
        {(
          [
            { id: "chat", label: "Chat", icon: MessageSquare, count: messages.length },
            { id: "preview", label: "Preview", icon: MonitorPlay, count: null },
            { id: "actions", label: "Actions", icon: ListChecks, count: actions.length },
          ] as const
        ).map(({ id, label, icon: Icon, count }) => {
          const active = mobilePane === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobilePane(id)}
              className={`flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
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

      {/* Main 3-pane workspace */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
        {/* Left: Chat Panel */}
        <div
          className={`${
            mobilePane === "chat" ? "flex flex-col flex-1" : "hidden"
          } lg:flex lg:flex-col lg:w-80 lg:flex-none shrink-0 lg:border-e border-hairline min-h-0`}
        >
          <ChatPanel
            messages={messages}
            onSendMessage={handleSendMessage}
            onSuggestionClick={handleSuggestionClick}
            isLoading={isLoading}
          />
        </div>

        {/* Center: Video Preview */}
        <div
          className={`${
            mobilePane === "preview" ? "flex flex-col flex-1" : "hidden"
          } lg:flex lg:flex-col lg:flex-1 min-w-0 min-h-0`}
        >
          <div className="flex-1 flex items-center justify-center bg-surface-2/60 p-4 sm:p-6 overflow-hidden">
            <div className="relative h-full max-h-[540px] aspect-[9/16] bg-black rounded-[10px] overflow-hidden border border-hairline shadow-lg">
              <video
                ref={videoRef}
                src={previewUrl ?? sourceUrl}
                className="w-full h-full object-contain"
                controls={false}
              />

              {isGeneratingPreview && (
                <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-white" aria-hidden="true" />
                  <span className="font-mono text-[11px] text-white/85">Rendering preview…</span>
                </div>
              )}
            </div>
          </div>

          {/* Transport Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 border-t border-hairline bg-background shrink-0">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={skipBack} aria-label="Skip back 5 seconds">
                <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={skipForward} aria-label="Skip forward 5 seconds">
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="ms-2 text-xs text-muted-foreground font-mono tabular-nums">
                {sceneStart.toFixed(1)}s — {sceneEnd.toFixed(1)}s
              </span>
            </div>

            <div className="flex items-center gap-3">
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
              {actions.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleGeneratePreview()}
                  disabled={isGeneratingPreview}
                >
                  {isGeneratingPreview ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  Preview Actions
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Right: Actions Panel */}
        <div
          className={`${
            mobilePane === "actions" ? "flex flex-col flex-1" : "hidden"
          } lg:flex lg:flex-col lg:w-72 lg:flex-none shrink-0 lg:border-s border-hairline min-h-0`}
        >
          <ActionListPanel
            actions={actions}
            onRemoveAction={handleRemoveAction}
            onClearAll={handleClearAll}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={undoIndex.current > 0}
            canRedo={undoIndex.current < undoStack.current.length - 1}
            onExport={handleExport}
            isExporting={isExporting}
            sceneLabel={`Scene: ${sceneStart.toFixed(1)}s — ${sceneEnd.toFixed(1)}s`}
          />
        </div>
      </div>
    </div>
  );
}
