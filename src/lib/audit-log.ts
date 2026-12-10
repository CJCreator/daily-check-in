/**
 * Pure logic for the audit log viewer: filters, the (created_at, id) cursor, IST date ranges,
 * redaction of metadata and the CSV export. No database or framework code lives here so it
 * can be tested directly.
 */
import type { Json } from "@/integrations/supabase/types";
import { sanitizeCsvField } from "@/lib/csv";
import { addDaysIso } from "@/lib/timezone";

export const AUDIT_PAGE_SIZE = 50;
export const AUDIT_EXPORT_CAP = 5000;

export type AuditFilters = {
  /** Part of an actor's name. Resolved to user ids on the server. */
  actor: string;
  entityType: string;
  entityId: string;
  /** Part of an action name, for example `payroll`. */
  action: string;
  /** IST dates, inclusive: YYYY-MM-DD. */
  from: string;
  to: string;
};

export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  actor: "",
  entityType: "",
  entityId: "",
  action: "",
  from: "",
  to: "",
};

type AuditCursor = { createdAt: string; id: string };

export type AuditRow = {
  id: string;
  createdAt: string;
  actorUserId: string;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Json;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Trims every field and drops anything that is not a plausible value. */
export function normalizeFilters(input: Partial<AuditFilters>): AuditFilters {
  const text = (v: unknown, max = 120) =>
    String(v ?? "")
      .trim()
      .slice(0, max);
  const date = (v: unknown) => {
    const s = text(v, 10);
    return ISO_DATE.test(s) ? s : "";
  };
  const out: AuditFilters = {
    actor: text(input.actor),
    entityType: text(input.entityType, 80),
    entityId: text(input.entityId, 80),
    action: text(input.action, 80),
    from: date(input.from),
    to: date(input.to),
  };
  if (out.from && out.to && out.from > out.to) {
    return { ...out, from: out.to, to: out.from };
  }
  return out;
}

/**
 * IST calendar dates to a half-open UTC range: [from 00:00 IST, day after `to` 00:00 IST).
 * Either end may be absent.
 */
export function istRangeToUtc(
  from: string,
  to: string,
): { gte: string | null; lt: string | null } {
  const toUtc = (date: string) =>
    new Date(`${date}T00:00:00+05:30`).toISOString();
  return {
    gte: from ? toUtc(from) : null,
    lt: to ? toUtc(addDaysIso(to, 1)) : null,
  };
}

export function encodeCursor(cursor: AuditCursor): string {
  return btoa(encodeURIComponent(JSON.stringify(cursor)));
}

/** Returns null for anything that is not a cursor this module produced. */
export function decodeCursor(
  value: string | null | undefined,
): AuditCursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(atob(value)));
    if (
      typeof parsed?.createdAt === "string" &&
      typeof parsed?.id === "string" &&
      TIMESTAMP.test(parsed.createdAt) &&
      UUID.test(parsed.id)
    ) {
      return { createdAt: parsed.createdAt, id: parsed.id };
    }
  } catch {
    // fall through
  }
  return null;
}

/** Escapes LIKE wildcards so a typed `%` or `_` matches itself. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The slice of the Supabase filter builder that applyAuditFilters uses. */
export interface AuditQueryBuilder<Self> {
  eq(column: string, value: string): Self;
  ilike(column: string, pattern: string): Self;
  gte(column: string, value: string): Self;
  lt(column: string, value: string): Self;
  in(column: string, values: string[]): Self;
  or(filters: string): Self;
}

/**
 * Adds the viewer's filters and keyset cursor to a query on audit_logs. Order is newest first,
 * so the next page is every row strictly older than the cursor on (created_at, id).
 * `actorIds` is the resolved result of the actor name search, or null when no search was typed.
 */
export function applyAuditFilters<Q extends AuditQueryBuilder<Q>>(
  query: Q,
  filters: AuditFilters,
  actorIds: string[] | null,
  cursor: AuditCursor | null,
): Q {
  let q = query;
  if (actorIds) q = q.in("actor_user_id", actorIds);
  if (filters.entityType) q = q.eq("entity_type", filters.entityType);
  if (filters.entityId) q = q.eq("entity_id", filters.entityId);
  if (filters.action) q = q.ilike("action", `%${escapeLike(filters.action)}%`);
  const range = istRangeToUtc(filters.from, filters.to);
  if (range.gte) q = q.gte("created_at", range.gte);
  if (range.lt) q = q.lt("created_at", range.lt);
  if (cursor) {
    q = q.or(
      `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`,
    );
  }
  return q;
}

