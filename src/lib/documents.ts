/** Pure rules for employee documents: file validation, storage paths and expiry windows. */

import { addDaysIso } from "@/lib/timezone";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const ALLOWED_DOCUMENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;
export type AllowedDocumentType = (typeof ALLOWED_DOCUMENT_TYPES)[number];

/** Documents expiring within this many days are listed for HR and shown as "Expiring soon". */
export const EXPIRY_SOON_DAYS = 60;

/** Reminder windows, in days before expiry. 0 is the day itself. */
export const REMINDER_WINDOWS = [30, 7, 0] as const;
export type ReminderWindow = (typeof REMINDER_WINDOWS)[number];

export type FileCheck = { ok: true } | { ok: false; error: string };

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/** The type the file's first bytes say it is, or null when it is none of the allowed types. */
export function sniffContentType(
  bytes: Uint8Array,
): AllowedDocumentType | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return "application/pdf";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  return null;
}

/**
 * Checks size, declared type and, when the bytes are given, that the content really is that type
 * (a renamed executable is refused even if the browser reported application/pdf).
 */
export function validateDocumentFile(input: {
  contentType: string;
  size: number;
  bytes?: Uint8Array;
}): FileCheck {
  if (!Number.isFinite(input.size) || input.size <= 0)
    return { ok: false, error: "The file is empty." };
  if (input.size > MAX_DOCUMENT_BYTES)
    return {
      ok: false,
      error: `The file is larger than ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB.`,
    };
  if (
    !(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(input.contentType)
  )
    return { ok: false, error: "Only PDF, PNG and JPEG files are accepted." };
  if (input.bytes) {
    const real = sniffContentType(input.bytes);
    if (real !== input.contentType)
      return {
        ok: false,
        error: "The file content does not match its type.",
      };
  }
  return { ok: true };
}

/** A file name that is safe in an object path: no directories, no odd characters, bounded length. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/^\.+/, "")
    .slice(-80);
  return cleaned || "document";
}

/** Object path in the private bucket: <employee_id>/<uuid>-<filename>. */
export function buildDocumentPath(
  employeeId: string,
  uuid: string,
  fileName: string,
): string {
  return `${employeeId}/${uuid}-${sanitizeFileName(fileName)}`;
}

export type ExpiryState = "none" | "valid" | "expiring" | "expired";

export function daysBetween(fromIso: string, toIso: string): number {
  const parse = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  };
  return Math.round((parse(toIso) - parse(fromIso)) / 86_400_000);
}

export function expiryStatus(
  expiresOn: string | null | undefined,
  today: string,
  soonDays: number = EXPIRY_SOON_DAYS,
): { state: ExpiryState; daysLeft: number | null } {
  if (!expiresOn) return { state: "none", daysLeft: null };
  const daysLeft = daysBetween(today, expiresOn);
  if (daysLeft < 0) return { state: "expired", daysLeft };
  if (daysLeft <= soonDays) return { state: "expiring", daysLeft };
  return { state: "valid", daysLeft };
}

export function expiryChipLabel(state: ExpiryState, daysLeft: number | null) {
  switch (state) {
    case "expired":
      return "Expired";
    case "expiring":
      return daysLeft === 0 ? "Expires today" : `Expires in ${daysLeft} days`;
    case "valid":
      return "Valid";
    default:
      return "No expiry";
  }
}

/**
 * The one reminder window a document is in today, or null. It is the smallest window that is still
 * ahead (or today), so a run that was missed for a few days still sends the right reminder once and
 * a document that has already expired is not reminded about.
 */
export function reminderWindowFor(
  expiresOn: string,
  today: string,
): ReminderWindow | null {
  const daysLeft = daysBetween(today, expiresOn);
  if (daysLeft < 0) return null;
  const ascending = [...REMINDER_WINDOWS].sort((a, b) => a - b);
  return ascending.find((w) => daysLeft <= w) ?? null;
}

/** Last day (inclusive) a document can expire on and still be listed as expiring soon. */
export function expiringUntil(today: string, days = EXPIRY_SOON_DAYS): string {
  return addDaysIso(today, days);
}

export function reminderMessage(
  title: string,
  window: ReminderWindow,
  expiresOn: string,
  audience: "employee" | "hr",
  employeeName?: string,
): string {
  const subject =
    audience === "employee"
      ? `Your document "${title}"`
      : `${employeeName ?? "An employee"}'s document "${title}"`;
  if (window === 0) return `${subject} expires today (${expiresOn}).`;
  return `${subject} expires in ${window} days (${expiresOn}).`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
