/**
 * Single source of truth for attendance categories, day weights and the
 * payable-days formula. Change the rules here and every screen follows.
 */

export type PayrollTreatment =
  | "paid_working"
  | "paid_non_working"
  | "unpaid_loss_of_pay"
  | "leave_deduction";

export type AttendanceCode = {
  id: string;
  short_code: string;
  label: string;
  color: string;
  requires_approval: boolean;
  archived: boolean;
  sort_order: number;
  payroll_treatment?: PayrollTreatment;
};

export type AttendanceEntry = {
  id: string;
  employee_id: string;
  date: string;
  code_id: string;
  note: string | null;
  approval_state: "applied" | "approved" | "rejected" | "withdrawn";
  leave_request_id: string | null;
  created_by?: string | null;
  created_at?: string;
};

export type Category =
  | "present"
  | "week_off"
  | "paid_holiday"
  | "on_duty"
  | "comp_leave"
  | "casual_leave"
  | "late"
  | "other";

/** Which bucket each seeded short code falls into. Unknown codes fall back to "other". */
export const CODE_CATEGORY: Record<string, Category> = {
  P: "present",
  WO: "week_off",
  PH: "paid_holiday",
  CL: "casual_leave",
  WFH: "on_duty",
  LA: "late",
  HCL: "comp_leave",
  CCL: "comp_leave",
  OD: "on_duty",
};

/** Day value of a code. Half-day codes count as 0.5 of a day. */
export const CODE_WEIGHT: Record<string, number> = {
  HCL: 0.5,
};

/** Categories that count towards Total Payable Days. */
export const PAYABLE_CATEGORIES: Category[] = [
  "present",
  "paid_holiday",
  "week_off",
  "on_duty",
  "comp_leave",
  "casual_leave",
];

export function categoryOf(shortCode: string): Category {
  return CODE_CATEGORY[shortCode] ?? "other";
}

export function weightOf(shortCode: string): number {
  return CODE_WEIGHT[shortCode] ?? 1;
}

export type Summary = {
  present: number;
  week_off: number;
  paid_holiday: number;
  on_duty: number;
  comp_leave: number;
  casual_leave: number;
  late: number;
  other: number;
  payable: number;
};

const EMPTY: Summary = {
  present: 0,
  week_off: 0,
  paid_holiday: 0,
  on_duty: 0,
  comp_leave: 0,
  casual_leave: 0,
  late: 0,
  other: 0,
  payable: 0,
};

/**
 * Total Payable Days = Present + Paid Holiday + Week Off + On Duty/WFH + Comp-off + Casual Leave.
 * Late arrivals and excess unaccrued leave are docked via Loss of Pay.
 */
export function summarize(shortCodes: string[]): Summary {
  const result: Summary = { ...EMPTY };
  for (const code of shortCodes) {
    const category = categoryOf(code);
    const weight = weightOf(code);
    result[category] += weight;
    if (PAYABLE_CATEGORIES.includes(category)) {
      result.payable += weight;
    }
  }
  return result;
}

export const SUMMARY_COLUMNS: { key: keyof Summary; label: string }[] = [
  { key: "present", label: "Present" },
  { key: "paid_holiday", label: "Paid Holiday" },
  { key: "week_off", label: "Week Off" },
  { key: "on_duty", label: "OD / WFH" },
  { key: "comp_leave", label: "Comp-off" },
  { key: "casual_leave", label: "Casual Leave" },
  { key: "late", label: "Late Arrivals" },
  { key: "payable", label: "Payable Days" },
];

export function formatDays(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Readable text colour for a given background hex. */
export function contrastText(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#111827" : "#ffffff";
}
