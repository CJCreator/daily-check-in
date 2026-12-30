import { collectInChunks, inChunks } from "@/lib/in-chunks";
import { fetchAll } from "@/lib/fetch-all";
import { isArchivedStatus } from "@/lib/fnf";
import { currentServiceStartDate } from "@/lib/onboarding.server";
import { formatDateIst } from "@/lib/format";
import { isWeekOff, ruleFor, type RuleSnapshot } from "@/lib/payroll";
import { holidayDatesForEmployee } from "@/lib/holidays";
import { getTodayInIst } from "@/lib/timezone";
import type { Tables } from "@/integrations/supabase/types";
import { dbError } from "@/lib/server-utils.server";

/**
 * One definition of "this payroll run is blocked": leave requests still showing
 * as applied inside the period for the run's employees, minus explicit overrides,
 * cancellations of approved leave nobody has decided, and missing salaries.
 * People with no approved attendance at all hold finalizing only (`noAttendanceHolds`).
 */

type Db = any;

type ScopedEmployee = {
  id: string;
  name: string;
  team_id: string | null;
  location_id?: string | null;
  join_date: string;
  /** Set on rehire (0130): pay starts here, not at join_date. */
  service_start_date?: string | null;
  exit_date: string | null;
  active: boolean;
  base_salary: number | null;
  pan: string | null;
  uan: string | null;
  esi_number: string | null;
  is_pf_eligible: boolean;
  pf_capped: boolean;
  is_esi_eligible: boolean;
  monthly_tds: number;
  offboarding_status?: string | null;
  last_working_day?: string | null;
  gender?: string | null;
};

