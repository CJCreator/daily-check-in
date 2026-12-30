import { inChunks } from "@/lib/in-chunks";
import { isArchivedStatus } from "@/lib/fnf";
import { currentServiceStartDate } from "@/lib/onboarding.server";
import type { Tables } from "@/integrations/supabase/types";
import { dbError } from "@/lib/server-utils.server";

/**
 * One definition of "this payroll run is blocked": leave requests still showing
 * as applied inside the period for the run's employees, minus explicit overrides.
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
  const { data, error } = await q.order("name");
  if (error) throw dbError(error, "Could not load the employees.");
  const employees = (data ?? []) as Tables<"employees">[];

  // Exclude leavers whose CURRENT exit is already settled. A settlement counts only when it is for
  // the employee's current last_working_day: a rehired person (last_working_day cleared on rehire,
  // 0130) keeps an old settled settlement from the earlier stint and must still be paid.
  const settledExitKeys = new Set<string>();
  const { data: settledFnf, error: settledFnfErr } = await db
    .from("fnf_settlements")
    .select("employee_id, last_working_day")
    .eq("status", "settled");
  if (settledFnfErr)
    throw dbError(settledFnfErr, "Could not load the settlements.");
  for (const s of (settledFnf ?? []) as Array<{
    employee_id: string | null;
    last_working_day?: string | null;
  }>) {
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
  kind: "pending_leave" | "missing_salary";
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
  return {
    action: "contact_manager",
    label: "Waiting on the approver.",
  };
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
      .filter(
        (o) =>
          o.kind === "missing_salary" || (o.employee_id && !o.leave_request_id),
      )
      .map((o) => o.employee_id as string)
      .filter(Boolean),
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
