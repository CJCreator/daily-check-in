import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import {
  codesQuery,
  type CompOffCreditRow,
  type LeaveBalance,
  mapRequests,
  monthEntriesQuery,
  myRequestsQuery,
  ownCompOffCreditsQuery,
  ownLeaveBalancesQuery,
  scopeLeaveBalancesToEmployee,
} from "@/lib/attendance.queries";
import type { AttendanceCode, AttendanceEntry } from "@/lib/attendance";
import { currentMonthKey, monthRange } from "@/lib/month";
import { addDaysIso } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";
import type { WorkBreak, WorkSession } from "./worktime";
import {
  DEFAULT_SHIFT,
  deriveWorkSession,
  myWorkSessionsQuery,
  shiftSettingsQuery,
  toShiftSettings,
  workBreaksQuery,
} from "./worktime";

type DailyWorkSummary = {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  isOpen: boolean;
  isComplete: boolean;
  activeSession: WorkSession | null;
  sessionsCount: number;
  hasAutoCheckedOut: boolean;
  majorityDate?: string | undefined;
  minutesByDate?: Record<string, number> | undefined;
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
      majorityDate: undefined,
      minutesByDate: {},
    };
  }

  let totalGross = 0;
  let totalBreak = 0;
  let totalNet = 0;
  let hasOpen = false;
  let hasAutoCheckedOut = false;
  let activeSession: WorkSession | null = null;
  const minutesByDate: Record<string, number> = {};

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
    if (derived.minutesByDate) {
      for (const [dateKey, mins] of Object.entries(derived.minutesByDate)) {
        minutesByDate[dateKey] = (minutesByDate[dateKey] ?? 0) + mins;
      }
    }
    if (derived.isOpen) {
      hasOpen = true;
      activeSession = session;
    }
  }

  const maxMinutes = Math.round(maxDailyHours * 60);
  const cappedNet = Math.min(totalNet, maxMinutes);

  let majorityDate: string | undefined = undefined;
  let maxMins = -1;
  for (const [dateKey, mins] of Object.entries(minutesByDate)) {
    if (mins > maxMins) {
      maxMins = mins;
      majorityDate = dateKey;
    }
  }
  if (!majorityDate && sessions[0]?.date) {
    majorityDate = sessions[0].date;
  }

  return {
    grossMinutes: totalGross,
    breakMinutes: totalBreak,
    netMinutes: cappedNet,
    isOpen: hasOpen,
    isComplete: !hasOpen && sessions.length > 0,
    activeSession: activeSession ?? sessions[sessions.length - 1] ?? null,
    sessionsCount: sessions.length,
    hasAutoCheckedOut,
    majorityDate,
    minutesByDate,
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
 * Determines whether auto-checkout notification banner should be shown.
 */
export function shouldShowAutoCheckoutNotice(
  sessions: { auto_checked_out?: boolean }[] = [],
): boolean {
  return sessions.some((s) => Boolean(s.auto_checked_out));
}

/**
 * The "Me" part of Home in one read (migration 0156, `home_bootstrap`).
 *
 * The function returns the same rows the individual reads return, and they are seeded into the
 * cache under those reads' own query keys. It must change whenever one of those reads selects
 * different columns, or sorts or filters differently; keep the SQL and the reads in step.
 */
type HomeBootstrap = {
  employee_id: string | null;
  entries: AttendanceEntry[];
  requests: Parameters<typeof mapRequests>[0];
  balances: LeaveBalance[];
  comp_off: CompOffCreditRow[];
  sessions: WorkSession[];
  breaks: WorkBreak[];
  shift_settings: Parameters<typeof toShiftSettings>[0];
  codes: AttendanceCode[];
};

/** The one RPC call, the part of the Supabase client this module uses. */
export type HomeBootstrapClient = {
  rpc(
    fn: "home_bootstrap",
    args: { _today: string; _month_start: string; _month_end: string },
  ): PromiseLike<{
    data: unknown;
    error: { code?: string | null; message?: string | null } | null;
  }>;
};

const FUNCTION_MISSING_CODES = new Set(["PGRST202", "42883"]);

const homeBootstrapKey = (employeeId: string, today: string) =>
  ["home-bootstrap", employeeId, today] as const;

/**
 * Loads the bootstrap and seeds the cache under the individual reads' keys. Each key that already
 * has data is kept: a check-in may have written it while this was in flight.
 *
 * Returns false, seeding nothing, when the function is not deployed yet, answers for another
 * employee, or was invalidated by a write while in flight (its rows may be older). The page then runs its own reads as it did before. Any other error is thrown.
 */
export async function loadHomeBootstrap(
  client: HomeBootstrapClient,
  queryClient: QueryClient,
  employeeId: string,
  today: string,
): Promise<boolean> {
  const month = currentMonthKey();
  const { from, to } = monthRange(month);
  const { data, error } = await client.rpc("home_bootstrap", {
    _today: today,
    _month_start: from,
    _month_end: to,
  });
  if (error) {
    if (FUNCTION_MISSING_CODES.has(error.code ?? "")) return false;
    throw dbError(error, "Could not load your day.");
  }
  const home = data as HomeBootstrap | null;
  if (!home || home.employee_id !== employeeId) return false;
  const own = queryClient.getQueryState(homeBootstrapKey(employeeId, today));
  if (own?.isInvalidated) return false;

  const yesterday = addDaysIso(today, -1);
  const todaySessions = home.sessions.filter((s) => s.date === today);
  const yesterdaySessions = home.sessions.filter((s) => s.date === yesterday);
  const sessionIds = new Set(todaySessions.map((s) => s.id));
  const seed = (key: readonly unknown[], value: unknown) => {
    if (queryClient.getQueryData(key) === undefined) {
      queryClient.setQueryData(key, value);
    }
  };

  seed(codesQuery.queryKey, home.codes);
  seed(monthEntriesQuery(month, employeeId).queryKey, home.entries);
  seed(myRequestsQuery(employeeId).queryKey, mapRequests(home.requests));
  seed(
    ownLeaveBalancesQuery(employeeId).queryKey,
    scopeLeaveBalancesToEmployee(home.balances, employeeId),
  );
  seed(ownCompOffCreditsQuery(employeeId).queryKey, home.comp_off);
  seed(myWorkSessionsQuery(today, employeeId).queryKey, todaySessions);
  seed(myWorkSessionsQuery(yesterday, employeeId).queryKey, yesterdaySessions);
  seed(shiftSettingsQuery.queryKey, toShiftSettings(home.shift_settings));
  if (todaySessions.length > 0) {
    const ids = [...sessionIds];
    seed(
      workBreaksQuery(today, ids).queryKey,
      home.breaks.filter((b) => sessionIds.has(b.session_id)),
    );
  }
  return true;
}

/**
 * Query options for the bootstrap. The result is a boolean: true when it seeded the cache.
 * Keyed by employee and day, so a new day or a different viewer runs it again.
 */
export function homeBootstrapQuery(
  queryClient: QueryClient,
  employeeId: string,
  today: string,
) {
  return queryOptions({
    queryKey: homeBootstrapKey(employeeId, today),
    queryFn: () =>
      loadHomeBootstrap(
        // The function is not in the generated database types yet (migration 0156).
        supabase as unknown as HomeBootstrapClient,
        queryClient,
        employeeId,
        today,
      ),
    staleTime: Infinity,
    retry: false,
  });
}
