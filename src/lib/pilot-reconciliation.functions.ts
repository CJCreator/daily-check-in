/**
 * Phase 7 pilot reconciliation. Read only: loads one payroll run's payslips and the data used to
 * explain differences, with the caller's own Supabase client so row-level security applies, after
 * `payroll.run` is confirmed at org scope. The comparison itself runs in ./pilot-reconciliation.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import { fetchAll } from "@/lib/fetch-all";
import type {
  ReconContext,
  ReconEmployee,
  ReconPayslip,
  ReconRun,
} from "@/lib/pilot-reconciliation";
import { getTodayInIst } from "@/lib/timezone";
import type { WeekOffRuleRow } from "@/lib/week-off";
import { dbError } from "@/lib/user-message";

export const PILOT_RECONCILIATION_DENIED =
  "Only HR with payroll access can reconcile a payroll run.";

export type PilotReconciliationBundle = {
  run: ReconRun & { id: string; status: string };
  payslips: ReconPayslip[];
  employees: ReconEmployee[];
  ctx: ReconContext;
};

export function parseRunId(input: unknown): { runId: string } {
  const runId = String((input as { runId?: unknown } | null)?.runId ?? "");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      runId,
    )
  ) {
    throw new Error("Choose a payroll run.");
  }
  return { runId };
}

export const getPilotReconciliationFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(parseRunId)
  .handler(async ({ data, context }): Promise<PilotReconciliationBundle> => {
    const db = context.supabase;
    await requireOrgPermission(db, "payroll.run", PILOT_RECONCILIATION_DENIED);

    const runRes = await db
      .from("payroll_runs")
      .select("id, status, period_start, period_end, team_id")
      .eq("id", data.runId)
      .maybeSingle();
    if (runRes.error)
      throw dbError(runRes.error, "Could not load payroll runs.");
    if (!runRes.data) throw new Error("That payroll run was not found.");
    const run = runRes.data;
    const { period_start: start, period_end: end } = run;

    const [slips, employees, entries, sessions, leave] = await Promise.all([
      fetchAll<ReconPayslip>((from, to) =>
        db
          .from("payslips")
          .select(
            "employee_id, employee_name, payable_days, loss_of_pay_days, net_pay",
          )
          .eq("payroll_run_id", run.id)
          .order("id")
          .range(from, to),
      ),
      fetchAll<ReconEmployee>((from, to) =>
        db
          .from("employees")
          .select(
            "id, name, employee_code, email, team_id, location_id, join_date, last_working_day, exit_date, deleted_at, is_archived",
          )
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("attendance_entries")
          .select("employee_id, date, approval_state")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("work_sessions")
          .select("employee_id, date")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        db
          .from("leave_requests")
          .select("employee_id, code_id, date")
          .eq("status", "approved")
          .gte("date", start)
          .lte("date", end)
          .order("id")
          .range(from, to),
      ),
    ]);

    const [codesRes, holidaysRes, rulesRes, overridesRes] = await Promise.all([
      db.from("attendance_codes").select("id, payroll_treatment"),
      db
        .from("company_holidays")
        .select("date, is_optional, location_id")
        .gte("date", start)
        .lte("date", end),
      db
        .from("salary_rules")
        .select("team_id, week_off_pattern, custom_week_off_days"),
      db
        .from("payroll_run_overrides")
        .select("employee_id, kind")
        .eq("payroll_run_id", run.id),
    ]);
    for (const r of [codesRes, holidaysRes, rulesRes, overridesRes]) {
      if (r.error)
        throw dbError(r.error, "Could not load payroll run overrides.");
    }
    const unpaidCodes = new Set(
      (codesRes.data ?? [])
        .filter((c) => c.payroll_treatment === "unpaid_loss_of_pay")
        .map((c) => c.id),
    );

    const weekOffRules: WeekOffRuleRow[] = (rulesRes.data ?? []).map((r) => ({
      team_id: r.team_id ?? null,
      week_off_pattern: r.week_off_pattern ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
    }));

    const markedDays = [
      ...entries
        .filter(
          (e) =>
            e.approval_state !== "rejected" && e.approval_state !== "withdrawn",
        )
        .map((e) => ({ employee_id: e.employee_id, date: e.date })),
      ...sessions.map((s) => ({ employee_id: s.employee_id, date: s.date })),
    ];

    return {
      run: {
        id: run.id,
        status: run.status,
        period_start: start,
        period_end: end,
        team_id: run.team_id,
      },
      payslips: slips,
      employees,
      ctx: {
        asOf: getTodayInIst(),
        holidays: (holidaysRes.data ?? []).map((h) => ({
          date: h.date,
          is_optional: h.is_optional,
          location_id: h.location_id,
        })),
        weekOffRules,
        leaveWithoutPay: leave
          .filter((l) => unpaidCodes.has(l.code_id))
          .map((l) => ({ employee_id: l.employee_id, date: l.date })),
        markedDays,
        overrides: overridesRes.data ?? [],
      },
    };
  });
