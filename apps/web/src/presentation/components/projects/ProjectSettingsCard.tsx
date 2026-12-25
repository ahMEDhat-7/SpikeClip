"use client";

/**
 * S-C (C6) — project production settings (PRD §10) read + edit card.
 *
 * Reads `project.settings` when present (B2 persists `Project.settingsJson`)
 * and saves via `PUT /projects/:id` with `settings`; the API merges over the
 * current stored settings after zod validation, so partial edits are safe and
 * invalid payloads come back as 400 toasts — never silent corruption.
 */
import { useState } from "react";
import { Loader2, Settings, Save, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ProjectSettingsFields,
  toSettingsValues,
  type ProjectSettingsValues,
} from "./ProjectSettingsFields";
import { useProjectApi } from "@/application/providers/api-provider";
import { toastError, toastSuccess } from "@/lib/toast";

export function ProjectSettingsCard({
  projectId,
  settings,
  disabled = false,
}: {
  projectId: string;
  settings: unknown;
  disabled?: boolean;
}) {
  const projectApi = useProjectApi();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState<ProjectSettingsValues>(() => toSettingsValues(settings));

  const handleSave = async () => {
    setSaving(true);
    try {
      await projectApi.update(projectId, { settings: { ...values } });
      setEditing(false);
      toastSuccess("Settings saved");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Settings className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Production settings
        </CardTitle>
        {!editing && !disabled && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="mr-1 h-3 w-3" aria-hidden="true" />
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {editing ? (
          <>
            <ProjectSettingsFields values={values} onChange={setValues} idPrefix="settings" disabled={saving} />
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void handleSave()} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-1 h-4 w-4" aria-hidden="true" />
                )}
                Save settings
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setValues(toSettingsValues(settings));
                  setEditing(false);
                }}
                disabled={saving}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 border-t border-hairline pt-4">
            <div>
              <dt className="text-xs text-muted-foreground">Mode</dt>
              <dd className="capitalize font-medium mt-0.5">{values.mode}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Language</dt>
              <dd className="font-medium mt-0.5">
                {values.language === "auto" ? "Auto-detect" : values.language === "ar" ? "Arabic" : "English"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Clips</dt>
              <dd className="font-mono font-medium tabular-nums mt-0.5">{values.clipCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Duration</dt>
              <dd className="font-mono font-medium tabular-nums mt-0.5">
                {values.durationProfile === "flexible" ? "15–60s" : `${values.durationProfile}s`}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Objective</dt>
              <dd className="capitalize font-medium mt-0.5">{values.objective}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Output</dt>
              <dd className="font-medium mt-0.5">
                {values.outputProfile === "vertical-916" ? "Vertical 9:16" : "Source"}
              </dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
