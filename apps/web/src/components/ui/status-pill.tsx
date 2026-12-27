import { AlertTriangle, CheckCircle2, Circle, Info, Loader2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatStatus, statusTranslationKey, type StatusTone } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONE: Record<StatusTone, string> = {
  neutral: "border-hairline bg-surface text-muted-foreground",
  active: "border-primary/25 bg-primary/10 text-primary-text",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-danger/30 bg-danger/10 text-danger",
  info: "border-info/25 bg-info/10 text-info",
};

const ICON: Record<StatusTone, typeof Circle> = {
  neutral: Circle,
  active: Loader2,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
  info: Info,
};

/** Status is always icon + word, never colour alone (C12, C17). */
export function StatusPill({
  status,
  label,
  progress,
  className,
}: {
  readonly status: string | null | undefined;
  readonly label?: string;
  readonly progress?: number | null;
  readonly className?: string;
}) {
  const t = useTranslations("workspace.status");
  const info = formatStatus(status);
  const key = statusTranslationKey(status);
  const labelText = label ?? (key !== null ? t(key) : info.label);
  const Icon = ICON[info.tone];
  const showProgress = info.tone === "active" && typeof progress === "number" && progress > 0 && progress < 100;
  return (
    <span
      className={cn(
        "inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium",
        TONE[info.tone],
        className,
      )}
    >
      <Icon className={cn("h-3.5 w-3.5 shrink-0", info.tone === "active" && "animate-spin")} aria-hidden />
      <span className="truncate">{labelText}</span>
      {showProgress && <span className="tabular font-mono">{Math.round(progress)}%</span>}
    </span>
  );
}
