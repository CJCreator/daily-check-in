import { createHash } from "node:crypto";

import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { THEME_SCRIPT } from "./lib/theme-script";

const THEME_SCRIPT_SHA256 = createHash("sha256")
  .update(THEME_SCRIPT, "utf8")
  .digest("base64");

type ServerEntry = {
  fetch: (
    request: Request,
    env: unknown,
    ctx: unknown,
  ) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(
    consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`),
  );
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as {
      unhandled?: unknown;
      message?: unknown;
    };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// F7: this app handles payroll and PII with no CSP, frame-ancestors, HSTS,
// Referrer-Policy or X-Content-Type-Options at all. Added here (every
// response passes through this fetch handler) rather than per-route so
// nothing can forget it. CSP starts in report-only mode. The inline theme
// script (THEME_SCRIPT, rendered in __root.tsx) is allowed by its SHA-256
// hash; 'unsafe-inline' is still present. The other headers carry no such
// risk and are enforced immediately.
export function securityHeaders(): Headers {
  const headers = new Headers();
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Strict-Transport-Security",
    "max-age=31536000; includeSubDomains",
  );

  const supabaseUrl = process.env["SUPABASE_URL"] ?? "";
  let supabaseOrigin = "";
  let supabaseWsOrigin = "";
  try {
    if (supabaseUrl) {
      const u = new URL(supabaseUrl);
      supabaseOrigin = u.origin;
      supabaseWsOrigin = `wss://${u.host}`;
    }
  } catch {
    // Ignore an invalid SUPABASE_URL; the CSP just omits it.
  }

  const csp = [
    "default-src 'self'",
    // Enforcement is owner-gated: drop 'unsafe-inline' only after a week of clean reports.
    `script-src 'self' 'unsafe-inline' 'sha256-${THEME_SCRIPT_SHA256}'`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    `img-src 'self' data: ${supabaseOrigin}`.trim(),
    `connect-src 'self' ${supabaseOrigin} ${supabaseWsOrigin}`.trim(),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  headers.set("Content-Security-Policy-Report-Only", csp);

  return headers;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      const withSecurityHeaders = new Response(normalized.body, normalized);
      securityHeaders().forEach((value, key) => {
        withSecurityHeaders.headers.set(key, value);
      });
      return withSecurityHeaders;
    } catch (error) {
      console.error(error);
      const errorResponse = new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      securityHeaders().forEach((value, key) => {
        errorResponse.headers.set(key, value);
      });
      return errorResponse;
    }
  },
};
