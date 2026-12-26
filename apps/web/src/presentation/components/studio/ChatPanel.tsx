"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { Send, Loader2, Sparkles, HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  actions?: Array<{ action: string; [key: string]: unknown }>;
  clarification?: {
    question: string;
    suggestions: string[];
  };
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onSendMessage: (message: string) => void;
  onSuggestionClick: (suggestion: string) => void;
  isLoading?: boolean;
  disabled?: boolean;
}

const STARTER_PROMPTS = [
  "Add bold top hook caption",
  "Balance audio loudness with soft fade",
  "Subtle zoom-in for the first 4 seconds",
];

export function ChatPanel({
  messages,
  onSendMessage,
  onSuggestionClick,
  isLoading = false,
  disabled = false,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = input.trim();
      if (!trimmed || isLoading || disabled) return;
      onSendMessage(trimmed);
      setInput("");
    },
    [input, isLoading, disabled, onSendMessage]
  );

  return (
    <div className="flex flex-col h-full bg-background">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-hairline">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="text-sm font-medium tracking-tight">AI Editor</span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {messages.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center py-6 px-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-hairline bg-surface mb-3">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-foreground">Edit with natural language</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-[220px] leading-relaxed">
              Describe caption styles, audio mix, pacing, or framing changes.
            </p>
            <div className="mt-4 w-full space-y-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={disabled || isLoading}
                  onClick={() => onSuggestionClick(prompt)}
                  className="w-full text-start rounded-md border border-hairline bg-card px-2.5 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-surface-hover hover:border-hairline-strong transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[88%] rounded-md px-3 py-2 text-sm",
                msg.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface border border-hairline text-foreground"
              )}
            >
              {msg.role === "assistant" && msg.actions && msg.actions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-1.5">
                  {msg.actions.map((a, i) => (
                    <span
                      key={i}
                      className="font-mono text-caption font-medium text-primary"
                    >
                      {a.action}
                    </span>
                  ))}
                </div>
              )}

              {msg.role === "assistant" && msg.clarification ? (
                <div>
                  <div className="flex items-start gap-1.5">
                    <HelpCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 opacity-70" aria-hidden="true" />
                    <p className="leading-relaxed">{msg.clarification.question}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {msg.clarification.suggestions.map((s, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onSuggestionClick(s)}
                        disabled={disabled}
                        className="rounded-md border border-hairline bg-card px-2 py-1 text-xs font-medium hover:bg-surface-hover transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p dir="auto" className="whitespace-pre-wrap leading-relaxed">
                  {msg.content}
                </p>
              )}

              <p className="text-caption mt-1 opacity-60 font-mono tabular-nums">
                {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </p>
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex justify-start">
            <div className="rounded-md border border-hairline bg-surface px-3 py-2 text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
              <span>Translating edit…</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 px-3 py-3 border-t border-hairline bg-surface-2/40">
        <Input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Describe an edit..."
          aria-label="Edit prompt"
          disabled={disabled || isLoading}
          className="flex-1 bg-card"
        />
        <Button
          type="submit"
          size="icon"
          disabled={!input.trim() || disabled || isLoading}
          className="shrink-0 h-9 w-9"
          aria-label="Send prompt"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </form>
    </div>
  );
}
