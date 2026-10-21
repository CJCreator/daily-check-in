import {
  DEMO_FORM_MESSAGES,
  demoRequestSchema,
  formatDemoRequestNotification,
} from "@/lib/demo-request";

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export interface DemoRequestInsert {
  name: string;
  work_email: string;
  company: string;
  team_size: string;
  message: string;
  source: string;
  ip_hash: string | null;
}

export interface DemoRequestStore {
  countRecent(ipHash: string, sinceIso: string): Promise<number>;
  insert(row: DemoRequestInsert): Promise<void>;
}

export type DemoRequestResult =
  | { ok: true; message: string }
  | { ok: false; message: string; fieldErrors?: Record<string, string> };

interface DemoRequestDeps {
  ip: string | null;
  store: DemoRequestStore;
  notify: (text: string) => Promise<void>;
  hashIp: (ip: string) => Promise<string>;
  now?: () => Date;
}

export async function hashDemoRequestIp(ip: string, salt: string) {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function handleDemoRequest(
  raw: unknown,
  deps: DemoRequestDeps,
): Promise<DemoRequestResult> {
  const honeypot =
    raw && typeof raw === "object" && "website" in raw
      ? (raw as { website?: unknown }).website
      : undefined;

  if (typeof honeypot === "string" && honeypot.length > 0) {
    return { ok: true, message: DEMO_FORM_MESSAGES.success };
  }

  const parsed = demoRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !fieldErrors[field]) {
        fieldErrors[field] = issue.message;
      }
    }
    return {
      ok: false,
      message: "Check the highlighted fields and try again.",
      fieldErrors,
    };
  }

  const input = parsed.data;
  let ipHash: string | null = null;

  if (deps.ip) {
    ipHash = await deps.hashIp(deps.ip);
    const since = new Date(
      (deps.now?.() ?? new Date()).getTime() - RATE_LIMIT_WINDOW_MS,
    ).toISOString();

    try {
      const recent = await deps.store.countRecent(ipHash, since);
      if (recent >= RATE_LIMIT_MAX) {
        return { ok: false, message: DEMO_FORM_MESSAGES.rateLimited };
      }
    } catch (error) {
      console.error(
        "demo_request_rate_limit_failed",
        error instanceof Error ? error.name : "unknown",
      );
    }
  }

  try {
    await deps.store.insert({
      name: input.name,
      work_email: input.work_email,
      company: input.company,
      team_size: input.team_size,
      message: input.message,
      source: "landing",
      ip_hash: ipHash,
    });
  } catch (error) {
    console.error(
      "demo_request_store_failed",
      error instanceof Error ? error.name : "unknown",
    );
    return { ok: false, message: DEMO_FORM_MESSAGES.genericError };
  }

  try {
    await deps.notify(formatDemoRequestNotification(input));
  } catch (error) {
    console.error(
      "demo_request_notify_failed",
      error instanceof Error ? error.name : "unknown",
    );
  }

  return { ok: true, message: DEMO_FORM_MESSAGES.success };
}
