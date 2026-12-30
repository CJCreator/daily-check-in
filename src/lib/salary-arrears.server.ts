/**
 * What the pay engine needs to price an already-paid month again, gathered the way a payroll run
 * gathers it, so backdated arrears come from the engine and not from a formula of their own.
 */
import {
  buildCodeTreatmentsSnapshot,
  isWeekOff,
  ruleFor,
  type RuleSnapshot,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import {
  holidayDatesForEmployee,
  payrollCalendarForEmployee,
} from "@/lib/holidays";
import {
  datedAttendanceForEmployee,
  leaveAvailableForEmployee,
  loadLeavePools,
} from "@/lib/payroll-inputs.server";
import { isOneTimeLinesTableMissing } from "@/lib/payroll-lines.server";
import { dbError } from "@/lib/user-message";
import { getTodayInIst } from "@/lib/timezone";
import type { ArrearsEngineInput } from "@/lib/employee.functions";

export type PaidMonth = {
  id: string;
  period_start: string;
  period_end: string;
  rule_snapshot: unknown;
  calculated_at: string | null;
  overtimeHours: number;
};

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= end; ms += 86_400_000)
    out.push(new Date(ms).toISOString().slice(0, 10));
  return out;
}

export async function loadArrearsInputs(
  db: any,
  employeeId: string,
  runs: readonly PaidMonth[],
): Promise<Map<string, ArrearsEngineInput>> {
  const out = new Map<string, ArrearsEngineInput>();
  if (runs.length === 0) return out;

  const { data: employee, error: employeeError } = await db
    .from("employees")
    .select("team_id, location_id, join_date, exit_date")
    .eq("id", employeeId)
    .maybeSingle();
  if (employeeError)
    throw dbError(employeeError, "Could not load the employee.");
  if (!employee) throw new Error("Employee not found.");

  const { data: codes, error: codesError } = await db
    .from("attendance_codes")
    .select("id, short_code, payroll_treatment, day_weight");
  if (codesError) throw dbError(codesError, "Could not load attendance codes.");
  const codeTreatmentMap: CodeTreatmentMap = {};
  for (const c of buildCodeTreatmentsSnapshot(codes ?? []))
    codeTreatmentMap[c.shortCode] = {
      treatment: c.treatment as PayrollTreatment,
      ...(c.weight != null ? { weight: c.weight } : {}),
    };
  const shortById = new Map<string, string>(
    (codes ?? []).map((c: any) => [c.id, c.short_code]),
  );

  for (const run of runs) {
    const { period_start, period_end } = run;
    const { data: entries, error: entriesError } = await db
      .from("attendance_entries")
      .select("employee_id, date, code_id, approval_state, slot")
      .eq("employee_id", employeeId)
      .gte("date", period_start)
      .lte("date", period_end);
    if (entriesError)
      throw dbError(entriesError, "Could not load attendance entries.");
    const { data: holidays, error: holidaysError } = await db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", period_start)
      .lte("date", period_end);
    if (holidaysError)
      throw dbError(holidaysError, "Could not load company holidays.");

    const approved = (entries ?? []).filter(
      (e: any) => e.approval_state === "approved" && shortById.has(e.code_id),
    );
    const rule = ruleFor(
      (run.rule_snapshot ?? null) as RuleSnapshot | null,
      employee.team_id ?? null,
    );
    const periodDates = datesBetween(period_start, period_end);
    const start =
      employee.join_date > period_start ? employee.join_date : period_start;
    const end =
      employee.exit_date && employee.exit_date < period_end
        ? employee.exit_date
        : period_end;
    // The run counted no day after the one it was calculated on.
    const calculatedOn = run.calculated_at
      ? new Date(run.calculated_at).toLocaleDateString("en-CA", {
          timeZone: "Asia/Kolkata",
        })
      : getTodayInIst();
    const countUntil = end < calculatedOn ? end : calculatedOn;
    const markedDates = new Set<string>(approved.map((e: any) => e.date));
    const holidayDates = holidayDatesForEmployee(
      (holidays ?? []).map((h: any) => ({
        date: h.date as string,
        location_id: (h.location_id ?? null) as string | null,
      })),
      employee.location_id,
    );
    const weekOff = (d: string) =>
      isWeekOff(d, rule.week_off_pattern, rule.custom_week_off_days);
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start,
      countUntil,
      markedDates,
      holidayDates,
      isWeekOff: weekOff,
    });
    const approvedCodes = [
      ...approved.map((e: any) => shortById.get(e.code_id)!),
      ...calendar.implicitCodes,
    ];
    const datedAttendance = datedAttendanceForEmployee({
      employeeId,
      entries: approved,
      shortById,
      holidayDates,
      markedDates,
      periodDates,
      start,
      countUntil,
      isWeekOff: weekOff,
    });
    const poolArgs = {
      codes: codes ?? [],
      codeTreatmentMap,
      year: Number(period_start.slice(0, 4)),
      from: period_start,
      asOf: period_end,
      employeeIds: [employeeId],
    };
    const { pools, shortCodeById } = await loadLeavePools(db, poolArgs);
    const input = {
      rule,
      approvedCodes,
      datedAttendance,
      codeTreatmentMap,
      leaveAvailableByCode: leaveAvailableForEmployee({
        pools,
        employeeId,
        codes: approvedCodes,
        datedAttendance,
        codeTreatmentMap,
        shortCodeById,
      }),
      approvedOtHours: run.overtimeHours,
      scopedDays:
        start > countUntil ? 0 : datesBetween(start, countUntil).length,
      fullPeriod: start === period_start && end === period_end,
      calendarDaysInPeriod: periodDates.length,
      workingDaysInPeriod: calendar.workingDaysInPeriod,
      workingDates: periodDates.filter(
        (d) => d >= start && d <= end && !holidayDates.has(d) && !weekOff(d),
      ),
      scopedPeriod: { start, end: countUntil },
      periodStart: period_start,
      periodEnd: period_end,
    };
    out.set(run.id, input);
  }
  return out;
}

/**
 * Overtime arrears already raised against each run, paid or waiting. A withdrawn revision deletes
 * its lines, so what is here still stands.
 */
export async function loadRaisedOvertime(
  db: any,
  employeeId: string,
  runIds: readonly string[],
  reasonStart: string,
): Promise<Map<string, number>> {
  const raised = new Map<string, number>();
  if (runIds.length === 0) return raised;
  const { data, error } = await db
    .from("payroll_one_time_lines")
    .select("source_run_id, amount, direction, reason")
    .eq("employee_id", employeeId)
    .in("source_run_id", [...runIds]);
  if (error) {
    // Before the one-time earnings table exists there are none; the revision is refused anyway.
    if (isOneTimeLinesTableMissing(error)) return raised;
    throw dbError(error, "Could not load the arrears already raised.");
  }
  for (const line of data ?? []) {
    if (line.direction !== "credit" || !line.reason.startsWith(reasonStart))
      continue;
    raised.set(
      line.source_run_id,
      (raised.get(line.source_run_id) ?? 0) + Number(line.amount),
    );
  }
  return raised;
}
