import { daysInMonth, isoDate } from "./month";
import { companyWeekOffTest } from "./week-off";

/**
 * Single source of truth for attendance categories, day weights and the
 * payable-days formula. Change the rules here and every screen follows.
 */

/**
 * The only payroll treatments the payroll engine understands. A code whose treatment is not in
 * this list is paid as loss of pay, so migrations and settings must never introduce another
 * value (tests/unit/migration-payroll-treatments.test.ts enforces it for migrations).
 */
export const PAYROLL_TREATMENTS = [
  "paid_working",
  "paid_non_working",
  "unpaid_loss_of_pay",
  "leave_deduction",
] as const;

export type PayrollTreatment = (typeof PAYROLL_TREATMENTS)[number];

export type AttendanceCode = {
  id: string;
  short_code: string;
  label: string;
  color: string;
  requires_approval: boolean;
  archived: boolean;
  sort_order: number;
  payroll_treatment?: PayrollTreatment;
  /** F17: whether an employee may 1-tap/brush this code onto their own day. */
  self_punchable?: boolean;
};

export type AttendanceSlot = "full_day" | "first_half" | "second_half";

export type AttendanceEntry = {
  id: string;
  employee_id: string;
  date: string;
  code_id: string;
  slot?: AttendanceSlot;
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
  INC: "present",
  LWP: "other",
};

/** Day value of a code. Half-day codes count as 0.5 of a day. */
export const CODE_WEIGHT: Record<string, number> = {
  HCL: 0.5,
  INC: 0.5,
};

export type CodeTreatmentMap = Record<
  string,
  { treatment?: PayrollTreatment; weight?: number; category?: Category }
>;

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

