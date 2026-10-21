import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sql = readFileSync(
  join(process.cwd(), "drizzle", "migrations", "0063_demo_requests.sql"),
  "utf8",
);

describe("0063 demo_requests migration", () => {
  test("creates an RLS-protected table with no client policies", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.demo_requests/i);
    expect(sql).toMatch(
      /ALTER TABLE public\.demo_requests ENABLE ROW LEVEL SECURITY/i,
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
  });

  test("revokes browser roles and grants only the service role", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON TABLE public\.demo_requests FROM PUBLIC/i,
    );
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.demo_requests FROM anon/i);
    expect(sql).toMatch(
      /REVOKE ALL ON TABLE public\.demo_requests FROM authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT SELECT, INSERT, UPDATE ON TABLE public\.demo_requests TO service_role/i,
    );
  });
});
