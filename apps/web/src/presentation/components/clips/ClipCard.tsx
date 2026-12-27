"use client";

import { Download, AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { ClipResponse } from "@/domain/ports/job-api.port";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { useWorkspaceLabels } from "@/i18n/workspace-labels";
import { formatTime, formatFileSize } from "@/lib/format";

interface ClipCardProps {
  clip: ClipResponse;
}

export function ClipCard({ clip }: ClipCardProps) {
  const t = useTranslations("workspace.clip");
  const { statusLabel } = useWorkspaceLabels();

  return (
    <Card className="transition-colors hover:border-muted-foreground/50 hover:bg-surface-hover">
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium">
                {t("sceneNumber", { index: clip.sceneIndex + 1 })}
              </span>
              <span className="font-mono text-sm text-muted-foreground">
                {formatTime(clip.startTime)} – {formatTime(clip.endTime)}
              </span>
              {clip.duration && (
                <Badge variant="secondary" className="font-mono text-xs">
                  {t("secondsShort", { seconds: clip.duration.toFixed(1) })}
                </Badge>
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <StatusPill status={clip.status} label={statusLabel(clip.status, clip.status)} />
              {clip.fileSize && (
                <span className="font-mono text-xs text-muted-foreground">
                  {formatFileSize(clip.fileSize)}
                </span>
              )}
              {clip.errorMessage && (
                <span className="flex items-center gap-1 text-xs text-destructive">
                  <AlertCircle className="h-3 w-3" />
                  {clip.errorMessage}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {clip.status === "completed" && clip.fileUrl && (
              <Button asChild size="sm" variant="outline">
                <a href={`/api/clips/${clip.id}/download`} download rel="noopener noreferrer">
                  <Download className="me-1 h-4 w-4" />
                  {t("download")}
                </a>
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
