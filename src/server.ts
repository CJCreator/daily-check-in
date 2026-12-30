import "./lib/error-capture";

import { buildContentSecurityPolicy, inlineScriptHashes } from "./lib/csp";
import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { envelopeUrl } from "./lib/error-report";
import { retryable } from "./lib/retryable";

type ServerEntry = {
  fetch: (
    request: Request,
    env: unknown,
    ctx: unknown,
  ) => Promise<Response> | Response;
};

const getServerEntry = retryable(async () => {
  const m = await import("@tanstack/react-start/server-entry");
  return (m.default ?? m) as ServerEntry;
});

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

// The one inline script outside the framework: the secure document link page reads its token
// from the address. It is fixed text, so it is allowed by hash.
const fixedScriptHashes = retryable(async () => {
  const m = await import("./lib/secure-document-link.server");
  return inlineScriptHashes(m.renderConfirmPage());
});

// This app handles payroll and PII, so security headers are applied here
// (every response passes through this fetch handler) rather than per-route so
// nothing can forget them.
async function securityHeaders(nonce: string | null): Promise<Headers> {
  const headers = new Headers();
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Strict-Transport-Security",
    "max-age=31536000; includeSubDomains",
  );
  // Without the nonce on the request the policy would block the app's own scripts.
  if (!nonce) return headers;
  // The dev server injects its own scripts for live reload, so it only reports.
  headers.set(
    import.meta.env?.DEV
      ? "Content-Security-Policy-Report-Only"
      : "Content-Security-Policy",
    buildContentSecurityPolicy({
      nonce,
      supabaseUrl: process.env["SUPABASE_URL"],
      sentryReportUrl: envelopeUrl(process.env["VITE_SENTRY_DSN"]),
      // A failed load blocks only that page's script, for this response.
      scriptHashes: await fixedScriptHashes().catch((error: unknown) => {
        console.error(error);
        return [];
      }),
    }),
  );
  return headers;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    let nonce: string | null = crypto.randomUUID().replaceAll("-", "");
    try {
      // Always overwritten, so a caller cannot choose the nonce. See src/router.tsx.
      request.headers.set("x-csp-nonce", nonce);
    } catch (error) {
      console.error(error);
      nonce = null;
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      const withSecurityHeaders = new Response(normalized.body, normalized);
      (await securityHeaders(nonce)).forEach((value, key) => {
        withSecurityHeaders.headers.set(key, value);
      });
      return withSecurityHeaders;
    } catch (error) {
      console.error(error);
      const errorResponse = new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      (await securityHeaders(nonce)).forEach((value, key) => {
        errorResponse.headers.set(key, value);
      });
      return errorResponse;
    }
  },
};
