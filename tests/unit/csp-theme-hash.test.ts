import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";

import { securityHeaders } from "../../src/server";
import { THEME_SCRIPT } from "../../src/lib/theme-script";

const expectedHash = createHash("sha256")
  .update(THEME_SCRIPT, "utf8")
  .digest("base64");

describe("CSP hash for the inline theme script", () => {
  const headers = securityHeaders();
  const csp = headers.get("Content-Security-Policy-Report-Only") ?? "";

  it("includes the SHA-256 of the exported theme script in script-src", () => {
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toBeDefined();
    expect(scriptSrc).toContain(`'sha256-${expectedHash}'`);
  });

  it("keeps 'unsafe-inline' in script-src for now", () => {
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toContain("'unsafe-inline'");
  });

  it("stays report-only (no enforcing CSP header)", () => {
    expect(headers.get("Content-Security-Policy")).toBeNull();
    expect(csp.length).toBeGreaterThan(0);
  });
});
