/**
 * Payroll Run lifecycle — which actions a run allows at each point, and the
 * fingerprint of everything its payslip numbers depend on.
 */

export type PayrollRunLike = {
  status: string;
  calculated_at?: string | null;
};

type PayrollRunAction =
  | "calculate"
  | "set_deduction"
  | "override_blocker"
  | "finalize"
  | "publish"
  | "delete";

/**
 * Throws the one message the screen should show when the action is not valid
 * for the run's current state. Callers never repeat status checks themselves.
 */
export function assertPayrollRunAction(
  run: PayrollRunLike,
  action: PayrollRunAction,
): void {
  switch (action) {
    case "calculate":
      if (run.status !== "draft")
        throw new Error("Only a draft run can be recalculated.");
      return;
    case "set_deduction":
      if (run.status !== "draft") throw new Error("This run is locked.");
      return;
    case "override_blocker":
      if (run.status !== "draft")
        throw new Error("Only a draft run can be changed.");
      return;
    case "finalize":
      if (run.status !== "draft")
        throw new Error("Only a draft run can be finalized.");
      return;
    case "publish":
      if (run.status !== "finalized")
        throw new Error("Finalize the run before publishing it.");
      return;
    case "delete":
      if (run.status !== "draft")
        throw new Error("Only a draft run can be deleted.");
      return;
  }
}

export function assertPayrollRunCalculated(run: PayrollRunLike): void {
  if (!run.calculated_at)
    throw new Error("Calculate the run before finalizing it.");
}

/**
 * A fingerprint of everything a payslip's numbers are derived from (approved attendance, the
 * statutory/salary fields on each scoped employee, the mandatory-holiday calendar for the period,
 * the configured Payroll Treatment/day-weight of every attendance code, the `leave_rules` table,
 * and when provided the tax fingerprint and salary history). Computed at calculate time and stored
 * on `payroll_runs.input_hash`; finalize recomputes it fresh and refuses to proceed if it no
 * longer matches.
 */
/** The employee fields a payslip depends on; each may be absent on a partial read. */
export type FingerprintEmployee = {
  id: string;
  base_salary?: unknown;
  is_pf_eligible?: unknown;
  pf_capped?: unknown;
  is_esi_eligible?: unknown;
  monthly_tds?: unknown;
  join_date?: unknown;
  service_start_date?: unknown;
  exit_date?: unknown;
  team_id?: unknown;
  location_id?: string | null;
  gender?: string | null;
};

/** Raise when the same inputs can give a different payslip, so earlier drafts are recalculated. */
const CALCULATION_VERSION = 2;

export async function computeInputFingerprint(
  entries: {
    employee_id: string;
    date: string;
    code_id: string;
    approval_state: string;
    updated_at: string;
  }[],
  employees: readonly FingerprintEmployee[],
  holidayDates: string[],
  codeTreatments: {
    id: string;
    short_code?: string | null;
    payroll_treatment: string | null;
    day_weight: number | string | null;
  }[] = [],
  leaveRules: {
    code_id: string;
    team_id: string | null;
    monthly_allowance?: number | string | null;
    annual_quota?: number | string | null;
    max_carry_forward?: number | string | null;
  }[] = [],
  /** Tax declarations and year-to-date totals the run's TDS was computed from. */
  taxFingerprint = "",
  salaryHistory: {
    employee_id: string;
    effective_from: string;
    effective_to?: string | null;
    base_salary: number;
  }[] = [],
): Promise<string> {
  const { createHash } = await import("node:crypto");
  const entryFingerprint = entries
    .map(
      (e) =>
        `${e.employee_id}|${e.date}|${e.code_id}|${e.approval_state}|${e.updated_at}`,
    )
    .sort()
    .join("\n");
  const employeeFingerprint = employees
    .map((e) =>
      [
        e.id,
        e.base_salary,
        e.is_pf_eligible,
        e.pf_capped,
        e.is_esi_eligible,
        e.monthly_tds,
        e.join_date,
        e.exit_date,
        e.team_id,
        // Professional Tax follows the work location's state and, in some states, gender.
        ...(e.location_id ? [`at:${e.location_id}`] : []),
        ...(e.gender ? [`g:${e.gender}`] : []),
        // Only rehired people have one, so other runs keep their fingerprint.
        ...(e.service_start_date ? [`from:${e.service_start_date}`] : []),
      ].join("|"),
    )
    .sort()
    .join("\n");
  const holidayFingerprint = [...holidayDates].sort().join(",");
  const codeTreatmentFingerprint = codeTreatments
    .map((c) => `${c.id}|${c.payroll_treatment ?? ""}|${c.day_weight ?? ""}`)
    .sort()
    .join("\n");
  const leaveRuleFingerprint = leaveRules
    .map(
      (r) =>
        `${r.code_id}|${r.team_id ?? ""}|${r.monthly_allowance ?? ""}|${r.annual_quota ?? ""}|${r.max_carry_forward ?? ""}`,
    )
    .sort()
    .join("\n");

  const hash = createHash("sha256");
  hash.update(`calc:${CALCULATION_VERSION}\u0000`);
  hash.update(entryFingerprint);
  hash.update("\u0000");
  hash.update(employeeFingerprint);
  hash.update("\u0000");
  hash.update(holidayFingerprint);
  hash.update("\u0000");
  hash.update(codeTreatmentFingerprint);
  hash.update("\u0000");
  hash.update(leaveRuleFingerprint);
  // Only mixed in when given, so hashes of older runs without tax data still match.
  if (taxFingerprint) {
    hash.update("\u0000");
    hash.update(taxFingerprint);
  }
  if (salaryHistory && salaryHistory.length > 0) {
    const salaryFingerprint = salaryHistory
      .map(
        (s) =>
          `${s.employee_id}|${s.effective_from}|${s.effective_to ?? ""}|${s.base_salary}`,
      )
      .sort()
      .join("\n");
    hash.update("\u0000");
    hash.update(salaryFingerprint);
  }
  return hash.digest("hex");
}
