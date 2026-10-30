/**
 * Pure rules for the onboarding checklist and probation (WP 6.5). All dates are calendar dates
 * (YYYY-MM-DD, India Standard Time): they are computed from the parts, never through a local-time
 * Date, so the answer does not depend on the machine's timezone. "Today" comes from getTodayInIst().
 */

import { daysBetween } from "@/lib/documents";
import { addDaysIso } from "@/lib/timezone";

export const TASK_OWNERS = ["hr", "manager", "employee"] as const;
export type TaskOwner = (typeof TASK_OWNERS)[number];

export const TASK_STATUSES = ["pending", "done", "waived"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const PROBATION_STATUSES = [
  "on_probation",
  "confirmed",
  "extended",
] as const;
export type ProbationStatus = (typeof PROBATION_STATUSES)[number];

export const OWNER_LABELS: Record<TaskOwner, string> = {
  hr: "HR",
  manager: "Manager",
  employee: "Employee",
};

export const PROBATION_LABELS: Record<ProbationStatus, string> = {
  on_probation: "On probation",
  confirmed: "Confirmed",
  extended: "Extended",
};

export const DEFAULT_PROBATION_MONTHS = 6;
export const DEFAULT_REVIEW_REMINDER_DAYS = 7;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** The date `months` calendar months after `dateIso`, clamped to the last day of a shorter month. */
export function addMonthsIso(dateIso: string, months: number): string {
  if (!isIsoDate(dateIso)) throw new Error("A valid date is required.");
  const [y, m, d] = dateIso.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month1 = (index % 12) + 1;
  const day = Math.min(d, daysInMonth(year, month1));
  return `${String(year).padStart(4, "0")}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** When a task is due: the join date plus the template's offset in days. */
export function taskDueDate(joinDate: string, offsetDays: number): string {
  if (!isIsoDate(joinDate)) throw new Error("A valid join date is required.");
  return addDaysIso(joinDate, offsetDays);
}

/**
 * Last day of probation: the join date plus `months` calendar months, minus one day, so a person
 * who joins on 15 January with a 6 month probation is on probation through 14 July. A join on the
 * 31st clamps first (31 August plus 6 months is 28 February, ending 27 February; in a leap year
 * 28 February). A length of 0 months means no probation and returns null.
 */
export function probationEndDate(
  joinDate: string,
  months: number,
): string | null {
  if (!isIsoDate(joinDate)) throw new Error("A valid join date is required.");
  if (!Number.isInteger(months) || months < 0 || months > 24)
    throw new Error("Probation length must be 0 to 24 months.");
  if (months === 0) return null;
  return addDaysIso(addMonthsIso(joinDate, months), -1);
}

/**
 * The reminder window a probation end date is in today, or null. `reminderDays` is how many days
 * before the end the first reminder goes out; the second is on the day. A run that was missed for
 * a few days still sends the right reminder once. Once the end date has passed nothing is sent
 * (the person shows as overdue for HR instead).
 */
export function probationReminderWindow(
  endDate: string,
  today: string,
  reminderDays: number,
): number | null {
  const daysLeft = daysBetween(today, endDate);
  if (daysLeft < 0) return null;
  if (daysLeft === 0) return 0;
  return daysLeft <= reminderDays ? reminderDays : null;
}

export function probationReminderMessage(
  window: number,
  endDate: string,
  employeeName: string,
): string {
  const who = `${employeeName}'s`;
  if (window === 0)
    return `${who} probation ends today (${endDate}). Please confirm or extend it.`;
  return `${who} probation ends on ${endDate}. Please plan the review and confirm or extend it.`;
}

/** Whether a pending task is past its due date. */
export function isTaskOverdue(
  task: { status: TaskStatus; due_on: string },
  today: string,
): boolean {
  return task.status === "pending" && task.due_on < today;
}

/**
 * Who hears about a person's probation: the reporting manager, else the team lead, else HR.
 * `hrUserIds` is only used when neither manager nor lead has a sign-in.
 */
export function pickReviewerUserIds(input: {
  managerUserId: string | null | undefined;
  leadUserId: string | null | undefined;
  hrUserIds: string[];
}): string[] {
  if (input.managerUserId) return [input.managerUserId];
  if (input.leadUserId) return [input.leadUserId];
  return input.hrUserIds;
}

/** Narrows an unknown value to a task status. */
export function isTaskStatus(value: unknown): value is TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(value as string);
}

export type ProbationDecision =
  | { action: "confirm"; confirmedOn: string }
  | { action: "extend"; newEndDate: string };

/**
 * The new probation fields for a confirm or extend decision. Confirming needs nothing more;
 * extending needs an end date after the current one (or after today when none is set).
 */
export function applyProbationDecision(
  current: {
    probation_end_date: string | null;
    probation_status: ProbationStatus;
  },
  decision: ProbationDecision,
): {
  probation_status: ProbationStatus;
  probation_end_date: string | null;
  probation_confirmed_on: string | null;
} {
  if (decision.action === "confirm") {
    if (current.probation_status === "confirmed")
      throw new Error("This person is already confirmed.");
    return {
      probation_status: "confirmed",
      probation_end_date: current.probation_end_date,
      probation_confirmed_on: decision.confirmedOn,
    };
  }
  if (current.probation_status === "confirmed")
    throw new Error("A confirmed person's probation cannot be extended.");
  if (!isIsoDate(decision.newEndDate))
    throw new Error("A valid new end date is required.");
  if (
    current.probation_end_date &&
    decision.newEndDate <= current.probation_end_date
  )
    throw new Error("The new end date must be after the current end date.");
  return {
    probation_status: "extended",
    probation_end_date: decision.newEndDate,
    probation_confirmed_on: null,
  };
}
