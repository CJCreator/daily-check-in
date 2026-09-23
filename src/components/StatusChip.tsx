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

export type StatusIntent =
  "neutral" | "warning" | "info" | "success" | "danger";

/**
 * All color values reference CSS custom properties from styles.css rather than
 * hardcoded Tailwind palette names, so they respect both light and dark themes
 * without manual dark: overrides where possible.
 *
 * The `danger` intent maps to the design system's `--color-destructive` token.
 * The `neutral` intent maps to `--color-muted` / `--color-muted-foreground`.
 * Warning/info/success remain amber/sky/emerald but with improved dark-mode text
 * contrast (dark:text-*-200 instead of dark:text-*-300) for WCAG AA compliance.
 */
export const INTENT_STYLES: Record<StatusIntent, string> = {
  neutral: "bg-muted border-border text-muted-foreground",
  warning:
    "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200 dark:border-amber-500/40",
  info: "bg-sky-500/10 border-sky-500/30 text-sky-800 dark:text-sky-200 dark:border-sky-500/40",
  success:
    "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200 dark:border-emerald-500/40",
  danger:
    "bg-destructive/10 border-destructive/30 text-destructive-text dark:border-destructive/40",
};

/**
 * Default leading icon per intent — satisfies CONTEXT.md:276 dual-channel requirement.
 * Terminal-status icons (approved ✓, rejected ✗, etc.) from getTerminalIcon take precedence.
 */
export const INTENT_ICONS: Record<StatusIntent, React.ReactNode> = {
  neutral: <Clock className="size-2.5 shrink-0" aria-hidden="true" />,
  warning: <AlertTriangle className="size-2.5 shrink-0" aria-hidden="true" />,
  info: <Info className="size-2.5 shrink-0" aria-hidden="true" />,
  success: <CheckCircle2 className="size-2.5 shrink-0" aria-hidden="true" />,
  danger: <XCircle className="size-2.5 shrink-0" aria-hidden="true" />,
};

export const CANONICAL_STATUS_MAP: Record<
  string,
  { intent: StatusIntent; label: string }
> = {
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
  skip_level_override_rejected: {
    intent: "danger",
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
  variant,
  label,
  code,
  icon,
  hideIcon = false,
  title,
  className,
}: StatusChipProps) {
  const mapped = status ? CANONICAL_STATUS_MAP[status] : undefined;
  const resolvedIntent: StatusIntent = variant ?? mapped?.intent ?? "neutral";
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
