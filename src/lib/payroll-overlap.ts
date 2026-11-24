/** Pure helpers for spotting payroll runs / payslips that would pay the same days twice. */

export type RunLike = {
  id: string;
  period_start: string;
  period_end: string;
  team_id: string | null;
  status: string;
};

export type PayslipLike = {
  payroll_run_id?: string | null;
  employee_id: string;
  employee_name?: string | null;
  period_start: string;
  period_end: string;
};

export type PayPeriodConflict = {
  otherRunId: string;
  otherStatus: string;
  otherTeamId: string | null;
  otherStart: string;
  otherEnd: string;
  /** Employees paid in both runs for overlapping days. Empty = whole-run scope clash. */
  employees: { id: string; name: string }[];
};

export function datesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** A company-wide run (team_id null) covers every team. */
export function scopesOverlap(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

export function findPayPeriodConflicts(
  run: RunLike,
  allRuns: RunLike[],
  payslips: PayslipLike[],
): PayPeriodConflict[] {
  const mine = payslips.filter((p) => p.payroll_run_id === run.id);
  const conflicts: PayPeriodConflict[] = [];

  for (const other of allRuns) {
    if (other.id === run.id) continue;
    if (
      !datesOverlap(
        run.period_start,
        run.period_end,
        other.period_start,
        other.period_end,
      )
    )
      continue;

    const theirs = payslips.filter((p) => p.payroll_run_id === other.id);
    const clashing = new Map<string, string>();
    for (const m of mine) {
      for (const t of theirs) {
        if (
          m.employee_id === t.employee_id &&
          datesOverlap(
            m.period_start,
            m.period_end,
            t.period_start,
            t.period_end,
          )
        ) {
          clashing.set(
            m.employee_id,
            m.employee_name ?? t.employee_name ?? "Employee",
          );
        }
      }
    }

    if (clashing.size > 0 || scopesOverlap(run.team_id, other.team_id)) {
      conflicts.push({
        otherRunId: other.id,
        otherStatus: other.status,
        otherTeamId: other.team_id,
        otherStart: other.period_start,
        otherEnd: other.period_end,
        employees: [...clashing].map(([id, name]) => ({ id, name })),
      });
    }
  }
  return conflicts;
}

export function describeConflicts(conflicts: PayPeriodConflict[]): string {
  const names = [
    ...new Set(conflicts.flatMap((c) => c.employees.map((e) => e.name))),
  ];
  const runs = conflicts
    .map((c) => `${c.otherStatus} run ${c.otherStart} to ${c.otherEnd}`)
    .join("; ");
  return names.length
    ? `These employees are already paid for overlapping dates in another run (${runs}): ${names.join(", ")}. Remove the duplicate run first.`
    : `Another payroll run covers the same people and dates (${runs}). Remove the duplicate run first.`;
}
