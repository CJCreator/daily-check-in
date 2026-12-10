/**
 * PAY-01 Reopen draft (migration 0145): a finalized, unpublished payroll run goes back to draft.
 * Text checks on the migration (the guards are their earlier bodies plus only the reopen parts),
 * and the server helpers that map the database's answers to plain messages.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  assertReopenable,
  FEATURE_NOT_READY_PREFIX,
  isReopenMissing,
  REOPEN_NOT_FINALIZED,
  REOPEN_NOT_READY,
  REOPEN_PUBLISHED,
  REOPEN_REASON_SHORT,
  reopenError,
  reopenReason,
} from "@/lib/payroll.server";

const root = path.resolve(import.meta.dir, "../..");
const read = (rel: string) =>
  fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const DIR = "drizzle/migrations";
const M145 = read(`${DIR}/0145_payroll_reopen_draft.sql`);

/** The CREATE OR REPLACE FUNCTION block for `name`, up to and including its closing `$$;`. */
function block(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end + 4);
}

/** `text` without the slice that starts at `from` and ends after the first `to` that follows. */
function without(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  expect(start, from).toBeGreaterThanOrEqual(0);
  const end = text.indexOf(to, start);
  expect(end, to).toBeGreaterThan(start);
  return text.slice(0, start) + text.slice(end + to.length);
}

describe("migration 0145", () => {
  it("is the only migration numbered 0145", () => {
    const files = fs
      .readdirSync(path.join(root, DIR))
      .filter((f) => f.startsWith("0145_"));
    expect(files).toEqual(["0145_payroll_reopen_draft.sql"]);
  });

  it("does not redefine the functions 0141 guards with Two-Step Sign-In", () => {
    for (const name of [
      "finalize_payroll_run",
      "publish_payroll_run",
      "publish_payroll_run_as_owner",
      "set_payroll_owner",
      "transition_request",
      "transition_reimbursement",
    ])
      expect(M145).not.toContain(`FUNCTION public.${name}(`);
  });

  it("the run guard is the 0123 body plus only the finalized -> draft branch", () => {
    const before = block(
      read(`${DIR}/0123_owner_override.sql`),
      "guard_payroll_run_transition",
    );
    const after = block(M145, "guard_payroll_run_transition");
    const branch = after.slice(
      after.indexOf("  -- 0145 Reopen draft"),
      after.indexOf("  IF NEW.status = 'published' THEN"),
    );
    expect(branch).toContain(
      "coalesce(current_setting('app.payroll_reopen_run', true), '') <> OLD.id::text",
    );
    expect(branch).toContain("public.has_org_permission('payroll.run')");
    expect(branch).toContain(
      "ARRAY['status', 'finalized_at', 'prepared_by_user_id', 'confirmed_by_user_id', 'needs_recalc']",
    );
    expect(branch).toContain("NEW.finalized_at := NULL;");
    expect(branch).toContain("NEW.prepared_by_user_id := NULL;");
    expect(
      without(
        after,
        "  -- 0145 Reopen draft",
        "    RETURN NEW;\n  END IF;\n\n",
      ),
    ).toBe(before);
  });

  it("the claim guard is the 0136 body plus only the reopen exception", () => {
    const before = block(
      read(`${DIR}/0136_claim_rules.sql`),
      "guard_reimbursement_claim",
    );
    const after = block(M145, "guard_reimbursement_claim");
    expect(after).toContain(
      "coalesce(current_setting('app.payroll_reopen_run', true), '') = OLD.payroll_run_id::text",
    );
    expect(after).toContain(
      "NEW.payroll_run_id IS NULL AND NEW.payslip_id IS NULL AND NEW.paid_on IS NULL",
    );
    expect(
      without(
        after,
        "  -- 0145 Reopen draft",
        "    RETURN NEW;\n  END IF;\n\n",
      ),
    ).toBe(before);
  });

  it("published runs stay locked: the 0012 immutability trigger is untouched", () => {
    expect(M145).not.toContain("prevent_published_payroll_run_mutation");
    expect(M145).not.toMatch(/(?:DROP|CREATE) TRIGGER[^\n]*immutable/);
    const rpc = block(M145, "reopen_payroll_run");
    expect(rpc).toContain("IF v_run.status = 'published' THEN");
  });

  it("the RPC checks two-step, permission and reason first, and locks the run", () => {
    const rpc = block(M145, "reopen_payroll_run");
    expect(rpc).toContain("SECURITY DEFINER");
    expect(rpc).toContain("SET search_path = public");
    expect(rpc).toContain(
      "BEGIN\n  PERFORM public.require_aal2_for_privileged();\n",
    );
    expect(rpc).toContain("public.has_org_permission('payroll.run')");
    expect(rpc).toContain("length(v_reason) < 10");
    expect(rpc).toContain(
      "SELECT * INTO v_run FROM public.payroll_runs WHERE id = _run_id FOR UPDATE;",
    );
    expect(M145).toContain(
      "REVOKE ALL ON FUNCTION public.reopen_payroll_run(uuid, text) FROM PUBLIC, anon;",
    );
    expect(M145).toContain(
      "GRANT EXECUTE ON FUNCTION public.reopen_payroll_run(uuid, text) TO authenticated;",
    );
  });

  it("refuses after a bank file, a later locked run, or a settlement that relied on the run", () => {
    const rpc = block(M145, "reopen_payroll_run");
    expect(rpc).toContain("b.status = 'active'");
    expect(rpc).toContain("r.status IN ('finalized', 'published')");
    expect(rpc).toContain("r.period_start > v_run.period_end");
    expect(rpc).toContain("f.settled_at IS NOT NULL");
  });

  it("reverses paid claims, flags recalculation and writes a critical audit row", () => {
    const rpc = block(M145, "reopen_payroll_run");
    expect(rpc).toContain(
      "PERFORM set_config('app.payroll_reopen_run', _run_id::text, true);",
    );
    expect(rpc).toContain(
      "SET status = 'approved', payroll_run_id = NULL, payslip_id = NULL, paid_on = NULL",
    );
    expect(rpc).toContain("'payment_reversed'");
    // Finalize pointed the stored YTD totals at the run (no ON DELETE rule); Delete draft
    // would fail if the pointer stayed.
    expect(rpc).toContain(
      "SET last_payroll_run_id = NULL\n   WHERE last_payroll_run_id = _run_id;",
    );
    expect(rpc).toContain("needs_recalc = true");
    expect(rpc).toContain("'reopen_payroll_run'");
    expect(rpc).toContain("'severity', 'critical'");
    expect(rpc).toContain("'reason', v_reason");
    expect(M145).toContain(
      "action IN ('submitted', 'first_approved', 'approved', 'rejected', 'withdrawn', 'paid', 'payment_reversed')",
    );
  });

  it("re-issues the trigger function revokes", () => {
    expect(M145).toContain(
      "REVOKE EXECUTE ON FUNCTION public.guard_payroll_run_transition() FROM PUBLIC, anon, authenticated;",
    );
    expect(M145).toContain(
      "REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_claim() FROM PUBLIC, anon, authenticated;",
    );
  });
});

