/**
 * The Content Security Policy. Scripts run only if they are the app's own files, carry this
 * response's nonce, or are one of the fixed inline scripts listed by hash. Styles still allow
 * inline, because React and the UI libraries set style attributes and inject style tags.
 */
import { createHash } from "node:crypto";

function origin(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    return new URL(url);
  } catch {
    // A bad address in the environment just leaves that source out.
    return null;
  }
}

export function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (match) =>
      `'sha256-${createHash("sha256").update(match[1]!).digest("base64")}'`,
  );
}

export function buildContentSecurityPolicy(input: {
  nonce: string;
  supabaseUrl: string | undefined;
  sentryReportUrl: string | null;
  scriptHashes: readonly string[];
}): string {
  const supabase = origin(input.supabaseUrl);
  const sentry = origin(input.sentryReportUrl ?? undefined);
  const supabaseOrigin = supabase ? [supabase.origin] : [];
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    ["script-src", "'self'", `'nonce-${input.nonce}'`, ...input.scriptHashes],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["font-src", "'self'"],
    ["img-src", "'self'", "data:", "blob:", ...supabaseOrigin],
    [
      "connect-src",
      "'self'",
      ...supabaseOrigin,
      ...(supabase ? [`wss://${supabase.host}`] : []),
      ...(sentry ? [sentry.origin] : []),
    ],
    ["object-src", "'none'"],
    ["frame-ancestors", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}
