"use client";

/**
 * S-C (C6) — PRD §10 production settings fields (shared by the create wizard
 * and the project Settings card).
 *
 * Every control maps 1:1 to `ProjectSettingsSchema` (packages/shared), which
 * the API re-validates with zod — unknown enum values or out-of-range numbers
 * produce a 400 here too, never a silent default.
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AutomationMode, DurationProfile, ProjectLanguage, OutputProfile, OBJECTIVE_PROFILES } from "@spikeclip/shared";

export interface ProjectSettingsValues {
  mode: "automatic" | "assisted";
  language: "auto" | "ar" | "en";
  clipCount: number;
  durationProfile: "15-30" | "30-45" | "30-60" | "45-60" | "60-90" | "flexible";
  objective:
    | "general"
    | "educational"
    | "entertainment"
    | "storytelling"
    | "engagement"
    | "promotional";
  outputProfile: "vertical-916" | "source";
}

export const DEFAULT_SETTINGS_VALUES: ProjectSettingsValues = {
  mode: "assisted",
  language: "auto",
  clipCount: 5,
  durationProfile: "30-60",
  objective: "general",
  outputProfile: "vertical-916",
};

/** Coerce an arbitrary stored settings blob (API shape) into form values. */
export function toSettingsValues(raw: unknown): ProjectSettingsValues {
  if (typeof raw !== "object" || raw === null) return DEFAULT_SETTINGS_VALUES;
  const record = raw as Record<string, unknown>;
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
    typeof record[key] === "string" && (allowed as readonly string[]).includes(record[key])
      ? (record[key] as T)
      : fallback;
  const clipCount =
    typeof record.clipCount === "number" &&
    Number.isInteger(record.clipCount) &&
    record.clipCount >= 1 &&
    record.clipCount <= 20
      ? record.clipCount
      : DEFAULT_SETTINGS_VALUES.clipCount;

  return {
    mode: pick("mode", ["automatic", "assisted"], DEFAULT_SETTINGS_VALUES.mode),
    language: pick("language", Object.values(ProjectLanguage), DEFAULT_SETTINGS_VALUES.language),
    clipCount,
    durationProfile: pick(
      "durationProfile",
      Object.values(DurationProfile),
      DEFAULT_SETTINGS_VALUES.durationProfile,
    ),
    objective: pick(
      "objective",
      Object.keys(OBJECTIVE_PROFILES) as ReadonlyArray<ProjectSettingsValues["objective"]>,
      DEFAULT_SETTINGS_VALUES.objective,
    ),
    outputProfile: pick("outputProfile", Object.values(OutputProfile), DEFAULT_SETTINGS_VALUES.outputProfile),
  };
}

const SELECT_CLASS = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:opacity-50";

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

export function ProjectSettingsFields({
  values,
  onChange,
  idPrefix,
  disabled = false,
}: {
  values: ProjectSettingsValues;
  onChange: (next: ProjectSettingsValues) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const t = useTranslations("workspace.settings");
  const patch = (partial: Partial<ProjectSettingsValues>) => onChange({ ...values, ...partial });

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={t("automationMode")} htmlFor={`${idPrefix}-mode`}>
        <select
          id={`${idPrefix}-mode`}
          className={SELECT_CLASS}
          value={values.mode}
          disabled={disabled}
          onChange={(event) => patch({ mode: event.target.value as ProjectSettingsValues["mode"] })}
        >
          <option value={AutomationMode.ASSISTED}>{t("assisted")}</option>
          <option value={AutomationMode.AUTOMATIC}>{t("automatic")}</option>
        </select>
      </Field>

      <Field label={t("language")} htmlFor={`${idPrefix}-language`}>
        <select
          id={`${idPrefix}-language`}
          className={SELECT_CLASS}
          value={values.language}
          disabled={disabled}
          onChange={(event) => patch({ language: event.target.value as ProjectSettingsValues["language"] })}
        >
          <option value={ProjectLanguage.AUTO}>{t("autoDetect")}</option>
          <option value={ProjectLanguage.ARABIC}>{t("arabic")}</option>
          <option value={ProjectLanguage.ENGLISH}>{t("english")}</option>
        </select>
      </Field>

      <Field label={t("clipCount")} htmlFor={`${idPrefix}-clipCount`}>
        <input
          id={`${idPrefix}-clipCount`}
          type="number"
          min={1}
          max={20}
          className={SELECT_CLASS}
          value={values.clipCount}
          disabled={disabled}
          onChange={(event) => {
            const parsed = Number(event.target.value);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) {
              patch({ clipCount: parsed });
            }
          }}
        />
      </Field>

      <Field label={t("durationProfile")} htmlFor={`${idPrefix}-durationProfile`}>
        <select
          id={`${idPrefix}-durationProfile`}
          className={SELECT_CLASS}
          value={values.durationProfile}
          disabled={disabled}
          onChange={(event) =>
            patch({ durationProfile: event.target.value as ProjectSettingsValues["durationProfile"] })
          }
        >
          {Object.values(DurationProfile).map((profile) => (
            <option key={profile} value={profile}>
              {profile === "flexible" ? t("flexible") : t("seconds", { profile })}
            </option>
          ))}
        </select>
      </Field>

      <Field label={t("objective")} htmlFor={`${idPrefix}-objective`}>
        <select
          id={`${idPrefix}-objective`}
          className={SELECT_CLASS}
          value={values.objective}
          disabled={disabled}
          onChange={(event) => patch({ objective: event.target.value as ProjectSettingsValues["objective"] })}
        >
          {Object.values(OBJECTIVE_PROFILES).length > 0 &&
            Object.keys(OBJECTIVE_PROFILES).map((objective) => (
              <option key={objective} value={objective}>
                {t(`objectives.${objective}`)}
              </option>
            ))}
        </select>
      </Field>

      <Field label={t("outputProfile")} htmlFor={`${idPrefix}-outputProfile`}>
        <select
          id={`${idPrefix}-outputProfile`}
          className={SELECT_CLASS}
          value={values.outputProfile}
          disabled={disabled}
          onChange={(event) =>
            patch({ outputProfile: event.target.value as ProjectSettingsValues["outputProfile"] })
          }
        >
          <option value={OutputProfile.VERTICAL_916}>{t("vertical916")}</option>
          <option value={OutputProfile.SOURCE}>{t("sourceCompatible")}</option>
        </select>
      </Field>
    </div>
  );
}
