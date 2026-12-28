import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { AttendanceCode, AttendanceEntry } from "@/lib/attendance";
import type { ChainStage, LeaveRequest, RequestEvent } from "@/lib/approval";
import { fetchAll } from "@/lib/fetch-all";
import { monthRange } from "@/lib/month";
import { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";
import { dbError } from "@/lib/user-message";

export const codesQuery = queryOptions({
  queryKey: queryKeys.codes(),
  queryFn: async (): Promise<AttendanceCode[]> => {
    const { data, error } = await supabase
      .from("attendance_codes")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw dbError(error, "Could not load attendance codes.");
    return (data ?? []) as AttendanceCode[];
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export function monthEntriesQuery(month: string, employeeId?: string | null) {
  const { from, to } = monthRange(month);
  return queryOptions({
    queryKey: queryKeys.entries.month(month, employeeId),
    queryFn: async (): Promise<AttendanceEntry[]> => {
      // F35: a month of entries across every employee can exceed
      // PostgREST's 1,000-row default cap; page through with fetchAll so
      // the Report/Mark grids never silently truncate.
      return fetchAll<AttendanceEntry>((rangeFrom, rangeTo) => {
        let q = supabase
          .from("attendance_entries")
          .select(
            "id, employee_id, date, code_id, slot, note, approval_state, leave_request_id, created_by",
          )
          .gte("date", from)
          .lte("date", to)
          .order("date", { ascending: true })
          .order("employee_id", { ascending: true })
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        if (employeeId) q = q.eq("employee_id", employeeId);
        return q as unknown as PromiseLike<{
          data: AttendanceEntry[] | null;
          error: { message: string } | null;
        }>;
      });
    },
  });
}

/** Every visible entry for one day — used by the role home screens. */
export function dayEntriesQuery(date: string) {
  return queryOptions({
    queryKey: queryKeys.entries.day(date),
    queryFn: async (): Promise<AttendanceEntry[]> => {
      // F35: paginate — a large org's single-day entries can also exceed
      // the 1,000-row cap.
      return fetchAll<AttendanceEntry>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("attendance_entries")
          .select(
            "id, employee_id, date, code_id, slot, note, approval_state, leave_request_id",
          )
          .eq("date", date)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: AttendanceEntry[] | null;
          error: { message: string } | null;
        }>;
      });
    },
  });
}

/**
 * Entry count per attendance code, for the codes admin screen.
 * Counted with one `head` request per code (count-only, no rows on the wire).
 */
export function codeUsageQuery(codeIds: string[]) {
  const sortedIds = [...codeIds].sort();
  return queryOptions({
    queryKey: queryKeys.codeUsage(codeIds),
    enabled: sortedIds.length > 0,
    queryFn: async (): Promise<Record<string, number>> => {
      const rows = await Promise.all(
        sortedIds.map(async (id) => {
          const { count, error } = await supabase
            .from("attendance_entries")
            .select("id", { count: "exact", head: true })
            .eq("code_id", id);
          if (error) throw dbError(error, "Could not load attendance entry.");
          return [id, count ?? 0] as const;
        }),
      );
      return Object.fromEntries(rows);
    },
  });
}

type PolicyWarningThresholdRule = {
  code_id: string;
  team_id: string | null;
  policy_warning_threshold: number | null;
};

export const policyWarningThresholdsQuery = queryOptions({
  queryKey: queryKeys.policyWarningThresholds(),
  queryFn: async (): Promise<PolicyWarningThresholdRule[]> => {
    const { data, error } = await supabase
      .from("leave_rules")
      .select("code_id, team_id, policy_warning_threshold")
      .not("policy_warning_threshold", "is", null);
    if (error) throw dbError(error, "Could not load leave rules.");
    return (data ?? []) as PolicyWarningThresholdRule[];
  },
});

/** An approval_chains row as selected by chainsQuery, with its embedded stages. */
type ChainRow = {
  id: string;
  code_id: string;
  team_id: string | null;
  approval_chain_stages?: ChainStage[] | null;
};

type ChainWithStages = {
  id: string;
  code_id: string;
  team_id: string | null;
  stages: ChainStage[];
};

export const chainsQuery = queryOptions({
  queryKey: queryKeys.chains(),
  queryFn: async (): Promise<ChainWithStages[]> => {
    const { data, error } = await supabase
      .from("approval_chains")
      .select(
        "id, code_id, team_id, approval_chain_stages(id, stage_order, approver_role, timeout_days)",
      );
    if (error) throw dbError(error, "Could not load approval chains.");
    return ((data ?? []) as ChainRow[]).map((row) => ({
      id: row.id,
      code_id: row.code_id,
      team_id: row.team_id ?? null,
      stages: (row.approval_chain_stages ?? [])
        .slice()
        .sort((a, b) => a.stage_order - b.stage_order),
    }));
  },
});

export type RequestWithEvents = LeaveRequest & { events: RequestEvent[] };

/** A leave_requests row as selected by REQUEST_SELECT, with its embedded events. */
type RequestRow = LeaveRequest & {
  leave_request_events?: RequestEvent[] | null;
};

function mapRequests(rows: RequestRow[]): RequestWithEvents[] {
  return rows
    .map((row) => ({
      ...(row as LeaveRequest),
      events: (row.leave_request_events ?? [])
        .slice()
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

const REQUEST_SELECT =
  "id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at, created_at, request_kind, cancellation_requested_at, cancellation_requested_by, leave_request_events(id, request_id, stage_order, action, actor_employee_id, actor_role, comment, created_at)";

export function myRequestsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: queryKeys.requests.mine(employeeId),
    queryFn: async (): Promise<RequestWithEvents[]> => {
      if (!employeeId) return [];
      // FE-16: page past PostgREST's 1,000-row cap.
      const rows = await fetchAll<RequestRow>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("leave_requests")
          .select(REQUEST_SELECT)
          .eq("employee_id", employeeId)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: RequestRow[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapRequests(rows);
    },
  });
}

/** Every request visible to me (RLS already scopes this to my team / org). */
export const scopedRequestsQuery = queryOptions({
  queryKey: queryKeys.requests.scoped(),
  queryFn: async (): Promise<RequestWithEvents[]> => {
    // F35: page — the number of requests visible to a manager/HR viewer
    // can exceed the 1,000-row cap.
    const rows = await fetchAll<RequestRow>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("leave_requests")
        .select(REQUEST_SELECT)
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: RequestRow[] | null;
        error: { message: string } | null;
      }>;
    });
    return mapRequests(rows);
  },
});

