/**
 * Sends errors to Sentry through its plain HTTP "envelope" endpoint. No SDK: the browser entry file
 * has no room for one, and an SDK collects more than we want to send.
 *
 * Only a fixed list of fields leaves the app: error type, code locations, a cleaned page path and a
 * short tag. The text of an error is sent only for errors the JavaScript engine writes itself,
 * because our own messages can name people or amounts. Nothing is sent until a DSN is configured.
 */

const ENGINE_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError"]);
const MAX_REPORTS = 20;
const DEDUPE_MS = 60_000;

/** Removes ids, e-mail addresses, quoted text, query strings and digits. */
export function scrubText(text: string): string {
  return text
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      "[id]",
    )
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "[text]")
    .replace(/\?\S*/g, "")
    .replace(/\d+/g, "0")
    .slice(0, 300);
}

/** "/employees/42?x=1" -> "/employees/:id". */
export function scrubPath(path: string): string {
  return path
    .split(/[?#]/)[0]!
    .split("/")
    .map((part) => (/[\d@%]/.test(part) ? ":id" : part))
    .join("/");
}

/** Keeps the name of a code file. Anything else may be a page address, so its ids are removed. */
function scrubFile(file: string): string {
  const clean = file.split(/[?#]/)[0]!;
  if (/\.[cm]?[jt]sx?$/.test(clean)) return clean;
  const origin = /^https?:\/\/[^/]+/.exec(clean)?.[0] ?? "";
  return origin + scrubPath(clean.slice(origin.length));
}

/** Code locations only. The first lines of a stack repeat the message, so they are dropped. */
function framesOf(stack: string | undefined) {
  const frames: {
    function: string;
    filename: string;
    lineno: number;
    colno: number;
  }[] = [];
  for (const line of (stack ?? "").split("\n")) {
    const match =
      /^\s*(?:at (?:(.+?) \()?|(.*?)@)((?:https?|file|node):\S+|\/\S+):(\d+):(\d+)\)?$/.exec(
        line,
      );
    if (!match) continue;
    frames.push({
      function: (match[1] ?? match[2] ?? "?").slice(0, 100),
      filename: scrubFile(match[3]!),
      lineno: Number(match[4]),
      colno: Number(match[5]),
    });
  }
  // Sentry wants the newest call last.
  return frames.slice(0, 30).reverse();
}

export function buildEvent(
  error: unknown,
  context: { where: string; path?: string | undefined },
) {
  const known = error instanceof Error ? error : null;
  const type = known?.name || "UnknownError";
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    tags: {
      where: context.where,
      ...(typeof code === "string" && /^[A-Z0-9_]{3,20}$/.test(code)
        ? { code }
        : {}),
    },
    ...(context.path ? { transaction: scrubPath(context.path) } : {}),
    exception: {
      values: [
        {
          type,
          value: ENGINE_ERRORS.has(type)
            ? scrubText(known?.message ?? "")
            : "(message withheld)",
          stacktrace: { frames: framesOf(known?.stack) },
        },
      ],
    },
  };
}

/** The envelope address for a DSN, or null when it is missing or malformed. */
export function envelopeUrl(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const project = url.pathname.split("/").pop();
    if (url.protocol !== "https:" || !url.username || !project) return null;
    const prefix = url.pathname.slice(0, -project.length);
    return `${url.origin}${prefix}api/${project}/envelope/?sentry_key=${url.username}&sentry_version=7`;
  } catch {
    return null;
  }
}

export function createReporter(
  dsn: string | undefined,
  send: typeof fetch = (...args) => fetch(...args),
) {
  const url = envelopeUrl(dsn);
  const recent = new Map<string, number>();
  let sent = 0;
  return async (
    error: unknown,
    context: { where: string; path?: string | undefined },
  ): Promise<void> => {
    if (!url) return;
    try {
      const event = buildEvent(error, context);
      const { type, value, stacktrace } = event.exception.values[0]!;
      const top = stacktrace.frames.at(-1);
      const key = `${type}|${value}|${top?.filename}:${top?.lineno}:${top?.colno}`;
      const now = Date.now();
      for (const [k, at] of recent) {
        if (now - at >= DEDUPE_MS) recent.delete(k);
      }
      if (recent.size === 0) sent = 0;
      if (recent.has(key) || sent >= MAX_REPORTS) return;
      recent.set(key, now);
      sent += 1;
      await send(url, {
        method: "POST",
        // text/plain keeps the browser from sending a CORS preflight.
        headers: { "content-type": "text/plain;charset=UTF-8" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true,
        signal: AbortSignal.timeout(2000),
        body: [
          JSON.stringify({ event_id: event.event_id }),
          JSON.stringify({ type: "event" }),
          JSON.stringify(event),
        ].join("\n"),
      });
    } catch {
      // Reporting must never cause a second failure.
    }
  };
}
