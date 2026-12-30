import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");

describe("Batch 1 safety regressions", () => {
  it("data.ts throws dbError for cron run read failures", () => {
    const src = read("src/lib/data.ts");
    expect(src).not.toMatch(/if\s*\(\s*error\s*\)\s*return\s+null/);
    expect(src).not.toContain("throw failed.error");
    expect(src).toContain(
      'dbError(error, "Could not load the latest approval check.")',
    );
    expect(src).toContain(
      'if (error) throw dbError(error, "Could not load scheduled job runs.")',
    );
  });

  it("worktime.functions.ts uses shared fail-loud admin() without fallback", () => {
    const src = read("src/lib/worktime.functions.ts");
    expect(src).not.toContain("async function admin(fallback");
    expect(src).not.toContain("await admin(supabase)");
    expect(src).toContain('import("@/lib/server-utils.server")');
  });
});
