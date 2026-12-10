import * as React from "react";
import {
  Check,
  X,
  AlertTriangle,
  UserX,
  Info,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { type VisibleStatus } from "@/lib/approval";
import { cn } from "@/lib/utils";

/**
 * Tones: neutral, success, warning, info, destructive. "danger" is the legacy
 * name for "destructive" and is kept so existing callers keep working.
 */
export type StatusTone =
  "neutral" | "success" | "warning" | "info" | "destructive";
export type StatusIntent = StatusTone | "danger";

/**
 * Every tone uses the v2 semantic tokens from styles.css (tint /10, border /30,
 * text via the *-text token), so light and dark themes need no dark: overrides.
 */
export const INTENT_STYLES: Record<StatusTone, string> = {
  neutral: "bg-muted border-border text-muted-foreground",
  success: "bg-success/10 border-success/30 text-success-text",
  warning: "bg-warning/10 border-warning/30 text-warning-text",
  info: "bg-info/10 border-info/30 text-info-text",
  destructive: "bg-destructive/10 border-destructive/30 text-destructive-text",
};

function normalizeTone(intent: StatusIntent): StatusTone {
  return intent === "danger" ? "destructive" : intent;
}

/**
 * Default leading icon per intent — satisfies CONTEXT.md:276 dual-channel requirement.
 * Terminal-status icons (approved ✓, rejected ✗, etc.) from getTerminalIcon take precedence.
 */
export const INTENT_ICONS: Record<StatusTone, React.ReactNode> = {
  neutral: <Clock className="size-3 shrink-0" aria-hidden="true" />,
  warning: <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />,
  info: <Info className="size-3 shrink-0" aria-hidden="true" />,
  success: <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />,
  destructive: <XCircle className="size-3 shrink-0" aria-hidden="true" />,
};

export const CANONICAL_STATUS_MAP: Record<
  string,
  { intent: StatusIntent; label: string }
> = {
  // Leave request workflow statuses
  applied: { intent: "warning", label: "Applied" },
  approved: { intent: "success", label: "Approved" },
  rejected: { intent: "destructive", label: "Rejected" },
  withdrawn: { intent: "neutral", label: "Withdrawn" },

  // Stage & escalation milestones
  escalated_to_admin: { intent: "warning", label: "Escalated to HR / Admin" },
  skipped: { intent: "neutral", label: "Skipped" },
  auto_approved: { intent: "success", label: "Auto-approved" },
  overdue: { intent: "destructive", label: "Overdue" },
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
  offboarded: { intent: "destructive", label: "Former employee" },

  // Holiday designations
  mandatory: { intent: "success", label: "Company holiday" },
  company: { intent: "success", label: "Company holiday" },
  optional: { intent: "neutral", label: "Optional holiday" },

  // Override markers
  skip_level_override: { intent: "info", label: "Skip-level override" },
  skip_level_rejected: { intent: "destructive", label: "Skip-level rejected" },
  skip_level_override_rejected: {
    intent: "destructive",
    label: "Skip-level rejected",
  },

  // Attendance method markers
  approval_required: { intent: "warning", label: "Approval required" },
  direct_checkin: { intent: "neutral", label: "Direct check-in" },

  // Core attendance codes
  P: { intent: "success", label: "Present" },
  WFH: { intent: "info", label: "Work from home" },
  CL: { intent: "warning", label: "Casual leave" },
  WO: { intent: "neutral", label: "Week off" },
  HD: { intent: "warning", label: "Half day" },
  LOP: { intent: "destructive", label: "Loss of pay" },
  OD: { intent: "info", label: "On duty" },
  CO: { intent: "info", label: "Comp off" },
  unmarked: { intent: "neutral", label: "Unmarked" },
};

function getTerminalIcon(status?: string | null): React.ReactNode | null {
  if (!status) return null;
  switch (status) {
    case "approved":
      return <Check className="size-3 shrink-0" aria-hidden="true" />;
    case "rejected":
    case "skip_level_rejected":
    case "skip_level_override_rejected":
      return <X className="size-3 shrink-0" aria-hidden="true" />;
    case "overdue":
      return <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />;
    case "offboarded":
      return <UserX className="size-3 shrink-0" aria-hidden="true" />;
    default:
      return null;
  }
}

interface StatusChipProps {
  status?: VisibleStatus | string | null | undefined;
  /** Preferred name for the colour tone. */
  tone?: StatusIntent | undefined;
  /** @deprecated alias of `tone`, kept for existing callers. */
  variant?: StatusIntent | undefined;
  label?: string | null | undefined;
  code?: string | null | undefined;
  icon?: React.ReactNode;
  /**
   * Pass `hideIcon` to suppress the default intent icon.
   * Useful in very tight spaces where the text label alone is sufficient context.
   */
  hideIcon?: boolean;
  title?: string | undefined;
  className?: string | undefined;
}

export function StatusChip({
  status,
  tone,
  variant,
  label,
  code,
  icon,
  hideIcon = false,
  title,
  className,
}: StatusChipProps) {
  const mapped = status ? CANONICAL_STATUS_MAP[status] : undefined;
  const resolvedIntent: StatusTone = normalizeTone(
    tone ?? variant ?? mapped?.intent ?? "neutral",
  );
  const displayLabel = label ?? (code ? code : (mapped?.label ?? status ?? ""));
  // Priority: explicit icon prop > terminal status icon > intent default icon
  const terminalIcon = getTerminalIcon(status);
  const resolvedIcon = hideIcon
    ? null
    : (icon ?? terminalIcon ?? INTENT_ICONS[resolvedIntent]);

  return (
    <span
      title={
        title ?? (typeof displayLabel === "string" ? displayLabel : undefined)
      }
      className={cn(
        "inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums select-none",
        INTENT_STYLES[resolvedIntent],
        className,
      )}
    >
      {resolvedIcon}
      {displayLabel}
    </span>
  );
}