describe("reopen helpers", () => {
  it("needs a reason of at least 10 characters", () => {
    expect(() => reopenReason("short")).toThrow(REOPEN_REASON_SHORT);
    expect(() => reopenReason(undefined)).toThrow(REOPEN_REASON_SHORT);
    expect(reopenReason("  Wrong LOP days for two people  ")).toBe(
      "Wrong LOP days for two people",
    );
  });

  it("allows only a finalized run, never a published one", () => {
    expect(() => assertReopenable({ status: "published" })).toThrow(
      REOPEN_PUBLISHED,
    );
    expect(() => assertReopenable({ status: "draft" })).toThrow(
      REOPEN_NOT_FINALIZED,
    );
    expect(() => assertReopenable({ status: "finalized" })).not.toThrow();
  });

  it("says FEATURE_NOT_READY when the RPC does not exist yet", () => {
    expect(REOPEN_NOT_READY.startsWith(FEATURE_NOT_READY_PREFIX)).toBe(true);
    expect(FEATURE_NOT_READY_PREFIX).toBe("FEATURE_NOT_READY:");
    for (const error of [
      { code: "PGRST202", message: "Could not find the function" },
      {
        code: "42883",
        message:
          "function public.reopen_payroll_run(uuid, text) does not exist",
      },
      {
        message:
          "Could not find the function public.reopen_payroll_run(_reason, _run_id) in the schema cache",
      },
    ]) {
      expect(isReopenMissing(error)).toBe(true);
      expect(reopenError(error).message).toBe(REOPEN_NOT_READY);
    }
    expect(isReopenMissing({ code: "P0001", message: "other" })).toBe(false);
    // A helper missing INSIDE the reopen function is a real error, not "not switched on".
    expect(
      isReopenMissing({
        code: "42883",
        message: "function public.require_aal2() does not exist",
      }),
    ).toBe(false);
  });

  it("passes the database's own refusals through, and hides raw database text", () => {
    const later =
      "A later payroll run is already finalized or published, and its tax figures build on this one. This run can't be reopened.";
    expect(reopenError({ code: "P0001", message: later }).message).toBe(later);
    expect(
      reopenError({
        code: "P0001",
        message: 'relation "x" does not exist at character 10',
      }).message,
    ).toBe("Could not reopen this payroll run. Try again.");
  });

  it("the server function has the same two-step and permission checks as finalize", () => {
    const fns = read("src/lib/payroll.functions.ts");
    const start = fns.indexOf("export const reopenPayrollRun");
    const wrapper = fns.slice(start, fns.indexOf("\nexport const ", start + 1));
    expect(wrapper).toContain("requireTwoStepSession(context)");
    expect(wrapper).toContain("reopenPayrollRunCore(");
    const server = read("src/lib/payroll.server.ts");
    const core = server.slice(
      server.indexOf("export async function reopenPayrollRunCore"),
    );
    expect(core).toContain('"payroll.run"');
    expect(core).toContain('"reopen_payroll_run"');
    // Runs as the signed-in user, so the database sees auth.uid().
    expect(core).toContain("(context.supabase as any).rpc(");
  });
});
