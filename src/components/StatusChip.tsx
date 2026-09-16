import * as React from "react";
import { Check, X, AlertTriangle, UserX } from "lucide-react";
import { type VisibleStatus } from "@/lib/approval";
import { cn } from "@/lib/utils";

export type StatusIntent = "neutral" | "warning" | "info" | "success" | "danger";

export const INTENT_STYLES: Record<StatusIntent, string> = {
  neutral:
    "bg-slate-500/10 border-slate-500/25 text-slate-700 dark:text-slate-300 dark:border-slate-500/30",
  warning:
    "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300 dark:border-amber-500/35",
  info: "bg-sky-500/10 border-sky-500/30 text-sky-800 dark:text-sky-300 dark:border-sky-500/35",
  success:
    "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500/35",
  danger: "bg-red-500/10 border-red-500/30 text-red-800 dark:text-red-300 dark:border-red-500/35",
};

export const CANONICAL_STATUS_MAP: Record<string, { intent: StatusIntent; label: string }> = {
  // Leave request workflow statuses
  applied: { intent: "warning", label: "Applied" },
  approved: { intent: "success", label: "Approved" },
  rejected: { intent: "danger", label: "Rejected" },
  withdrawn: { intent: "neutral", label: "Withdrawn" },

  // Stage & escalation milestones
  escalated_to_admin: { intent: "warning", label: "Escalated to HR / Admin" },
  skipped: { intent: "neutral", label: "Skipped" },
  auto_approved: { intent: "success", label: "Auto-approved" },
  overdue: { intent: "danger", label: "Overdue" },
  in_review: { intent: "info", label: "In review" },

  // Payroll run lifecycle & prerequisites
  draft: { intent: "warning", label: "Draft" },
  finalized: { intent: "info", label: "Finalized" },
  published: { intent: "success", label: "Published" },
  missing_salary: { intent: "warning", label: "Missing salary" },
  pending_leave: { intent: "warning", label: "Pending leave" },

  // Account / Employee lifecycle
  active: { intent: "neutral", label: "Active" },
  pending_first_login: { intent: "warning", label: "Pending first login" },
  offboarded: { intent: "danger", label: "Offboarded" },

  // Holiday designations
  mandatory: { intent: "success", label: "Company holiday" },
  company: { intent: "success", label: "Company holiday" },
  optional: { intent: "neutral", label: "Optional holiday" },

  // Override markers
  skip_level_override: { intent: "info", label: "Skip-level override" },
  skip_level_rejected: { intent: "danger", label: "Skip-level rejected" },
  skip_level_override_rejected: { intent: "danger", label: "Skip-level rejected" },

  // Attendance method markers
  approval_required: { intent: "warning", label: "Approval required" },
  direct_checkin: { intent: "neutral", label: "Direct check-in" },

  // Core attendance codes
  P: { intent: "success", label: "Present" },
  WFH: { intent: "info", label: "Work from home" },
  CL: { intent: "warning", label: "Casual leave" },
  WO: { intent: "neutral", label: "Week off" },
  HD: { intent: "warning", label: "Half day" },
  LOP: { intent: "danger", label: "Loss of pay" },
  OD: { intent: "info", label: "On duty" },
  CO: { intent: "info", label: "Comp off" },
  unmarked: { intent: "neutral", label: "Unmarked" },
};

function getTerminalIcon(status?: string | null): React.ReactNode | null {
  if (!status) return null;
  switch (status) {
    case "approved":
      return <Check className="size-2.5 shrink-0" aria-hidden="true" />;
    case "rejected":
    case "skip_level_rejected":
    case "skip_level_override_rejected":
      return <X className="size-2.5 shrink-0" aria-hidden="true" />;
    case "overdue":
      return <AlertTriangle className="size-2.5 shrink-0" aria-hidden="true" />;
    case "offboarded":
      return <UserX className="size-2.5 shrink-0" aria-hidden="true" />;
    default:
      return null;
  }
}

export interface StatusChipProps {
  status?: VisibleStatus | string | null | undefined;
  variant?: StatusIntent | undefined;
  label?: string | null | undefined;
  code?: string | null | undefined;
  icon?: React.ReactNode;
  title?: string | undefined;
  className?: string | undefined;
}

export function StatusChip({
  status,
  variant,
  label,
  code,
  icon,
  title,
  className,
}: StatusChipProps) {
  const mapped = status ? CANONICAL_STATUS_MAP[status] : undefined;
  const resolvedIntent: StatusIntent = variant ?? mapped?.intent ?? "neutral";
  const displayLabel = label ?? (code ? code : (mapped?.label ?? status ?? ""));
  const resolvedIcon = icon ?? getTerminalIcon(status);

  return (
    <span
      title={title ?? (typeof displayLabel === "string" ? displayLabel : undefined)}
      className={cn(
        "inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums select-none",
        INTENT_STYLES[resolvedIntent],
        className,
      )}
    >
      {resolvedIcon}
      {displayLabel}
    </span>
  );
}
