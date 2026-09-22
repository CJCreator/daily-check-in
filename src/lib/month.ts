import { addMonths, endOfMonth, format, parse, startOfMonth } from "date-fns";

/** A month key in YYYY-MM form. */
export function monthKey(date: Date): string {
  return format(date, "yyyy-MM");
}

export function currentMonthKey(): string {
  return monthKey(new Date());
}

/** F65: the last *completed* month — the sensible default for a payroll run picker. */
export function previousMonthKey(): string {
  return shiftMonth(currentMonthKey(), -1);
}

export function monthStart(key: string): Date {
  return startOfMonth(parse(key, "yyyy-MM", new Date()));
}

export function monthEnd(key: string): Date {
  return endOfMonth(monthStart(key));
}

export function monthLabel(key: string): string {
  return format(monthStart(key), "MMMM yyyy");
}

export function shiftMonth(key: string, delta: number): string {
  return monthKey(addMonths(monthStart(key), delta));
}

export function isoDate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function daysInMonth(key: string): Date[] {
  const start = monthStart(key);
  const end = monthEnd(key);
  const days: Date[] = [];
  for (let d = 1; d <= end.getDate(); d++) {
    days.push(new Date(start.getFullYear(), start.getMonth(), d));
  }
  return days;
}

export function monthRange(key: string): { from: string; to: string } {
  return { from: isoDate(monthStart(key)), to: isoDate(monthEnd(key)) };
}
