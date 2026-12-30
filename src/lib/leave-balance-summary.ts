/** Advisory balance summary only; payroll converts any excess to loss of pay. */

type BalanceRow = {
  employee_id?: string | null;
  code_id?: string | null;
  year: number;
  carried_forward_days: number | string | null;
  accrued_days: number | string | null;
  used_days: number | string | null;
};

type LeaveCode = { id: string; short_code: string; label?: string | null };

export type LeaveBalanceLine = {
  codeId: string;
  label: string;
  daysLeft: number;
  overBy: number;
  state: "available" | "used_up" | "over";
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summarizeLeaveBalances(
  balances: BalanceRow[],
  codes: LeaveCode[],
  year: number,
): LeaveBalanceLine[] {
  const byId = new Map(codes.map((c) => [c.id, c]));
  const lines: LeaveBalanceLine[] = [];
  for (const row of balances) {
    if (row.year !== year || !row.code_id) continue;
    const code = byId.get(row.code_id);
    if (!code) continue;
    const net =
      Number(row.carried_forward_days ?? 0) +
      Number(row.accrued_days ?? 0) -
      Number(row.used_days ?? 0);
    const daysLeft = round1(Math.max(0, net));
    const overBy = round1(Math.max(0, -net));
    lines.push({
      codeId: code.id,
      label: code.label?.trim() ? code.label : code.short_code,
      daysLeft,
      overBy,
      state: overBy > 0 ? "over" : daysLeft === 0 ? "used_up" : "available",
    });
  }
  return lines.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Viewer's own net days for one code/year. Filters by employee id because HR
 * can read everyone's balances under RLS. Negative means over-drawn.
 */
export function ownLeaveBalanceDays(
  balances: BalanceRow[],
  employeeId: string,
  codeId: string,
  year: number,
): number {
  const row = balances.find(
    (b) =>
      b.employee_id === employeeId && b.code_id === codeId && b.year === year,
  );
  if (!row) return 0;
  return (
    Number(row.carried_forward_days ?? 0) +
    Number(row.accrued_days ?? 0) -
    Number(row.used_days ?? 0)
  );
}

/** Comp-off lapses with the leave year, so its last day is never later than 31 December. */
export function compOffLastDay(
  workedOn: string,
  expiresOn: string | null,
): string | null {
  if (!expiresOn) return null;
  const yearEnd = `${workedOn.slice(0, 4)}-12-31`;
  return expiresOn < yearEnd ? expiresOn : yearEnd;
}
