"use client";

/**
 * B7 — caption cue table for the native clip editor.
 *
 * Pure presentational component: every mutation is a callback, so the page
 * owns the command buffer and the tests can drive it without a store.
 * RTL cues are rendered `dir="rtl"` on the text field itself — direction is a
 * cue property (B2), never inferred from the browser locale.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { CaptionCue } from "@spikeclip/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface CaptionCueTableProps {
  readonly cues: readonly CaptionCue[];
  readonly activeCueId?: string;
  readonly onTextChange: (cueId: string, text: string) => void;
  readonly onTimingChange: (cueId: string, startMs: number, endMs: number) => void;
  readonly onDelete: (cueId: string) => void;
  readonly onAdd: () => void;
  readonly disabled?: boolean;
}

const seconds = (ms: number): number => Math.round(ms) / 1000;

export function CaptionCueTable({
  cues,
  activeCueId,
  onTextChange,
  onTimingChange,
  onDelete,
  onAdd,
  disabled = false,
}: CaptionCueTableProps) {
  const t = useTranslations("workspace.editor");
  // Text is drafted locally and committed on blur: captions are edited
  // character by character, and an empty draft must never become a command
  // (the shared schema rejects blank text with EMPTY_CAPTION_TEXT).
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const commitDraft = (cue: CaptionCue): void => {
    const draft = drafts[cue.id];
    if (draft === undefined || draft === cue.text) return;
    if (draft.trim().length > 0) onTextChange(cue.id, draft);
    setDrafts((current) => {
      const next = { ...current };
      delete next[cue.id];
      return next;
    });
  };

  if (cues.length === 0) {
    return (
      <div className="space-y-4" data-testid="caption-cue-table">
        <p className="text-sm text-muted-foreground" data-testid="cues-empty">
          {t("cuesEmpty")}
        </p>
        <Button type="button" variant="outline" onClick={onAdd} disabled={disabled}>
          {t("addCue")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="caption-cue-table">
      <div className="max-h-80 overflow-x-auto overflow-y-auto rounded-md border border-hairline">
        <table className="w-full min-w-[520px] text-sm">
          <caption className="sr-only">{t("captionTableAria")}</caption>
          <thead className="sticky top-0 bg-surface text-start text-xs text-muted-foreground border-b border-hairline">
            <tr>
              <th scope="col" className="px-2.5 py-2 font-medium">
                {t("cueText")}
              </th>
              <th scope="col" className="w-24 px-2 py-2 font-medium">
                {t("cueStart")}
              </th>
              <th scope="col" className="w-24 px-2 py-2 font-medium">
                {t("cueEnd")}
              </th>
              <th scope="col" className="w-16 px-2 py-2 font-medium">
                {t("cueDir")}
              </th>
              <th scope="col" className="w-20 px-2 py-2 text-end font-medium">
                <span className="sr-only">{t("cueActions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {cues.map((cue, index) => (
              <tr
                key={cue.id}
                className={cue.id === activeCueId ? "bg-primary/8 border-t border-hairline" : "border-t border-hairline hover:bg-surface/60 transition-colors"}
                data-testid={`cue-row-${cue.id}`}
              >
                <td className="px-2.5 py-1.5">
                  <label className="sr-only" htmlFor={`cue-text-${cue.id}`}>
                    {t("captionTextLabel", { index: index + 1 })}
                  </label>
                  <Input
                    id={`cue-text-${cue.id}`}
                    value={drafts[cue.id] ?? cue.text}
                    dir={cue.direction}
                    lang={cue.language === "und" ? undefined : cue.language}
                    onChange={(event) =>
                      setDrafts((current) => ({ ...current, [cue.id]: event.target.value }))
                    }
                    onBlur={() => commitDraft(cue)}
                    disabled={disabled}
                    className="h-9"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`cue-start-${cue.id}`}>
                    {t("captionStartLabel", { index: index + 1 })}
                  </label>
                  <Input
                    id={`cue-start-${cue.id}`}
                    type="number"
                    min={0}
                    step={0.1}
                    value={seconds(cue.startMs)}
                    onChange={(event) => {
                      const startMs = Math.round(Number(event.target.value) * 1000);
                      if (Number.isFinite(startMs)) onTimingChange(cue.id, startMs, cue.endMs);
                    }}
                    disabled={disabled}
                    className="h-9 font-mono tabular-nums"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`cue-end-${cue.id}`}>
                    {t("captionEndLabel", { index: index + 1 })}
                  </label>
                  <Input
                    id={`cue-end-${cue.id}`}
                    type="number"
                    min={0}
                    step={0.1}
                    value={seconds(cue.endMs)}
                    onChange={(event) => {
                      const endMs = Math.round(Number(event.target.value) * 1000);
                      if (Number.isFinite(endMs)) onTimingChange(cue.id, cue.startMs, endMs);
                    }}
                    disabled={disabled}
                    className="h-9 font-mono tabular-nums"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <span
                    className={`font-mono text-xs font-medium ${
                      cue.direction === "rtl" ? "text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {cue.direction === "rtl" ? "RTL" : "LTR"}
                  </span>
                </td>
                <td className="px-2 py-1.5 text-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onDelete(cue.id)}
                    disabled={disabled}
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={t("deleteCue", { index: index + 1 })}
                  >
                    {t("delete")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="button" variant="outline" onClick={onAdd} disabled={disabled}>
        {t("addCue")}
      </Button>
    </div>
  );
}
