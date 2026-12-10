import { addDaysIso, getTodayInIst } from "./timezone";
import { companyWeekOffTest } from "./week-off";

export type LeavePreset = "today" | "tomorrow" | "friday" | "monday";

/**
 * Returns ISO date boundaries for common leave presets.
 */
export function getLeavePresetDates(
  preset: LeavePreset,
  today: string = getTodayInIst(),
): { startDate: string; endDate: string } {
  const parts = today.split("-").map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const todayDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = todayDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri

  let targetIso: string;
  if (preset === "today") {
    targetIso = today;
  } else if (preset === "tomorrow") {
    targetIso = addDaysIso(today, 1);
  } else if (preset === "friday") {
    const diff = dayOfWeek <= 5 ? 5 - dayOfWeek : 5 + 7 - dayOfWeek;
    targetIso = addDaysIso(today, diff === 0 ? 7 : diff);
  } else {
    // monday
    const diff = (8 - dayOfWeek) % 7 || 7;
    targetIso = addDaysIso(today, diff);
  }

  return { startDate: targetIso, endDate: targetIso };
}

/**
 * Counts working days (excluding week-offs and optional holidays) between two dates inclusive.
 * `isWeekOffDay` comes from resolveWeekOff (week-off.ts); with no rules it is the five-day week.
 */
export function calculateLeaveWorkingDays(
  startDate: string,
  endDate: string,
  holidays: string[] = [],
  isWeekOffDay: (iso: string) => boolean = companyWeekOffTest([]),
  sandwichRuleEnabled = false,
): number {
  if (!startDate || !endDate || startDate > endDate) return 0;
  const holidaySet = new Set(holidays);

  const dates: string[] = [];
  let current = startDate;
  let iterations = 0;
  while (current <= endDate && iterations < 365) {
    iterations++;
    dates.push(current);
    current = addDaysIso(current, 1);
  }

  const scheduledWorkingDays = dates.filter(
    (d) => !isWeekOffDay(d) && !holidaySet.has(d),
  );

  if (!sandwichRuleEnabled || scheduledWorkingDays.length === 0) {
    return scheduledWorkingDays.length;
  }

  const firstWorking = scheduledWorkingDays[0]!;
  const lastWorking = scheduledWorkingDays[scheduledWorkingDays.length - 1]!;
  return dates.filter((d) => d >= firstWorking && d <= lastWorking).length;
}

export type LeaveSkippedDate = { date: string; reason: "holiday" | "week_off" };

/**
 * Dates in the range that are not counted as leave: company holidays and week-offs.
 * Uses the same rule and 365-day cap as calculateLeaveWorkingDays. A date that is
 * both is listed as a holiday.
 */
export function listLeaveSkippedDates(
  startDate: string,
  endDate: string,
  holidays: string[] = [],
  isWeekOffDay: (iso: string) => boolean = companyWeekOffTest([]),
): LeaveSkippedDate[] {
  if (!startDate || !endDate || startDate > endDate) return [];
  const holidaySet = new Set(holidays);
  const skipped: LeaveSkippedDate[] = [];
  let current = startDate;
  let iterations = 0;
  while (current <= endDate && iterations < 365) {
    iterations++;
    if (holidaySet.has(current))
      skipped.push({ date: current, reason: "holiday" });
    else if (isWeekOffDay(current))
      skipped.push({ date: current, reason: "week_off" });
    current = addDaysIso(current, 1);
  }
  return skipped;
}

type ProjectedBalanceResult = {
  currentBalance: number;
  requestedDays: number;
  projectedBalance: number;
  exceedsBalance: boolean;
};

/**
 * Calculates live projected leave balance before submitting.
 */
export function calculateProjectedBalance(
  currentBalance: number,
  requestedDays: number,
): ProjectedBalanceResult {
  const projected = Math.round((currentBalance - requestedDays) * 10) / 10;
  return {
    currentBalance,
    requestedDays,
    projectedBalance: projected,
    exceedsBalance: requestedDays > currentBalance,
  };
}

type LeaveValidationParams = {
  startDate: string;
  endDate: string;
  codeId?: string | null;
  note?: string | null;
  today?: string;
  maxDays?: number;
  holidays?: string[];
  isWeekOffDay?: (iso: string) => boolean;
  sandwichRuleEnabled?: boolean;
};

type LeaveValidationResult = {
  valid: boolean;
  errors: {
    dates?: string;
    workingDays?: string;
    rangeCap?: string;
    note?: string;
    code?: string;
  };
  workingDays: number;
};

/**
 * Pure validation engine for leave applications.
 * Validates dates, working days existence, maximum range cap, and past-date note requirement.
 */
export function validateLeaveApplication({
  startDate,
  endDate,
  codeId,
  note,
  today = getTodayInIst(),
  maxDays = 30,
  holidays = [],
  isWeekOffDay = companyWeekOffTest([]),
  sandwichRuleEnabled = false,
}: LeaveValidationParams): LeaveValidationResult {
  const errors: LeaveValidationResult["errors"] = {};

  if (!codeId) {
    errors.code = "Please select a leave category.";
  }

  if (!startDate || !endDate) {
    errors.dates = "Start date and end date are required.";
  } else if (startDate > endDate) {
    errors.dates = "End date cannot be earlier than start date.";
  } else {
    // Check range cap
    const [sy, sm, sd] = startDate.split("-").map(Number);
    const [ey, em, ed] = endDate.split("-").map(Number);
    const startDt = new Date(Date.UTC(sy!, sm! - 1, sd!));
    const endDt = new Date(Date.UTC(ey!, em! - 1, ed!));
    const calendarDays =
      Math.floor((endDt.getTime() - startDt.getTime()) / (24 * 3600 * 1000)) +
      1;

    if (calendarDays > maxDays) {
      errors.rangeCap = `Leave range cannot exceed ${maxDays} consecutive days.`;
    }
  }

  const workingDays =
    startDate && endDate && startDate <= endDate
      ? calculateLeaveWorkingDays(
          startDate,
          endDate,
          holidays,
          isWeekOffDay,
          sandwichRuleEnabled,
        )
      : 0;

  if (startDate && endDate && startDate <= endDate && workingDays === 0) {
    errors.workingDays =
      "These dates have no working days to take leave on (only week-offs or holidays). Pick other dates.";
  }

  if (startDate && startDate < today && (!note || !note.trim())) {
    errors.note = "A reason note is required for past-dated leave requests.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    workingDays,
  };
}

/**
 * 5-second deferred commit helper for reversible actions like request withdrawal.
 */
export function createDeferredAction(
  commitFn: () => Promise<void> | void,
  delayMs = 5000,
) {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let cancelled = false;

  const promise = new Promise<boolean>((resolve) => {
    timeoutId = setTimeout(async () => {
      if (!cancelled) {
        try {
          await commitFn();
          resolve(true);
        } catch {
          resolve(false);
        }
      } else {
        resolve(false);
      }
    }, delayMs);
  });

  const undo = () => {
    cancelled = true;
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  return {
    undo,
    promise,
    isCancelled: () => cancelled,
  };
}
