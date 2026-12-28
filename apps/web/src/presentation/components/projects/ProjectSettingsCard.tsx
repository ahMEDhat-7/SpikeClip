"use client";

/**
 * S-C (C6) — project production settings (PRD §10) read + edit card.
 *
 * Reads `project.settings` when present (B2 persists `Project.settingsJson`)
 * and saves via `PUT /projects/:id` with `settings`; the API merges over the
 * current stored settings after zod validation, so partial edits are safe and
 * invalid payloads come back as 400 toasts — never silent corruption.
 */
import { useRef, useState } from "react";
import { Loader2, Settings, Save, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("workspace.settings");
  const projectApi = useProjectApi();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState<ProjectSettingsValues>(() => toSettingsValues(settings));
  const savingRef = useRef(false);

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await projectApi.update(projectId, { settings: { ...values } });
      setEditing(false);
      toastSuccess(t("toastSaved"));
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastSaveFailed"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Settings className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {t("cardTitle")}
        </CardTitle>
        {!editing && !disabled && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="me-1 h-3 w-3" aria-hidden="true" />
            {t("edit")}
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
                  <Loader2 className="me-1 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="me-1 h-4 w-4" aria-hidden="true" />
                )}
                {t("save")}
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
                {t("cancel")}
              </Button>
            </div>
          </>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{t("mode")}</dt>
              <dd className="mt-0.5 font-medium">
                {values.mode === "automatic" ? t("automatic") : t("assisted")}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("language")}</dt>
              <dd className="mt-0.5 font-medium">
                {values.language === "auto" ? t("autoDetect") : values.language === "ar" ? t("arabic") : t("english")}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("clips")}</dt>
              <dd className="mt-0.5 font-mono font-medium tabular-nums">{values.clipCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("duration")}</dt>
              <dd className="mt-0.5 font-mono font-medium tabular-nums">
                {values.durationProfile === "flexible" ? t("flexibleShort") : t("seconds", { profile: values.durationProfile })}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("objectiveLabel")}</dt>
              <dd className="mt-0.5 font-medium">{t(`objectives.${values.objective}`)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("output")}</dt>
              <dd className="mt-0.5 font-medium">
                {values.outputProfile === "vertical-916" ? t("vertical916") : t("sourceCompatible")}
              </dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
