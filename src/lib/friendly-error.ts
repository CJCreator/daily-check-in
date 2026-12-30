import { createElement } from "react";
import { toast } from "sonner";
import { authErrorMessage, SESSION_EXPIRED } from "@/lib/user-message";

interface FriendlyError {
  message: string;
  details: string;
}

const GENERIC = "Something went wrong. Please try again.";

function rawText(error: unknown): string {
  if (typeof error === "string") return error.trim();
  if (error instanceof Error) return (error.message || "").trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = (error as { message?: unknown }).message;
    if (typeof m === "string") return m.trim();
  }
  return "";
}

const RULES: Array<[RegExp, string]> = [
  [
    /failed to fetch|networkerror|network request failed|load failed|err_internet|offline/i,
    "We couldn't reach the server. Check your internet and try again.",
  ],
  [
    /timed? ?out|timeout|etimedout|aborterror/i,
    "This took too long. Please try again.",
  ],
  [
    /jwt expired|not authenticated|unauthori[sz]ed|\b401\b|invalid refresh token|session (has )?expired/i,
    SESSION_EXPIRED,
  ],
  [
    /forbidden|permission denied|row-level security|\b403\b|violates row/i,
    "You don't have permission to do that.",
  ],
  [/duplicate key|unique constraint|\b23505\b/i, "That already exists."],
  [
    /internal server error|bad gateway|service unavailable|\b50[0-4]\b/i,
    "Our server had a problem. Please try again in a moment.",
  ],
];

function looksTechnical(text: string): boolean {
  return (
    /\n\s+at\s|\bat\s.+\(.+:\d+:\d+\)|PGRST|SQLSTATE|relation ".*"|column ".*"|violates|constraint|undefined|null value|TypeError|ReferenceError|SyntaxError|\{.*\}|\bsupabase\b|\bpostgres\b|ECONN|ENOTFOUND|<[a-z]+/i.test(
      text,
    ) || text.length > 200
  );
}

/** Short, human-written messages pass through as `message`; technical errors are replaced with fallback. */
export function friendlyError(
  error: unknown,
  fallback: string = GENERIC,
): FriendlyError {
  const raw = rawText(error);
  if (!raw) return { message: fallback, details: "" };
  const code =
    error && typeof error === "object" && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  const authText = authErrorMessage(
    raw,
    typeof code === "string" ? code : null,
  );
  if (authText) return { message: authText, details: "" };
  for (const [pattern, message] of RULES) {
    if (pattern.test(raw)) {
      return { message, details: raw === message ? "" : raw };
    }
  }
  if (looksTechnical(raw)) return { message: fallback, details: raw };
  return { message: raw, details: "" };
}

export function toastError(error: unknown, fallback?: string): void {
  const { message, details } = friendlyError(error, fallback);
  if (!details) {
    toast.error(message);
    return;
  }
  toast.error(message, {
    description: createElement(
      "details",
      { className: "text-xs" },
      createElement(
        "summary",
        { className: "cursor-pointer underline-offset-2 hover:underline" },
        "Details",
      ),
      createElement("p", { className: "mt-1 break-words" }, details),
    ),
  });
}
