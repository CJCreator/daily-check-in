import { VISIBLE_STATUS_LABEL, type VisibleStatus } from "@/lib/approval";
import { cn } from "@/lib/utils";

export type StatusIntent = "neutral" | "warning" | "info" | "success" | "danger";

const INTENT_STYLES: Record<StatusIntent, string> = {
  neutral: "bg-muted/50 border-border text-muted-foreground",
  warning: "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400",
  info: "bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-400",
  success: "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400",
  danger: "bg-destructive/10 border-destructive/30 text-destructive",
};

const STATUS_TO_INTENT: Record<VisibleStatus, StatusIntent> = {
  applied: "warning",
  approved: "success",
  rejected: "danger",
  withdrawn: "neutral",
};

interface StatusChipProps {
  status?: VisibleStatus;
  variant?: StatusIntent;
  label?: string;
  className?: string;
}

export function StatusChip({ status, variant, label, className }: StatusChipProps) {
  const resolvedIntent = variant ?? (status ? STATUS_TO_INTENT[status] : "neutral");
  const displayLabel = label ?? (status ? VISIBLE_STATUS_LABEL[status] : "");

  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums",
        INTENT_STYLES[resolvedIntent],
        className,
      )}
    >
      {displayLabel}
    </span>
  );
}
