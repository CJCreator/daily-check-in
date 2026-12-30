/**
 * Pure proration helpers for mid-month joiners/leavers. ISO dates are compared
 * as calendar dates (no timezone); missing join/exit dates mean open-ended.
 */

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function employedDaysInMonth(
  year: number,
  month: number,
  joinDate?: string | null,
  exitDate?: string | null,
): number {
  const total = daysInMonth(year, month);
  const prefix = `${year}-${String(month).padStart(2, "0")}`;

  let start = 1;
  if (joinDate) {
    if (joinDate > `${prefix}-${String(total).padStart(2, "0")}`) return 0;
    if (joinDate >= `${prefix}-01`) start = Number(joinDate.slice(8, 10));
  }

  let end = total;
  if (exitDate) {
    if (exitDate < `${prefix}-01`) return 0;
    if (exitDate < `${prefix}-${String(total).padStart(2, "0")}`) {
      end = Number(exitDate.slice(8, 10));
    }
  }

  return Math.max(0, end - start + 1);
}

export function prorateMonthlyAllowance(
  allowance: number,
  year: number,
  month: number,
  joinDate?: string | null,
  exitDate?: string | null,
): number {
  if (!(allowance > 0)) return 0;
  const total = daysInMonth(year, month);
  const employed = employedDaysInMonth(year, month, joinDate, exitDate);
  if (employed <= 0) return 0;
  if (employed >= total) return allowance;
  return Math.round(((allowance * employed) / total) * 2) / 2;
}
