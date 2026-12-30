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

/** True once the last day on screen has passed. */
export function compOffExpired(
  workedOn: string,
  expiresOn: string | null,
  today: string,
): boolean {
  const last = compOffLastDay(workedOn, expiresOn);
  return last !== null && last < today;
}

export type LeaveFormBalance =
  | { state: "loading" | "error" }
  /** No row for that year yet, or the range spans two years: there is no one number to show. */
  | { state: "missing" | "two_years"; year: number }
  | { state: "known"; year: number; days: number };

/** The balance the leave form shows: the one for the leave's own year, never a made-up 0. */
export function leaveFormBalance(input: {
  balances: BalanceRow[] | undefined;
  failed: boolean;
  employeeId: string | null | undefined;
  codeId: string | null | undefined;
  startDate: string;
  endDate: string;
}): LeaveFormBalance {
  const { balances, employeeId, codeId } = input;
  if (input.failed) return { state: "error" };
  if (!balances || !employeeId || !codeId) return { state: "loading" };
  const year = Number(input.startDate.slice(0, 4));
  if (input.endDate.slice(0, 4) !== input.startDate.slice(0, 4)) {
    return { state: "two_years", year };
  }
  const found = balances.some(
    (b) =>
      b.employee_id === employeeId && b.code_id === codeId && b.year === year,
  );
  if (!found) return { state: "missing", year };
  return {
    state: "known",
    year,
    days: ownLeaveBalanceDays(balances, employeeId, codeId, year),
  };
}