export async function scopeEmployees(
  db: Db,
  teamId: string | null,
  periodStart?: string,
  periodEnd?: string,
): Promise<ScopedEmployee[]> {
  // Every column, so this also works before 0130 adds service_start_date.
  const employees = await fetchAll<Tables<"employees">>((from, to) => {
    let q = db.from("employees").select("*");

    if (periodEnd) {
      q = q.lte("join_date", periodEnd);
    }

    if (periodStart) {
      q = q.or(`active.eq.true,exit_date.gte.${periodStart}`);
    } else {
      q = q.eq("active", true);
    }

    if (teamId) q = q.eq("team_id", teamId);
    return q.order("name").order("id", { ascending: true }).range(from, to);
  }).catch(() => {
    throw new Error("Could not load the employees.");
  });

  // Exclude leavers whose CURRENT exit is already settled. A settlement counts only when it is for
  // the employee's current last_working_day: a rehired person (last_working_day cleared on rehire,
  // 0130) keeps an old settled settlement from the earlier stint and must still be paid.
  const settledExitKeys = new Set<string>();
  const settledFnf = await fetchAll<{
    employee_id: string | null;
    last_working_day: string | null;
  }>((from, to) =>
    db
      .from("fnf_settlements")
      .select("employee_id, last_working_day")
      .eq("status", "settled")
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(() => {
    throw new Error("Could not load the settlements.");
  });
  for (const s of settledFnf) {
    if (s.employee_id && s.last_working_day)
      settledExitKeys.add(`${s.employee_id}|${s.last_working_day}`);
  }

  const filtered = employees.filter((emp) => {
    if (isArchivedStatus(emp.offboarding_status)) return false;
    if (
      emp.last_working_day &&
      settledExitKeys.has(`${emp.id}|${emp.last_working_day}`)
    )
      return false;
    const serviceStart = currentServiceStartDate(emp);
    if (periodEnd && serviceStart && serviceStart > periodEnd) return false;
    if (periodStart) {
      if (emp.last_working_day && emp.last_working_day < periodStart)
        return false;
      if (emp.exit_date && emp.exit_date < periodStart) return false;
    }
    return true;
  });

  return filtered as ScopedEmployee[];
}

export type RunBlocker = {
  id: string;
  employee_id: string;
  employee_name: string;
  date: string;
  code_id: string;
  kind:
    | "pending_leave"
    | "pending_cancellation"
    | "missing_salary"
    | "no_attendance";
  reason: string;
  suggestedAction?:
    | "override_and_proceed"
    | "contact_employee"
    | "contact_manager"
    | "must_resolve_first";
  suggestedActionLabel?: string;
};

/**
 * Fixed, deterministic next step per blocker kind. No scoring, no AI.
 * pending_leave has no approver or submission date loaded in this query, so it
 * uses the generic waiting label.
 */
function nextStepFor(kind: RunBlocker["kind"]): {
  action: NonNullable<RunBlocker["suggestedAction"]>;
  label: string;
} {
  if (kind === "missing_salary") {
    return {
      action: "must_resolve_first",
      label: "Set the salary or record zero pay before finalizing.",
    };
  }
  if (kind === "no_attendance") {
    return {
      action: "must_resolve_first",
      label:
        "Get the attendance approved, or confirm no salary before finalizing.",
    };
  }
  if (kind === "pending_cancellation") {
    return {
      action: "must_resolve_first",
      label: "Approve or reject the cancellation in Approvals.",
    };
  }
  return {
    action: "contact_manager",
    label: "Waiting on the approver.",
  };
}

type WaitingCancellation = {
  id: string;
  employee_id: string;
  date: string;
  code_id: string;
};

/**
 * Approved leave in the period that the employee asked to cancel and nobody has decided. It can't
 * be approved once payroll is final, so the run waits. There is no override.
 */
export async function waitingCancellations(
  db: Db,
  employeeIds: string[],
  periodStart: string,
  periodEnd: string,
): Promise<WaitingCancellation[]> {
  const { data, error } = await inChunks(employeeIds, (chunk) =>
    db
      .from("leave_requests")
      .select("id, employee_id, date, code_id")
      .in("employee_id", chunk)
      .eq("status", "approved")
      .not("cancellation_requested_at", "is", null)
      .gte("date", periodStart)
      .lte("date", periodEnd),
  );
  if (error) throw dbError(error, "Could not load the leave cancellations.");
  return ((data ?? []) as WaitingCancellation[]).sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

/** Why finalize is refused, naming who and when. Null when nothing is waiting. */
export function waitingCancellationsError(
  waiting: WaitingCancellation[],
  nameById: Map<string, string>,
): string | null {
  const [first, ...rest] = waiting;
  if (!first) return null;
  const name = nameById.get(first.employee_id) ?? "An employee";
  const more = rest.length ? ` (and ${rest.length} more)` : "";
  return `${name} asked to cancel approved leave on ${formatDateIst(first.date)} and it is still waiting${more}. Approve or reject it in Approvals, then finalize.`;
}

export async function runBlockers(
  db: Db,
  run: Pick<
    Tables<"payroll_runs">,
    "id" | "team_id" | "period_start" | "period_end"
  >,
  preloadedEmployees?: ScopedEmployee[],
): Promise<RunBlocker[]> {
  const employees =
    preloadedEmployees ??
    (await scopeEmployees(db, run.team_id, run.period_start, run.period_end));
  const ids = employees.map((e) => e.id);
  if (ids.length === 0) return [];

  const { data: requests, error: requestsErr } = await inChunks(ids, (chunk) =>
    db
      .from("leave_requests")
      .select("id, employee_id, date, code_id, visible_status, status")
      .in("employee_id", chunk)
      .eq("visible_status", "applied")
      .gte("date", run.period_start)
      .lte("date", run.period_end),
  );
  if (requestsErr)
    throw dbError(requestsErr, "Could not load the leave requests.");

  const { data: overrides, error: overridesErr } = await db
    .from("payroll_run_overrides")
    .select("leave_request_id, employee_id, kind")
    .eq("payroll_run_id", run.id);
  if (overridesErr)
    throw dbError(overridesErr, "Could not load the run overrides.");

  const overriddenLeaves = new Set(
    ((overrides ?? []) as Tables<"payroll_run_overrides">[])
      .map((o) => o.leave_request_id as string)
      .filter(Boolean),
  );
  const overriddenSalaries = new Set(
    ((overrides ?? []) as Tables<"payroll_run_overrides">[])
      // Confirming that someone had no attendance does not waive a missing salary.
      .filter(
        (o) =>
          o.kind === "missing_salary" ||
          (o.employee_id && !o.leave_request_id && o.kind !== "no_attendance"),
      )
      .map((o) => o.employee_id as string)
      .filter(Boolean),
  );

  const waiting = await waitingCancellations(
    db,
    ids,
    run.period_start,
    run.period_end,
  );

  const nameById = new Map(employees.map((e) => [e.id, e.name]));
  const blockers: RunBlocker[] = [];
  const toStep = (kind: RunBlocker["kind"]) => {
    const step = nextStepFor(kind);
    return { suggestedAction: step.action, suggestedActionLabel: step.label };
  };

  for (const r of (requests ?? []) as Tables<"leave_requests">[]) {
    if (!overriddenLeaves.has(r.id)) {
      blockers.push({
        id: r.id as string,
        employee_id: r.employee_id as string,
        employee_name: nameById.get(r.employee_id) ?? "—",
        date: r.date as string,
        code_id: r.code_id as string,
        kind: "pending_leave",
        reason: "Leave request awaiting approval",
        ...toStep("pending_leave"),
      });
    }
  }

  for (const r of waiting) {
    blockers.push({
      id: r.id,
      employee_id: r.employee_id,
      employee_name: nameById.get(r.employee_id) ?? "—",
      date: r.date,
      code_id: r.code_id,
      kind: "pending_cancellation",
      reason: `Cancellation of leave on ${formatDateIst(r.date)} is waiting`,
      ...toStep("pending_cancellation"),
    });
  }

  for (const e of employees) {
    const salary = Number(e.base_salary ?? 0);
    if (salary <= 0 && !overriddenSalaries.has(e.id)) {
      blockers.push({
        id: `salary-${e.id}`,
        employee_id: e.id,
        employee_name: e.name,
        date: run.period_start,
        code_id: "SALARY",
        kind: "missing_salary",
        reason: "Missing base salary (must be configured or overridden by HR)",
        ...toStep("missing_salary"),
      });
    }
  }

  return blockers;
}

/**
 * People with at least one working day in their part of the period and no approved attendance in
 * it. Finalizing waits until HR confirms each one; calculating does not. Nobody is listed while
 * the period is still running, as their attendance may yet arrive.
 */
export async function noAttendanceHolds(
  db: Db,
  run: Pick<
    Tables<"payroll_runs">,
    "id" | "team_id" | "period_start" | "period_end"
  > & { rule_snapshot?: unknown },
  preloadedEmployees?: ScopedEmployee[],
): Promise<RunBlocker[]> {
  if (run.period_end >= getTodayInIst()) return [];
  const employees =
    preloadedEmployees ??
    (await scopeEmployees(db, run.team_id, run.period_start, run.period_end));
  const ids = employees.map((e) => e.id);
  if (ids.length === 0) return [];

  const { data: overrides, error: overridesErr } = await db
    .from("payroll_run_overrides")
    .select("leave_request_id, employee_id, kind")
    .eq("payroll_run_id", run.id);
  if (overridesErr)
    throw dbError(overridesErr, "Could not load the run overrides.");
  // Confirmed already, or HR has recorded zero salary for them.
  const settled = new Set(
    ((overrides ?? []) as Tables<"payroll_run_overrides">[])
      .filter((o) => o.employee_id && !o.leave_request_id)
      .map((o) => o.employee_id),
  );

  const { data: holidays, error: holidaysErr } = await db
    .from("company_holidays")
    .select("date, location_id")
    .eq("is_optional", false)
    .gte("date", run.period_start)
    .lte("date", run.period_end);
  if (holidaysErr)
    throw dbError(holidaysErr, "Could not load the company holidays.");

  type Entry = { employee_id: string; date: string; approval_state: string };
  const entries = await collectInChunks(ids, (chunk) =>
    fetchAll<Entry>((from, to) =>
      db
        .from("attendance_entries")
        .select("employee_id, date, approval_state")
        .in("employee_id", chunk)
        .gte("date", run.period_start)
        .lte("date", run.period_end)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ).catch(() => {
    throw new Error("Could not load the attendance entries.");
  });
  const byEmployee = new Map<string, Entry[]>();
  for (const entry of entries) {
    const list = byEmployee.get(entry.employee_id);
    if (list) list.push(entry);
    else byEmployee.set(entry.employee_id, [entry]);
  }

  const periodDates: string[] = [];
  const day = new Date(`${run.period_start}T00:00:00Z`);
  while (day.toISOString().slice(0, 10) <= run.period_end) {
    periodDates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }

  const holds: RunBlocker[] = [];
  for (const e of employees) {
    if (settled.has(e.id)) continue;
    const serviceStart = currentServiceStartDate(e);
    const start =
      serviceStart && serviceStart > run.period_start
        ? serviceStart
        : run.period_start;
    const end =
      e.exit_date && e.exit_date < run.period_end
        ? e.exit_date
        : run.period_end;
    const rule = ruleFor(
      (run.rule_snapshot ?? null) as RuleSnapshot | null,
      e.team_id,
    );
    const holidayDates = holidayDatesForEmployee(holidays ?? [], e.location_id);
    const hasWorkingDay = periodDates.some(
      (d) =>
        d >= start &&
        d <= end &&
        !holidayDates.has(d) &&
        !isWeekOff(d, rule.week_off_pattern, rule.custom_week_off_days),
    );
    if (!hasWorkingDay) continue;
    const own = (byEmployee.get(e.id) ?? []).filter(
      (a) => a.date >= start && a.date <= end,
    );
    if (own.some((a) => a.approval_state === "approved")) continue;
    const step = nextStepFor("no_attendance");
    holds.push({
      id: `attendance-${e.id}`,
      employee_id: e.id,
      employee_name: e.name,
      date: start,
      code_id: "ATTENDANCE",
      kind: "no_attendance",
      reason: own.some((a) => a.approval_state === "applied")
        ? "Attendance is still waiting for approval"
        : "No approved attendance in this period",
      suggestedAction: step.action,
      suggestedActionLabel: step.label,
    });
  }
  return holds;
}

/** Why finalize is refused, naming who. Null when nobody is held. */
export function noAttendanceError(holds: RunBlocker[]): string | null {
  const [first, ...rest] = holds;
  if (!first) return null;
  const more = rest.length ? ` (and ${rest.length} more)` : "";
  const waiting =
    first.reason === "Attendance is still waiting for approval"
      ? " Some is waiting for approval."
      : "";
  return `${first.employee_name} has no approved attendance in this period${more}.${waiting} Get it approved and recalculate, or choose "Confirm no salary".`;
}
