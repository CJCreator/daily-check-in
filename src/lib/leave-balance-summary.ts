/**
 * What an employee has left of each leave type this year, for the advisory line on the request screen.
 *
 * A request beyond the balance is still accepted; payroll converts the excess to loss of pay. So this only
 * informs, it never blocks.
 */

type BalanceRow = {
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
  /** Days taken beyond what was earned; payroll treats these as loss of pay. */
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
