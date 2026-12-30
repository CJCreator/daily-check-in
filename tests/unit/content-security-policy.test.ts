import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { buildContentSecurityPolicy, inlineScriptHashes } from "@/lib/csp";

const policy = buildContentSecurityPolicy({
  nonce: "abc123",
  supabaseUrl: "https://proj.supabase.co",
  sentryReportUrl: "https://o1.ingest.sentry.io/api/2/envelope/?sentry_key=k",
  scriptHashes: ["'sha256-xyz='"],
});
const directive = (name: string) =>
  policy
    .split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.split(" ")
    .slice(1);

describe("content security policy", () => {
  test("runs only the app's own scripts and the ones marked for this response", () => {
    expect(directive("script-src")).toEqual([
      "'self'",
      "'nonce-abc123'",
      "'sha256-xyz='",
    ]);
  });

  test("allows the database over https and wss, and error reporting", () => {
    expect(directive("connect-src")).toEqual([
      "'self'",
      "https://proj.supabase.co",
      "wss://proj.supabase.co",
      "https://o1.ingest.sentry.io",
    ]);
  });

  test("allows logos, QR codes and local previews, and no plugins or frames", () => {
    expect(directive("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://proj.supabase.co",
    ]);
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("frame-ancestors")).toEqual(["'none'"]);
  });

  test("hashes the inline scripts of a fixed page", () => {
    const body = "console.log(1)";
    const hash = createHash("sha256").update(body).digest("base64");
    expect(inlineScriptHashes(`<p></p><script>${body}</script>`)).toEqual([
      `'sha256-${hash}'`,
    ]);
  });
});