/* ------------------------------------------------------------------ redaction */

export const REDACTED = "[redacted]";

const SECRET_WORDS = new Set([
  "password",
  "passwd",
  "pwd",
  "token",
  "secret",
  "otp",
  "pan",
  "aadhaar",
  "aadhar",
  "ssn",
  "cvv",
  "pin",
  "ifsc",
]);
const SECRET_FRAGMENTS = [
  "password",
  "secret",
  "token",
  "accountnumber",
  "bankaccount",
  "apikey",
  "authorization",
  "privatekey",
  "aadhaar",
  "aadhar",
];

/** Splits `bankAccountNumber`, `bank_account_number` and `pan-number` into lowercase words. */
function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSecretKey(key: string): boolean {
  const words = keyWords(key);
  if (words.some((w) => SECRET_WORDS.has(w))) return true;
  const joined = words.join("");
  return SECRET_FRAGMENTS.some((f) => joined.includes(f));
}

const MAX_DEPTH = 8;

/** Copy of `value` with the value of every secret-looking key replaced. Never mutates. */
export function redactMetadata(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return REDACTED;
  if (Array.isArray(value))
    return value.map((v) => redactMetadata(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSecretKey(key) ? REDACTED : redactMetadata(v, depth + 1);
  }
  return out;
}

/**
 * Owner's choice (2026-12-10): pay amounts in audit rows show only to people with salary access.
 * Admins can open the audit log but cannot see salaries anywhere else, so for them every
 * pay-looking key is masked. Who changed whose pay, and when, stays visible.
 */
const PAY_WORDS = new Set([
  "salary",
  "salaries",
  "ctc",
  "gross",
  "net",
  "pay",
  "arrears",
  "tds",
  "deduction",
  "deductions",
]);

export function isPayKey(key: string): boolean {
  return keyWords(key).some((w) => PAY_WORDS.has(w));
}

/** Copy of `value` with every pay-looking key's value masked. Never mutates. */
export function redactPayAmounts(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return REDACTED;
  if (Array.isArray(value))
    return value.map((v) => redactPayAmounts(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isPayKey(key) ? REDACTED : redactPayAmounts(v, depth + 1);
  }
  return out;
}

/* -------------------------------------------------------------------- display */

/** `calculate_payroll_run` becomes `Calculate payroll run`. */
export function humanizeAction(action: string): string {
  const text = action.replace(/[_.]+/g, " ").trim().toLowerCase();
  return text ? text[0]!.toUpperCase() + text.slice(1) : action;
}

function scalarText(v: unknown): string {
  if (v === null || v === undefined) return "none";
  if (typeof v === "object")
    return Array.isArray(v) ? `${v.length} items` : "details";
  return String(v);
}

/** A short one-line summary of the (redacted) metadata, for the table. */
export function summarizeMetadata(metadata: unknown, maxLength = 140): string {
  const safe = redactMetadata(metadata);
  if (!safe || typeof safe !== "object" || Array.isArray(safe)) {
    return safe == null ? "" : scalarText(safe).slice(0, maxLength);
  }
  const parts = Object.entries(safe as Record<string, unknown>)
    .slice(0, 6)
    .map(([k, v]) => `${keyWords(k).join(" ")}: ${scalarText(v)}`);
  const text = parts.join("; ");
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

/** IST is a fixed UTC+05:30 offset with no daylight saving. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * `02-Mar-2026, 00:00:00 IST`. Built from explicit arithmetic and fixed English month names,
 * so the output does not depend on the runtime's ICU data or host timezone.
 */
export function formatIstTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${pad(ist.getUTCDate())}-${MONTH_NAMES[ist.getUTCMonth()]}-${ist.getUTCFullYear()}`;
  const time = `${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}`;
  return `${date}, ${time} IST`;
}

/* ------------------------------------------------------------------------ CSV */

export const AUDIT_CSV_HEADER = [
  "Time (IST)",
  "Actor",
  "Action",
  "Entity type",
  "Entity id",
  "Summary",
  "Metadata (redacted JSON)",
];

export function auditRowsToCsv(rows: AuditRow[]): string {
  const lines = [AUDIT_CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        formatIstTimestamp(r.createdAt),
        r.actorName ?? r.actorUserId,
        r.action,
        r.entityType,
        r.entityId ?? "",
        summarizeMetadata(r.metadata, 300),
        JSON.stringify(redactMetadata(r.metadata) ?? {}),
      ]
        .map(sanitizeCsvField)
        .join(","),
    );
  }
  return lines.join("\n");
}