export type LeaveBalance = {
  id: string;
  employee_id: string;
  code_id?: string | null;
  year: number;
  carried_forward_days: number;
  accrued_days: number;
  used_days: number;
  updated_at?: string | null;
};

/** Every employee's balances. HR-only screens (Policies > Leave balances) use this; it relies on RLS. */
export const leaveBalancesQuery = queryOptions({
  queryKey: queryKeys.leaveBalances.all(),
  queryFn: async (): Promise<LeaveBalance[]> => {
    // FE-16: page past PostgREST's 1,000-row cap. Org-wide, so HR can exceed it quickly.
    return fetchAll<LeaveBalance>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("leave_balances")
        .select("*")
        .order("year", { ascending: false })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: LeaveBalance[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

/**
 * Keep only `employeeId`'s rows, one per leave type and year (the most recently updated wins).
 *
 * UIS-03: HR can read every employee's balances, so an unscoped list rendered under "Your leave
 * balance" showed all employees' rows as HR's own, with duplicate React keys per leave type.
 * Pure, so the scoping can be unit-tested without a database.
 */
export function scopeLeaveBalancesToEmployee<
  T extends Pick<LeaveBalance, "employee_id" | "code_id" | "year"> & {
    updated_at?: string | null;
  },
>(rows: readonly T[], employeeId: string | null | undefined): T[] {
  if (!employeeId) return [];
  const byTypeAndYear = new Map<string, T>();
  for (const row of rows) {
    if (row.employee_id !== employeeId) continue;
    const key = `${row.code_id ?? ""}:${row.year}`;
    const existing = byTypeAndYear.get(key);
    if (!existing || (row.updated_at ?? "") > (existing.updated_at ?? "")) {
      byTypeAndYear.set(key, row);
    }
  }
  return [...byTypeAndYear.values()];
}

/**
 * The signed-in user's own balances, one row per leave type and year; `[]` until the employee is
 * known.
 */
export function ownLeaveBalancesQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: queryKeys.leaveBalances.employee(employeeId),
    queryFn: async (): Promise<LeaveBalance[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("leave_balances")
        .select("*")
        .eq("employee_id", employeeId)
        .order("year", { ascending: false });
      if (error) throw dbError(error, "Could not load leave balances.");
      return scopeLeaveBalancesToEmployee(
        (data ?? []) as LeaveBalance[],
        employeeId,
      );
    },
  });
}

/** Same query as `ownLeaveBalancesQuery`; the name screens used before the query modules split. */
export const myLeaveBalancesQuery = ownLeaveBalancesQuery;

export type CompOffCreditRow = {
  id: string;
  employee_id: string;
  code_id: string;
  date: string;
  status: string;
  worked_minutes: number | null;
  expires_on: string | null;
  created_at: string;
};

/** Comp-off credits waiting for HR approval. RLS limits the rows to what the viewer can see. */
export const pendingCompOffCreditsQuery = queryOptions({
  queryKey: queryKeys.compOffCredits.pending(),
  queryFn: async (): Promise<CompOffCreditRow[]> => {
    const { data, error } = await supabase
      .from("comp_off_credits")
      .select(
        "id, employee_id, code_id, date, status, worked_minutes, expires_on, created_at",
      )
      .eq("status", "pending")
      .order("date", { ascending: true });
    if (error) throw dbError(error, "Could not load comp off credits.");
    return (data ?? []) as CompOffCreditRow[];
  },
});

/** Comp-off credits for an individual employee. */
export function ownCompOffCreditsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: queryKeys.compOffCredits.employee(employeeId),
    queryFn: async (): Promise<CompOffCreditRow[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("comp_off_credits")
        .select(
          "id, employee_id, code_id, date, status, worked_minutes, expires_on, created_at",
        )
        .eq("employee_id", employeeId)
        .order("date", { ascending: false });
      if (error) throw dbError(error, "Could not load comp off credits.");
      return (data ?? []) as CompOffCreditRow[];
    },
  });
}

export type CompanyHoliday = {
  id: string;
  name: string;
  date: string;
  is_optional: boolean;
  /** Null: applies to every location. */
  location_id: string | null;
};

/** A company_holidays row as selected by holidaysQuery. */
type HolidayRow = {
  id: string;
  name: string;
  date: string;
  is_optional: boolean | null;
  location_id?: string | null;
};

export const holidaysQuery = queryOptions({
  queryKey: queryKeys.holidays(),
  queryFn: async (): Promise<CompanyHoliday[]> => {
    const { data, error } = await supabase
      .from("company_holidays")
      .select("id, name, date, is_optional, location_id")
      .order("date", { ascending: true });
    if (error) throw dbError(error, "Could not load company holidays.");
    return ((data ?? []) as HolidayRow[]).map((h) => ({
      id: h.id,
      name: h.name,
      date: h.date,
      is_optional: Boolean(h.is_optional),
      location_id: (h.location_id ?? null) as string | null,
    }));
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});
