/**
 * 0141: sensitive database functions granted to `authenticated` refuse a password-only HR or Admin
 * session. Each replaced function must be its latest body plus exactly one check line.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "drizzle/migrations");
const read = (f: string) =>
  readFileSync(join(DIR, f), "utf8").replace(/\r\n/g, "\n");
const M141 = read("0141_require_aal2_sensitive_rpcs.sql");
const CHECK = "  PERFORM public.require_aal2_for_privileged();";

/** The CREATE OR REPLACE FUNCTION block for `name`, up to and including its closing `$$;`. */
function block(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end + 4);
}

const SOURCES: [string, string][] = [
  ["set_payroll_owner", "0123_owner_override.sql"],
  ["publish_payroll_run_as_owner", "0123_owner_override.sql"],
  ["publish_payroll_run", "0082_payroll_finalized_immutable.sql"],
  ["finalize_payroll_run", "0096_reimbursements.sql"],
  ["transition_request", "0135_half_day_weight.sql"],
  ["transition_reimbursement", "0136_claim_rules.sql"],
];

/** Migration files (sorted) that define public.<name>(. */
function definers(name: string): string[] {
  return readdirSync(DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort()
    .filter((f) => read(f).includes(`FUNCTION public.${name}(`));
}

describe("0141 Two-Step Sign-In inside the database", () => {
  it("the helper follows the app rule: only HR and Admin need aal2; service role passes", () => {
    const helper = block(M141, "require_aal2_for_privileged");
    expect(helper).toContain("SECURITY DEFINER");
    expect(helper).toContain("SET search_path = public");
    expect(helper).toContain(
      "v_uid IS NULL OR coalesce(v_claims ->> 'role', '') = 'service_role'",
    );
    expect(helper).toContain("ur.role::text IN ('hr_admin', 'admin')");
    expect(helper).toContain("coalesce(v_claims ->> 'aal', '') <> 'aal2'");
  });

  // transition_request gets a newer body in 0152 (balance floor), built on the 0141 body.
  const CHAIN_TAIL: Record<string, [string, string]> = {
    transition_request: [
      "0152_leave_transition_balance_floor.sql",
      "0141_require_aal2_sensitive_rpcs.sql",
    ],
  };

  for (const [name, source] of SOURCES) {
    const [latest, previous] = CHAIN_TAIL[name] ?? [
      "0141_require_aal2_sensitive_rpcs.sql",
      source,
    ];
    it(`${name}: ${previous} is the body before ${latest}, and nothing redefines it after`, () => {
      const files = definers(name);
      expect(files[files.length - 1]).toBe(latest);
      expect(files[files.length - 2]).toBe(previous);
    }, 30_000);

    it(`${name} is its ${source} body plus only the check line`, () => {
      const before = block(read(source), name);
      const after = block(M141, name);
      const added = after.split("\n").filter((l) => l === CHECK);
      expect(added).toHaveLength(1);
      expect(
        after
          .split("\n")
          .filter((l) => l !== CHECK)
          .join("\n"),
      ).toBe(before);
      // The check runs before anything else in the body.
      expect(after).toContain(`\nBEGIN\n${CHECK}\n`);
    });
  }

  it("keeps the browser grants of every replaced function", () => {
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.set_payroll_owner(uuid, boolean, text) TO authenticated;",
    );
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) TO authenticated;",
    );
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.publish_payroll_run(uuid) TO authenticated;",
    );
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;",
    );
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.transition_reimbursement(uuid, text, text) TO authenticated, service_role;",
    );
    expect(M141).toContain(
      "GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;",
    );
  });

  it("the message matches the server-side message", async () => {
    const { TWO_STEP_REQUIRED_MESSAGE } = await import("@/lib/mfa");
    expect(M141).toContain(TWO_STEP_REQUIRED_MESSAGE);
  });
});
