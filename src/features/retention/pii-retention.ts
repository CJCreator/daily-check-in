/**
 * Privacy and retention rules (DPDP Act 2023, statutory record keeping) that run in the browser,
 * on the server and in tests. The database is the authority: migration 0137's
 * pii_retention_candidates() decides who is due for anonymisation, and these helpers mirror it.
 */

/** Used until the owner's CA confirms the Statutory Retention Period. */
export const DEFAULT_RETENTION_YEARS = 8;
/** Mirrors the CHECK on pii_retention_settings.retention_years. */
export const MIN_RETENTION_YEARS = 3;
export const MAX_RETENTION_YEARS = 30;

/**
 * Default days to answer a Data Request. A company target, editable per request. The owner should
 * confirm it against the DPDP Rules in force.
 */
export const DATA_REQUEST_DEFAULT_DUE_DAYS = 30;

/** Word HR types to confirm anonymisation. */
export const ANONYMISE_CONFIRMATION_WORD = "ANONYMISE";

export type DataRequestType = "see" | "correct" | "erase";
export type DataRequestStatus = "open" | "in_progress" | "completed" | "refused";

export const DATA_REQUEST_TYPES: readonly DataRequestType[] = [
  "see",
  "correct",
  "erase",
];
export const DATA_REQUEST_STATUSES: readonly DataRequestStatus[] = [
  "open",
  "in_progress",
  "completed",
  "refused",
];

export const DATA_REQUEST_TYPE_LABELS: Record<DataRequestType, string> = {
  see: "See their data",
  correct: "Correct their data",
  erase: "Erase their data",
};

export const DATA_REQUEST_STATUS_LABELS: Record<DataRequestStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  completed: "Completed",
  refused: "Refused",
};

export type DataRequest = {
  id: string;
  employee_id: string | null;
  requester_name: string;
  requester_contact: string | null;
  request_type: DataRequestType;
  details: string;
  received_on: string;
  due_on: string;
  status: DataRequestStatus;
  outcome: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AnonymisationCandidate = {
  employee_id: string;
  employee_code: string | null;
  name: string;
  exit_date: string;
  eligible_from: string;
  documents_to_remove: number;
  receipts_kept: number;
  letters: number;
  /** Stored payslip PDFs deleted on anonymisation (counted by the server, migration 0142). */
  payslip_pdfs?: number;
};

const IST_OFFSET_MINUTES = 330;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(value: string): { y: number; m: number; d: number } {
  const match = DATE_RE.exec(value);
  if (!match) throw new Error("Dates must look like YYYY-MM-DD.");
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new Error("That is not a real calendar date.");
  }
  return { y, m, d };
}

function format(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Today's calendar date in IST, as YYYY-MM-DD. */
export function todayIst(now: Date): string {
  return format(now.getTime() + IST_OFFSET_MINUTES * 60_000);
}

/** Adds calendar years like Postgres does: 29 February lands on 28 February in a normal year. */
export function addYears(date: string, years: number): string {
  const { y, m, d } = parseDate(date);
  const lastDay = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return format(Date.UTC(y + years, m - 1, Math.min(d, lastDay)));
}

export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDate(date);
  return format(Date.UTC(y, m - 1, d + days));
}

/** The first IST day a former employee's personal data may be anonymised: the day after exit + years. */
export function anonymisationEligibleFrom(
  exitDate: string,
  retentionYears: number,
): string {
  return addDays(addYears(exitDate, retentionYears), 1);
}

export type RetentionPerson = {
  active: boolean;
  /** is_archived, or offboarding_status = 'settled_and_archived'. */
  archived: boolean;
  exitDate: string | null;
  /** ISO timestamp, or null when alumni access was never granted. */
  alumniAccessUntil: string | null;
  alreadyAnonymised: boolean;
};

/** Mirrors pii_retention_candidates(): current employees and people without an exit date never qualify. */
export function isDueForAnonymisation(
  person: RetentionPerson,
  retentionYears: number,
  now: Date,
): boolean {
  if (person.active || !person.archived || person.alreadyAnonymised) {
    return false;
  }
  if (!person.exitDate) return false;
  if (person.alumniAccessUntil) {
    const until = Date.parse(person.alumniAccessUntil);
    if (Number.isNaN(until) || until >= now.getTime()) return false;
  }
  return (
    todayIst(now) >=
    anonymisationEligibleFrom(person.exitDate, retentionYears)
  );
}

/** Returns an error message, or null when the number of years is allowed. */
export function validateRetentionYears(years: number): string | null {
  if (!Number.isInteger(years)) return "Enter a whole number of years.";
  if (years < MIN_RETENTION_YEARS || years > MAX_RETENTION_YEARS) {
    return `Enter between ${MIN_RETENTION_YEARS} and ${MAX_RETENTION_YEARS} years.`;
  }
  return null;
}

/** Default due date for a Data Request received on the given day. */
export function dataRequestDueDate(
  receivedOn: string,
  days: number = DATA_REQUEST_DEFAULT_DUE_DAYS,
): string {
  return addDays(receivedOn, days);
}

/** True when an open request is past its due date (IST). */
export function isDataRequestOverdue(
  request: Pick<DataRequest, "status" | "due_on">,
  now: Date,
): boolean {
  if (request.status === "completed" || request.status === "refused") {
    return false;
  }
  return todayIst(now) > request.due_on;
}

export type NewDataRequestInput = {
  employeeId: string | null;
  requesterName: string;
  requesterContact: string | null;
  requestType: DataRequestType;
  details: string;
  receivedOn: string;
  dueOn: string;
};

/** Checks and tidies a new Data Request. Throws a plain-English message on bad input. */
export function parseNewDataRequest(input: unknown): NewDataRequestInput {
  const raw = (input ?? {}) as Partial<
    Record<keyof NewDataRequestInput, unknown>
  >;
  const requesterName = String(raw.requesterName ?? "").trim();
  if (!requesterName) throw new Error("Enter who made the request.");
  if (requesterName.length > 200) throw new Error("The name is too long.");
  const requesterContact = String(raw.requesterContact ?? "").trim() || null;
  if (requesterContact && requesterContact.length > 200) {
    throw new Error("The contact details are too long.");
  }
  const requestType = raw.requestType as DataRequestType;
  if (!DATA_REQUEST_TYPES.includes(requestType)) {
    throw new Error("Choose see, correct or erase.");
  }
  const details = String(raw.details ?? "").trim();
  if (details.length > 4000) throw new Error("The details are too long.");
  const receivedOn = String(raw.receivedOn ?? "");
  parseDate(receivedOn);
  const dueOn = String(raw.dueOn ?? "") || dataRequestDueDate(receivedOn);
  parseDate(dueOn);
  if (dueOn < receivedOn) {
    throw new Error("The due date can't be before the date it was received.");
  }
  const employeeId = String(raw.employeeId ?? "").trim() || null;
  return {
    employeeId,
    requesterName,
    requesterContact,
    requestType,
    details,
    receivedOn,
    dueOn,
  };
}

/** True when an error means the 0137 tables or functions are not in the database yet. */
export function isNotSwitchedOnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    e.code === "42883" ||
    e.code === "PGRST202"
  ) {
    return true;
  }
  const message = typeof e.message === "string" ? e.message : "";
  return (
    /(data_requests|pii_retention|pii_anonymis)/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

export function formatIstDate(date: string): string {
  const { y, m, d } = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
