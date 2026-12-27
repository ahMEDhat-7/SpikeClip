"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { AppLocale } from "./routing";
import { formatRange, statusTranslationKey } from "@/lib/status";

/**
 * Shared localized label helpers for workspace screens (Phase 3).
 * Keeps clip/run/role/plan naming consistent across projects, moments,
 * editor, organizations and profile while numbers stay Latin (`formatRange`).
 */
export function useWorkspaceLabels() {
  const t = useTranslations("workspace");
  const locale = useLocale() as AppLocale;

  const clipName = useCallback(
    (rank: number | null | undefined, start?: number, end?: number): string => {
      const base =
        rank !== null && rank !== undefined && rank > 0
          ? t("clip.clipNumber", { rank })
          : t("clip.clip");
      return start !== undefined && end !== undefined
        ? t("clip.withRange", { name: base, range: formatRange(start, end) })
        : base;
    },
    [t],
  );

  const roleName = useCallback(
    (role: string): string => {
      if (role === "owner" || role === "admin" || role === "editor" || role === "viewer") {
        return t(`roles.${role}`);
      }
      return role;
    },
    [t],
  );

  const planName = useCallback(
    (plan: string): string => {
      if (plan === "free" || plan === "pro" || plan === "team") {
        return t(`plans.${plan}`);
      }
      return plan;
    },
    [t],
  );

  const statusLabel = useCallback(
    (raw: string | null | undefined, fallback: string): string => {
      const key = statusTranslationKey(raw);
      return key !== null ? t(`status.${key}`) : fallback;
    },
    [t],
  );

  return { t, locale, clipName, roleName, planName, statusLabel };
}

