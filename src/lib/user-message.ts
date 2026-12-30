/**
 * Error-message boundary helpers.
 *
 * This module is plain (no environment reads, no server-only imports) so that
 * Core modules, server functions and client components can all import it.
 *
 * - `dbError(error, fallback)` is the server-side mapper. It logs the raw
 *   database code and message with console.error and returns an Error whose
 *   message is a fixed, user-safe string, or the reason one of our database
 *   functions raised for the person (P0001 or 23514). Server functions must throw only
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
    "is violated by some row",
    "schema cache",
    "\\bPGRST\\d+\\b",
    'relation "[^"]+" does not exist',
    'column "[^"]+" (?:of relation|does not exist)',
  ].join("|"),
  "i",
);

// Our own database functions raise refusals for the person as P0001 or check_violation. One that
// names a column, table, record id or internal key stays hidden.
const REFUSAL_CODES: ReadonlySet<string> = new Set(["P0001", "23514"]);
const INTERNAL_IN_REFUSAL =
  /[a-z0-9]_[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-|^(?:unknown |retention is not )/i;

/** Drops the parts of a refusal that were written for developers. */
function forPeople(refusal: string): string {
  const text = refusal
    .replace(/^Concurrent modification:\s*/i, "")
    .replace(/\s*\(ADR-\d+\)/g, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const TOO_MANY = "Too many tries. Please wait a few minutes and try again.";
const BAD_LOGIN = "Email or password is not correct.";
const BAD_CODE = "That code is not correct. Try again or use a backup code.";

const AUTH_CODE_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["invalid_credentials", BAD_LOGIN],
  ["email_not_confirmed", "Please confirm your email first. Check your inbox."],
  ["over_request_rate_limit", TOO_MANY],
  ["over_email_send_rate_limit", TOO_MANY],
  ["over_sms_send_rate_limit", TOO_MANY],
  ["weak_password", "Choose a stronger password. Use at least 8 characters."],
  ["same_password", "Choose a password you have not used before."],
  ["otp_expired", "This link or code has expired. Please ask for a new one."],
  ["mfa_verification_failed", BAD_CODE],
  ["mfa_challenge_expired", "That code has expired. Please try again."],
]);

export const SESSION_EXPIRED =
  "Your session has expired. Please sign in again.";

/**
 * Refusals thrown by requireSupabaseAuth, such as "Unauthorized: Invalid token". They are about the
 * session, so the "link or code" wording below must not claim them.
 */
const SESSION_REFUSED = /^\s*unauthorized:/i;

const AUTH_TEXT_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/invalid login credentials/i, BAD_LOGIN],
  [
    /email not confirmed/i,
    "Please confirm your email first. Check your inbox.",
  ],
  [
    /rate limit|too many (?:requests|attempts)|for security purposes, you can only request this after/i,
    TOO_MANY,
  ],
  [
    /new password should be different|same as the old password|different from the old password/i,
    "Choose a password you have not used before.",
  ],
  [
    /password should be at least|weak password|password is too weak|password.*(?:easy to guess|known to be weak)/i,
    "Choose a stronger password. Use at least 8 characters.",
  ],
  [
    /invalid totp|invalid (?:mfa|two-step|authenticator|verification) code|mfa verification failed|invalid code entered/i,
    BAD_CODE,
  ],
  [
    /(?:email )?link (?:is |has )?(?:invalid|expired)|(?:token|otp|code) (?:has )?(?:expired|is invalid)|(?:invalid|expired) (?:or expired |or invalid )?(?:token|otp|link)/i,
    "This link or code has expired or is not valid. Please ask for a new one.",
  ],
];

/**
 * Plain-English text for common sign-in errors from the auth service, or
 * undefined when the error is not one of them. Session errors ("invalid
 * refresh token", "jwt expired", "Unauthorized: ...") are not matched here.
 */
export function authErrorMessage(
  message: string | null | undefined,
  code?: string | null,
): string | undefined {
  const byCode = code ? AUTH_CODE_MESSAGES.get(code) : undefined;
  if (byCode) return byCode;
  const text = (message ?? "").trim();
  if (!text || /refresh token|jwt/i.test(text) || SESSION_REFUSED.test(text))
    return undefined;
  for (const [pattern, friendly] of AUTH_TEXT_RULES) {
    if (pattern.test(text)) return friendly;
  }
  return undefined;
}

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
  if (
    code &&
    REFUSAL_CODES.has(code) &&
    raw &&
    !INTERNAL_IN_REFUSAL.test(raw) &&
    !RAW_DB_TEXT.test(raw)
  ) {
    return new Error(forPeople(raw));
  }
  const mapped = code ? DB_CODE_MESSAGES.get(code) : undefined;
  return new Error(mapped ?? fallback);
}

const FEATURE_NOT_READY_PREFIX = "FEATURE_NOT_READY:";

/**
 * Client-side mapper for errors thrown by server functions or queries.
 * Returns the message when it is an application message, the mapped text for
 * a known database code, or the fallback for raw database text and empty input.
 */
export function toUserMessage(error: unknown, fallback: string): string {
  const shown = toUserMessageRaw(error, fallback);
  return shown.startsWith(FEATURE_NOT_READY_PREFIX)
    ? shown.slice(FEATURE_NOT_READY_PREFIX.length).trim()
    : shown;
}

function toUserMessageRaw(error: unknown, fallback: string): string {
  if (typeof error === "string") {
    if (SESSION_REFUSED.test(error)) return SESSION_EXPIRED;
    const authText = authErrorMessage(error);
    if (authText) return authText;
    return error.trim() && !RAW_DB_TEXT.test(error) ? error : fallback;
  }
  if (error && typeof error === "object") {
    const code = readCode(error as PgLikeError);
    const mapped = code ? DB_CODE_MESSAGES.get(code) : undefined;
    if (mapped) return mapped;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && SESSION_REFUSED.test(message))
      return SESSION_EXPIRED;
    const authText = authErrorMessage(
      typeof message === "string" ? message : undefined,
      code,
    );
    if (authText) return authText;
    if (typeof message === "string" && message.trim()) {
      return RAW_DB_TEXT.test(message) ? fallback : message;
    }
  }
  return fallback;
}
