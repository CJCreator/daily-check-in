/**
 * WP 6.1 HR reports. Rows are fetched with the caller's own Supabase client so row-level security
 * applies, after `reports.hr` is confirmed at org scope. The calculations live in ./hr-reports.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import { fetchAll } from "@/lib/fetch-all";
import {
  attendanceExceptions,
  attritionReport,
  headcountReport,
  leaveUtilization,
  monthBounds,
  movementReport,
  type HrAttendanceEntryRow,
  type HrEmployeeRow,
  type HrReportsBundle,
} from "@/lib/hr-reports";
import { getTodayInIst } from "@/lib/timezone";
import type { WeekOffRuleRow } from "@/lib/week-off";
import { dbError } from "@/lib/user-message";

export const HR_REPORTS_DENIED = "Only HR can view HR reports.";

export function parseReportMonth(input: unknown): { month: string } {
  const month = String((input as { month?: unknown } | null)?.month ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error("Month must be in YYYY-MM form.");
  }
  return { month };
}

export const getHrReportsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(parseReportMonth)
  .handler(async ({ data, context }): Promise<HrReportsBundle> => {
    const db = context.supabase;
    await requireOrgPermission(db, "reports.hr", HR_REPORTS_DENIED);

    const { month } = data;
    const { start, end } = monthBounds(month);
    const year = Number(month.slice(0, 4));

    const employees = await fetchAll<HrEmployeeRow>((from, to) =>
      db
        .from("employees")
        .select(
          "id, name, employee_code, team_id, location_id, classification, offboarding_status, join_date, last_working_day, exit_date",
        )
        .is("deleted_at", null)
        .order("id")
        .range(from, to),
    );

    const [teamsRes, codesRes, holidaysRes, rulesRes] = await Promise.all([
      db.from("teams").select("id, name"),
      db
        .from("attendance_codes")
        .select("id, short_code, label, day_weight, payroll_treatment"),
      db
        .from("company_holidays")
        .select("date, is_optional, location_id")
        .gte("date", start)
        .lte("date", end),
      db
        .from("salary_rules")
        .select("team_id, week_off_pattern, custom_week_off_days"),
    ]);
    for (const r of [teamsRes, codesRes, holidaysRes, rulesRes]) {
      if (r.error) throw dbError(r.error, "Could not load salary rules.");
    }
    const teams = teamsRes.data ?? [];
    const codes = codesRes.data ?? [];
    const codeById = new Map(codes.map((c) => [c.id, c]));

    const [requests, balances, entryRows, sessions] = await Promise.all([
      fetchAll((from, to) =>
        db
          .from("leave_requests")
          .select("employee_id, code_id, date, status")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("leave_balances")
          .select(
            "employee_id, code_id, year, accrued_days, carried_forward_days, used_days",
          )
          .eq("year", year)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("attendance_entries")
          .select("employee_id, date, code_id, approval_state")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("work_sessions")
          .select("employee_id, date, check_in_at, check_out_at")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
    ]);

    const entries: HrAttendanceEntryRow[] = entryRows.map((e) => ({
      employee_id: e.employee_id,
      date: e.date,
      approval_state: e.approval_state,
      short_code: codeById.get(e.code_id)?.short_code ?? "",
      payroll_treatment: codeById.get(e.code_id)?.payroll_treatment ?? null,
    }));

    const weekOffRules: WeekOffRuleRow[] = (rulesRes.data ?? []).map((r) => ({
      team_id: r.team_id ?? null,
      week_off_pattern: r.week_off_pattern ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
    }));

    return {
      month,
      headcount: headcountReport(month, employees, teams),
      movement: movementReport(month, employees, teams),
      attrition: attritionReport(month, employees),
      leave: leaveUtilization(
        month,
        employees,
        teams,
        codes,
        requests,
        balances,
      ),
      attendance: attendanceExceptions({
        month,
        asOf: getTodayInIst(),
        employees,
        teams,
        entries,
        sessions,
        holidays: holidaysRes.data ?? [],
        weekOffRules,
      }),
    };
  });