/** Day weight for a code, honouring a configured treatment map's override first. */
export function weightFor(
  shortCode: string,
  treatmentMap?: CodeTreatmentMap,
): number {
  const configured = treatmentMap?.[shortCode]?.weight;
  if (configured !== undefined && configured !== null) return configured;
  return weightOf(shortCode);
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
 *
 * F1: Reads configured payroll_treatment from attendance_codes when provided.
 */
export function summarize(
  shortCodes: string[],
  treatmentMap?: CodeTreatmentMap,
): Summary {
  const result: Summary = { ...EMPTY };
  for (const code of shortCodes) {
    let category: Category;
    let weight: number;

    if (treatmentMap && treatmentMap[code]) {
      const info = treatmentMap[code];
      weight = weightFor(code, treatmentMap);
      if (info.category) {
        category = info.category;
      } else if (code === "LA") {
        category = "late";
      } else {
        switch (info.treatment) {
          case "paid_working":
            category = code === "WFH" || code === "OD" ? "on_duty" : "present";
            break;
          case "paid_non_working":
            category = code === "WO" ? "week_off" : "paid_holiday";
            break;
          case "leave_deduction":
            category =
              code === "HCL" || code === "CCL" ? "comp_leave" : "casual_leave";
            break;
          case "unpaid_loss_of_pay":
          default:
            category = "other";
            break;
        }
      }
    } else {
      category = categoryOf(code);
      weight = weightOf(code);
    }

    result[category] += weight;
    if (PAYABLE_CATEGORIES.includes(category)) {
      result.payable += weight;
    }
  }
  return result;
}

/** Totals for dated entries. A half-day entry counts at most 0.5. */
export function summarizeEntries(
  entries: { code: string; slot?: AttendanceSlot | null | undefined }[],
): Summary {
  const total: Summary = { ...EMPTY };
  for (const { code, slot } of entries) {
    const one = summarize([code]);
    const weight = weightOf(code);
    const factor =
      slot && slot !== "full_day" ? Math.min(0.5, weight) / weight : 1;
    for (const key of Object.keys(total) as (keyof Summary)[]) {
      total[key] += one[key] * factor;
    }
  }
  return total;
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

/** WCAG relative luminance of a 6-digit hex colour, or null when the input is not a 6-digit hex. */
export function relativeLuminance(hex: string): number | null {
  const clean = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const channel = (start: number) => {
    const c = parseInt(clean.slice(start, start + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/** WCAG contrast ratio between two hex colours (1 to 21), or null when either is not 6-digit hex. */
export function contrastRatio(a: string, b: string): number | null {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Readable text colour for a given background hex: whichever of white or the app's ink colour
 * gives the higher WCAG contrast. When neither reaches 4.5:1 the caller should warn (see
 * `contrastRatio`); this returns the better of the two regardless.
 */
export function contrastText(hex: string): string {
  const white = "#ffffff";
  const ink = "#111827";
  const onWhite = contrastRatio(hex, white);
  const onInk = contrastRatio(hex, ink);
  if (onWhite === null || onInk === null) return white;
  return onInk > onWhite ? ink : white;
}

/**
 * F84: Derived count of unmarked past working days in the given month before today.
 * `isWeekOffDay` comes from resolveWeekOff (week-off.ts); with no rules it is the five-day week.
 */
export function countUnmarkedPastWorkingDays(
  month: string,
  entryDates: Set<string> | string[],
  today: string,
  isWeekOffDay: (iso: string) => boolean = companyWeekOffTest([]),
): number {
  const datesSet = entryDates instanceof Set ? entryDates : new Set(entryDates);
  const days = daysInMonth(month);
  let count = 0;
  for (const d of days) {
    const iso = isoDate(d);
    if (iso >= today) break;
    if (!isWeekOffDay(iso)) {
      if (!datesSet.has(iso)) {
        count++;
      }
    }
  }
  return count;
}

/**
 * F84: Format short display code for rolling timeline item.
 * Renders "WO" for scheduled week-offs and "·" for unmarked past working days.
 */
export function formatRollingDayCode(
  _date: Date,
  iso: string,
  today: string,
  codeShort?: string | null,
  isWeekOffDay: (iso: string) => boolean = companyWeekOffTest([]),
): string {
  if (codeShort) return codeShort;
  if (isWeekOffDay(iso)) return "WO";
  if (iso < today) return "·";
  return "—";
}

/* ------------------------------------------------------- leave request groups */

/** The fields of a leave request that decide whether two day-rows belong to one application. */
export type GroupableRequest = {
  id: string;
  employee_id: string;
  code_id: string;
  date: string;
  status: string;
  chain_id: string | null;
  note?: string | null;
  created_at?: string;
  request_kind?: string;
};

export type LeaveRequestGroup<T extends GroupableRequest> = {
  /** Stable key: the id of the earliest day in the group. */
  key: string;
  startDate: string;
  endDate: string;
  /** Number of request rows (working days) in the group. */
  days: number;
  /** Rows in ascending date order. */
  requests: T[];
  ids: string[];
};

/** Rows of one application are inserted together, so their created_at differs by well under this. */
const SAME_BATCH_MS = 10_000;
/** A weekend plus a holiday can sit between two working days of one application. */
const MAX_GAP_DAYS = 5;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y!, m! - 1, d!) / 86_400_000);
}

function sameApplication(a: GroupableRequest, b: GroupableRequest): boolean {
  if (
    a.employee_id !== b.employee_id ||
    a.code_id !== b.code_id ||
    a.status !== b.status ||
    (a.chain_id ?? null) !== (b.chain_id ?? null) ||
    (a.request_kind ?? "leave") !== (b.request_kind ?? "leave") ||
    (a.note ?? null) !== (b.note ?? null)
  ) {
    return false;
  }
  if (dayNumber(b.date) - dayNumber(a.date) > MAX_GAP_DAYS) return false;
  if (a.created_at && b.created_at) {
    const delta = Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at));
    if (Number.isFinite(delta) && delta > SAME_BATCH_MS) return false;
  }
  return true;
}

/**
 * Collapses the per-day request rows of a multi-day leave application into one group each, so the
 * Leave screen shows one row with a date range. Groups come back newest first. Rows only group
 * when they share employee, code, status, chain, kind and note, were created together, and are
 * at most five calendar days apart (a weekend plus a holiday).
 */
export function groupLeaveRequests<T extends GroupableRequest>(
  requests: T[],
): LeaveRequestGroup<T>[] {
  const sorted = [...requests].sort(
    (a, b) =>
      a.employee_id.localeCompare(b.employee_id) ||
      a.code_id.localeCompare(b.code_id) ||
      a.date.localeCompare(b.date),
  );
  const groups: T[][] = [];
  for (const row of sorted) {
    const current = groups[groups.length - 1];
    const last = current?.[current.length - 1];
    if (current && last && sameApplication(last, row)) current.push(row);
    else groups.push([row]);
  }
  return groups
    .map((rows) => {
      const ordered = rows.sort((a, b) => a.date.localeCompare(b.date));
      return {
        key: ordered[0]!.id,
        startDate: ordered[0]!.date,
        endDate: ordered[ordered.length - 1]!.date,
        days: ordered.length,
        requests: ordered,
        ids: ordered.map((r) => r.id),
      };
    })
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
}

/** "2026-10-26" or "2026-10-26 to 2026-10-28". */
export function formatDateRange(startDate: string, endDate: string): string {
  return startDate === endDate ? startDate : `${startDate} to ${endDate}`;
}
