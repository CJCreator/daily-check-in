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

const DB_CODE_MESSAGES: Record<string, string> = {
  "23505": "This record already exists.",
  "23P01": "This conflicts with an existing record.",
  "23503": "This record is linked to other data and cannot be changed.",
  "23502": "A required value is missing.",
  "42501": "You are not allowed to do this.",
  PGRST116: "Not found.",
};

/**
 * Raw database or PostgREST text. Matching messages are never shown to users.
 * Heuristic: unknown database wording that matches none of these falls
 * through to the application message, so keep the list current.
 */
const RAW_DB_TEXT =
  /duplicate key|violates|permission denied|null value in column|invalid input syntax|syntax error at or near|foreign key|check constraint|new row for relation|schema cache|\bPGRST\d+\b|\brelation "|\bcolumn "/i;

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
  const mapped = code ? DB_CODE_MESSAGES[code] : undefined;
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
    if (code && DB_CODE_MESSAGES[code]) return DB_CODE_MESSAGES[code];
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return RAW_DB_TEXT.test(message) ? fallback : message;
    }
  }
  return fallback;
}
