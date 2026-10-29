import type { ShiftSettings, WorkBreak, WorkSession } from "./worktime";
import { DEFAULT_SHIFT, deriveWorkSession } from "./worktime";

export type DailyWorkSummary = {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  isOpen: boolean;
  isComplete: boolean;
  activeSession: WorkSession | null;
  sessionsCount: number;
  hasAutoCheckedOut: boolean;
};

/**
 * Derives aggregate daily work across split sessions.
 * Accurately aggregates gross minutes, break minutes, and net minutes capped at daily max.
 */
export function deriveDailyWorkSessions(
  sessions: WorkSession[],
  breaks: WorkBreak[] = [],
  maxDailyHours: number = DEFAULT_SHIFT.max_daily_hours,
  now: string | Date = new Date(),
): DailyWorkSummary {
  if (!sessions || sessions.length === 0) {
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      netMinutes: 0,
      isOpen: false,
      isComplete: false,
      activeSession: null,
      sessionsCount: 0,
      hasAutoCheckedOut: false,
    };
  }

  let totalGross = 0;
  let totalBreak = 0;
  let totalNet = 0;
  let hasOpen = false;
  let hasAutoCheckedOut = false;
  let activeSession: WorkSession | null = null;

  for (const session of sessions) {
    if (session.auto_checked_out) {
      hasAutoCheckedOut = true;
    }
    const sessionBreaks = breaks.filter((b) => b.session_id === session.id);
    const derived = deriveWorkSession(
      session,
      sessionBreaks,
      maxDailyHours,
      now,
    );
    totalGross += derived.grossMinutes;
    totalBreak += derived.breakMinutes;
    totalNet += derived.netMinutes;
    if (derived.isOpen) {
      hasOpen = true;
      activeSession = session;
    }
  }

  const maxMinutes = Math.round(maxDailyHours * 60);
  const cappedNet = Math.min(totalNet, maxMinutes);

  return {
    grossMinutes: totalGross,
    breakMinutes: totalBreak,
    netMinutes: cappedNet,
    isOpen: hasOpen,
    isComplete: !hasOpen && sessions.length > 0,
    activeSession: activeSession ?? sessions[sessions.length - 1] ?? null,
    sessionsCount: sessions.length,
    hasAutoCheckedOut,
  };
}

/**
 * Checks whether starting day collides with an approved leave request for today.
 * Requires explicit user confirmation if an approved leave is present.
 */
export function checkLeaveCollision(
  activeLeave: {
    id?: string;
    status: string;
    code_id?: string;
    short_code?: string;
  } | null,
  confirmCancelLeave: boolean = false,
): {
  collision: boolean;
  requiresConfirmation: boolean;
  message: string | null;
} {
  if (activeLeave && activeLeave.status === "approved" && !confirmCancelLeave) {
    return {
      collision: true,
      requiresConfirmation: true,
      message:
        "You have an approved leave scheduled for today. Starting your day will cancel this leave. Explicit confirmation is required to proceed.",
    };
  }
  return {
    collision: false,
    requiresConfirmation: false,
    message: null,
  };
}

/**
 * Resolves whether starting day in WFH mode requires manager approval based on attendance code configuration.
 */
export function resolveStartDayMode(
  code: {
    id?: string;
    short_code?: string;
    requires_approval?: boolean;
    self_punchable?: boolean;
  } | null,
  mode: "office" | "wfh",
): {
  requiresApproval: boolean;
  approvalState: "approved" | "applied";
  notice: string | null;
} {
  if (mode === "wfh" && code?.requires_approval) {
    return {
      requiresApproval: true,
      approvalState: "applied",
      notice: "Work From Home request submitted and pending manager approval.",
    };
  }
  return {
    requiresApproval: false,
    approvalState: "approved",
    notice: null,
  };
}

/**
 * Calculates next punch sequence for split shifts.
 */
export function calculateNextPunchSequence(
  existingSessions: { punch_sequence?: number | null }[] = [],
): number {
  if (!existingSessions || existingSessions.length === 0) return 1;
  const max = Math.max(...existingSessions.map((s) => s.punch_sequence ?? 1));
  return max + 1;
}

/**
 * Determines whether auto-checkout notification banner should be shown.
 */
export function shouldShowAutoCheckoutNotice(
  sessions: { auto_checked_out?: boolean }[] = [],
): boolean {
  return sessions.some((s) => Boolean(s.auto_checked_out));
}
