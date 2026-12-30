// Captures the original Error out-of-band so server.ts can recover the stack
// when h3 has already swallowed the throw into a generic 500 Response.

import { createReporter } from "./error-report";

let lastCapturedError: { error: unknown; at: number } | undefined;
const TTL_MS = 5_000;

function record(error: unknown) {
  lastCapturedError = { error, at: Date.now() };
}

// h3's HTTPError serializes to {"status":500,"unhandled":true,"message":"HTTPError"} —
// no stack, no cause — so a plain console.error(error) reaches the log pipeline with
// the failure detail stripped. Expand Error-like args into a string that keeps the
// message, stack, and the full cause chain.
const CAUSE_DEPTH_LIMIT = 5;
const DESCRIPTION_LENGTH_LIMIT = 8_000;

export function describeError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < CAUSE_DEPTH_LIMIT && current != null; depth++) {
    if (!(current instanceof Error)) {
      parts.push(
        typeof current === "string" ? current : safeStringify(current),
      );
      break;
    }
    const label = depth === 0 ? "" : "caused by: ";
    const status = describeStatus(current);
    parts.push(
      `${label}${current.stack ?? `${current.name}: ${current.message}`}${status}`,
    );
    current = current.cause;
  }
  return parts.join("\n").slice(0, DESCRIPTION_LENGTH_LIMIT);
}

function describeStatus(error: Error): string {
  const { status, statusCode } = error as {
    status?: unknown;
    statusCode?: unknown;
  };
  const value = status ?? statusCode;
  return typeof value === "number" ? ` (status ${value})` : "";
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function isErrorLike(value: unknown): value is Error {
  return value instanceof Error;
}

const report = createReporter(process.env["SENTRY_DSN"]);

/**
 * What is worth reporting out of one console.error argument, or null. A plain Error logged on its own
 * is skipped: that is how the framework logs our messages to the person ("Pick a month."). dbError
 * logs the real database failure separately as text, from which only the code is taken.
 */
export function reportableError(arg: unknown, alone: boolean): unknown {
  if (typeof arg === "string") {
    const code = /^\[dbError\] code=([A-Z0-9_]+)/.exec(arg)?.[1];
    if (!code) return null;
    const error = Object.assign(new Error("database error"), { code });
    error.name = "DatabaseError";
    return error;
  }
  if (!isErrorLike(arg)) return null;
  return alone && arg.name === "Error" && arg.cause === undefined ? null : arg;
}

/** Vercel may freeze the function once the response is sent, so it is told to wait for the report. */
function keepAlive(work: Promise<void>) {
  const vercel = (globalThis as Record<symbol, unknown>)[
    Symbol.for("@vercel/request-context")
  ] as
    | { get?: () => { waitUntil?: (p: Promise<void>) => void } | undefined }
    | undefined;
  vercel?.get?.()?.waitUntil?.(work);
}

// Wrap console.error so errors logged by any layer — including h3's internal
// unhandled-error logging, which this file cannot hook directly — are both
// recorded for consumeLastCapturedError and expanded before serialization.
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const expanded = args.map((arg) => {
    if (!isErrorLike(arg)) return arg;
    record(arg);
    return describeError(arg);
  });
  originalConsoleError(...expanded);
  for (const arg of args) {
    const error = reportableError(arg, args.length === 1);
    if (error) keepAlive(report(error, { where: "server" }));
  }
};

if (typeof globalThis.addEventListener === "function") {
  globalThis.addEventListener("error", (event) =>
    record((event as ErrorEvent).error ?? event),
  );
  globalThis.addEventListener("unhandledrejection", (event) =>
    record((event as PromiseRejectionEvent).reason),
  );
}

export function consumeLastCapturedError(): unknown {
  if (!lastCapturedError) return undefined;
  if (Date.now() - lastCapturedError.at > TTL_MS) {
    lastCapturedError = undefined;
    return undefined;
  }
  const { error } = lastCapturedError;
  lastCapturedError = undefined;
  return error;
}
