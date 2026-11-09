/**
 * REM-035 (SRV-33, FE-47): error-message boundary helpers.
 *
 * This module is plain (no environment reads, no server-only imports) so that
 * Core modules, server functions and client components can all import it.
 *
 * - `dbError(error, fallback)` is the server-side mapper. It logs the raw
 *   database code and message with console.error and returns an Error whose
 *   message is a fixed, user-safe string. Server functions must throw only
 *   `new Error(<fixed string>)` or the result of `dbError(...)`.
 * - `toUserMessage(error, fallback)` is the client-side mapper. It shows
 *   application messages as-is and replaces anything that looks like raw
 *   database text with the fallback.
 */

type PgLikeError =
  | {
      code?: string | null;
      message?: string | null;
    }
  | null
  | undefined;

// A Map, not a plain object: a plain object returns inherited members such as
// "constructor" for an unknown code.
const DB_CODE_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["23505", "This record already exists."],
  ["23P01", "This conflicts with an existing record."],
  ["23503", "This record is linked to other data and cannot be changed."],
  ["23502", "A required value is missing."],
  ["42501", "You are not allowed to do this."],
  ["PGRST116", "Not found."],
]);

/**
 * Raw database or PostgREST text. Matching messages are never shown to users.
 * Each alternative is anchored to Postgres or PostgREST phrasing, so application
 * text that only shares a word ("violates the policy") is kept. Unknown database
 * wording that matches none of these falls through to the application message,
 * so keep the list current.
 */
const RAW_DB_TEXT = new RegExp(
  [
    "duplicate key value violates unique constraint",
    "violates (?:foreign key|unique|check|exclusion|not-null) constraint",
    "violates row-level security policy",
    "violates check option",
    "null value in column",
    "invalid input (?:syntax|value) for",
    "value too long for type",
    "syntax error at or near",
    "permission denied for (?:table|relation|schema|sequence|function|column|database)",
    "could not serialize access",
    "deadlock detected",
    "current transaction is aborted",
    "canceling statement due to (?:statement timeout|user request)",
    "new row for relation",
    "schema cache",
    "\\bPGRST\\d+\\b",
    'relation "[^"]+" does not exist',
    'column "[^"]+" (?:of relation|does not exist)',
  ].join("|"),
  "i",
);

function readCode(error: PgLikeError): string | undefined {
  const code = error?.code;
  return typeof code === "string" && code.length > 0 ? code : undefined;
}

/**
 * Returns an Error whose message is safe to show to a user. The raw code and
 * message go to console.error on the server only and never reach the client.
 */
export function dbError(error: PgLikeError, fallback: string): Error {
  const code = readCode(error);
  const raw = error?.message ?? "";
  console.error(
    `[dbError] code=${code ?? "none"} message=${raw || "none"} fallback=${fallback}`,
  );
  const mapped = code ? DB_CODE_MESSAGES.get(code) : undefined;
  return new Error(mapped ?? fallback);
}

/**
 * Client-side mapper for errors thrown by server functions or queries.
 * Returns the message when it is an application message, the mapped text for
 * a known database code, or the fallback for raw database text and empty input.
 */
export function toUserMessage(error: unknown, fallback: string): string {
  if (typeof error === "string") {
    return error.trim() && !RAW_DB_TEXT.test(error) ? error : fallback;
  }
  if (error && typeof error === "object") {
    const code = readCode(error as PgLikeError);
    const mapped = code ? DB_CODE_MESSAGES.get(code) : undefined;
    if (mapped) return mapped;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return RAW_DB_TEXT.test(message) ? fallback : message;
    }
  }
  return fallback;
}
