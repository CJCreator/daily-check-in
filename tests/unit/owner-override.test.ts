/**
 * Owner Override and Admin confirm-only access (CONTEXT.md, migration 0123).
 * Pure helpers, the route guard for Admin, and text checks on the migration and the screens.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import { canReachPath } from "@/lib/nav";
import {
  offboardingScreenAccess,
  payrollScreenAccess,
  ROLE_PERMISSIONS,
} from "@/lib/permissions";
import {
  isOwnerOverrideMissing,
  OWNER_OVERRIDE_NOT_OWNER,
  OWNER_OVERRIDE_NOT_SELF,
  OWNER_OVERRIDE_REASON_SHORT,
  OWNER_OVERRIDE_UNAVAILABLE,
  ownerOverrideReason,
  publishPath,
  SELF_PUBLISH_REFUSED,
  summarizeRunTotals,
} from "@/lib/payroll.server";

const root = path.resolve(import.meta.dir, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const migration = read("drizzle/migrations/0123_owner_override.sql");

/** Body of one SQL function, from its CREATE line to the closing $$. */
function sqlFunction(name: string): string {
  const start = migration.indexOf(`FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const open = migration.indexOf("$$", start);
  const close = migration.indexOf("$$", open + 2);
  return migration.slice(start, close);
}

/** Source of one top-level function in a file, up to the next top-level function. */
function tsFunction(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const next = src.indexOf("\nfunction ", start + 10);
  return src.slice(start, next === -1 ? undefined : next);
}

describe("publishPath (who may publish, before any PDF is written)", () => {
  const me = "user-1";

  it("lets a different user publish normally", () => {
    expect(
      publishPath({
        preparedByUserId: "user-2",
        userId: me,
        ownerOverride: false,
        isOwner: false,
      }),
    ).toBe("normal");
  });

  it("refuses the preparer on the normal path, even when they are the owner", () => {
    for (const isOwner of [false, true, null]) {
      expect(() =>
        publishPath({
          preparedByUserId: me,
          userId: me,
          ownerOverride: false,
          isOwner,
        }),
      ).toThrow(SELF_PUBLISH_REFUSED);
    }
  });

  it("allows the flagged owner to publish their own run as owner", () => {
    expect(
      publishPath({
        preparedByUserId: me,
        userId: me,
        ownerOverride: true,
        isOwner: true,
      }),
    ).toBe("owner");
  });

  it("refuses owner publish for someone who is not the owner", () => {
    expect(() =>
      publishPath({
        preparedByUserId: me,
        userId: me,
        ownerOverride: true,
        isOwner: false,
      }),
    ).toThrow(OWNER_OVERRIDE_NOT_OWNER);
  });

  it("refuses owner publish with a clear message before migration 0123", () => {
    expect(() =>
      publishPath({
        preparedByUserId: me,
        userId: me,
        ownerOverride: true,
        isOwner: null,
      }),
    ).toThrow(OWNER_OVERRIDE_UNAVAILABLE);
  });

  it("keeps owner publish for runs the owner prepared", () => {
    expect(() =>
      publishPath({
        preparedByUserId: "user-2",
        userId: me,
        ownerOverride: true,
        isOwner: true,
      }),
    ).toThrow(OWNER_OVERRIDE_NOT_SELF);
  });
});

describe("ownerOverrideReason", () => {
  it("needs at least 10 characters after trimming", () => {
    expect(() => ownerOverrideReason("   short  ")).toThrow(
      OWNER_OVERRIDE_REASON_SHORT,
    );
    expect(() => ownerOverrideReason(undefined)).toThrow(
      OWNER_OVERRIDE_REASON_SHORT,
    );
    expect(ownerOverrideReason("  Approver on leave till 10th  ")).toBe(
      "Approver on leave till 10th",
    );
  });

  it("caps the stored reason at 1000 characters", () => {
    expect(ownerOverrideReason("x".repeat(2000))).toHaveLength(1000);
  });
});

describe("isOwnerOverrideMissing (code works before and after 0123)", () => {
  it("recognises a missing table or function", () => {
    expect(isOwnerOverrideMissing({ code: "42P01" })).toBe(true);
    expect(isOwnerOverrideMissing({ code: "PGRST205" })).toBe(true);
    expect(isOwnerOverrideMissing({ code: "PGRST202" })).toBe(true);
    expect(isOwnerOverrideMissing({ code: "42883" })).toBe(true);
    expect(
      isOwnerOverrideMissing({
        message:
          "Could not find the function public.publish_payroll_run_as_owner",
      }),
    ).toBe(true);
  });

  it("does not hide a real refusal", () => {
    expect(
      isOwnerOverrideMissing({
        code: "P0001",
        message: "Only the designated payroll owner can publish as owner.",
      }),
    ).toBe(false);
    expect(isOwnerOverrideMissing(null)).toBe(false);
  });
});

describe("summarizeRunTotals", () => {
  it("adds gross and net per run", () => {
    const totals = summarizeRunTotals([
      { payroll_run_id: "a", gross_pay: "30000.10", net_pay: 27000 },
      { payroll_run_id: "a", gross_pay: 20000.2, net_pay: "18000.05" },
      { payroll_run_id: "b", gross_pay: 10000, net_pay: 9000 },
    ]);
    expect(totals.get("a")).toEqual({
      employees: 2,
      gross: 50000.3,
      net: 45000.05,
    });
    expect(totals.get("b")).toEqual({ employees: 1, gross: 10000, net: 9000 });
  });
});

describe("Admin confirm-only access", () => {
  it("gives HR full access and Admin confirm-only", () => {
    expect(payrollScreenAccess(["hr_admin"])).toBe("full");
    expect(payrollScreenAccess(["admin"])).toBe("confirm");
    expect(payrollScreenAccess(["hr_admin", "admin"])).toBe("full");
    expect(payrollScreenAccess(["manager"])).toBe("none");
    expect(offboardingScreenAccess(["hr_admin"])).toBe("full");
    expect(offboardingScreenAccess(["admin"])).toBe("confirm");
    expect(offboardingScreenAccess(["employee"])).toBe("none");
  });

  it("lets Admin open both screens, and still keeps managers and employees out", () => {
    expect(canReachPath(["admin"], "/payroll-runs")).toBe(true);
    expect(canReachPath(["admin"], "/employees/offboarding")).toBe(true);
    expect(canReachPath(["hr_admin"], "/payroll-runs")).toBe(true);
    expect(canReachPath(["manager"], "/payroll-runs")).toBe(false);
    expect(canReachPath(["employee"], "/employees/offboarding")).toBe(false);
  });

  it("does not give Admin any payroll edit permission", () => {
    expect(ROLE_PERMISSIONS.admin["payroll.run"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.admin["salary.edit"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.admin["people.offboard"]).toBeUndefined();
  });

  it("payroll edits on the server need payroll.run, which Admin lacks", () => {
    const lines = read("src/lib/payroll-lines.server.ts");
    expect(lines).toContain(
      'requirePermission(context.supabase, "payroll.run"',
    );
  });

  it("the payroll confirm-only screen renders no edit controls", () => {
    const src = read("src/routes/_authenticated/payroll-runs.tsx");
    const page = tsFunction(src, "ConfirmOnlyPayrollPage");
    for (const edit of [
      "RunToolbar",
      "OneTimeEarningsPanel",
      "PaymentBatchPanel",
      "BlockersPanel",
      "PayslipTable",
      "ItemizedDeductionsDialog",
      "usePayrollMutations",
      "Recalculate",
      "createRun",
    ]) {
      expect(page).not.toContain(edit);
    }
    expect(page).toContain("publishPayrollRun");
    expect(page).toContain("Publish payslips");
    const top = tsFunction(src, "PayrollRunsPage");
    expect(top).toContain('access === "confirm"');
  });

  it("the offboarding confirm-only screen confirms and does not edit", () => {
    const src = read("src/routes/_authenticated/employees_.offboarding.tsx");
    const page = tsFunction(src, "ConfirmOnlyOffboardingPage");
    for (const edit of [
      "useOffboarding",
      "InitiateOffboardingDialog",
      "ClearanceDialog",
      "SettlementDialog",
      "saveFnfDraft",
      "initiateOffboarding",
      "updateClearanceCheckpoint",
    ]) {
      expect(page).not.toContain(edit);
    }
    expect(page).toContain("finalizeAndSettleFnf");
    // Only settlements someone else prepared, so Admin never becomes the preparer from here.
    const filter = tsFunction(src, "awaitsConfirmationBy");
    expect(filter).toContain("prepared_by_user_id !== userId");
  });
});

describe("migration 0123", () => {
  it("is the only migration numbered 0123", () => {
    const files = fs
      .readdirSync(path.join(root, "drizzle/migrations"))
      .filter((f) => f.startsWith("0123_"));
    expect(files).toEqual(["0123_owner_override.sql"]);
  });

  it("keeps the flag in a table with RLS on and no browser writes", () => {
    expect(migration).toContain(
      "CREATE TABLE IF NOT EXISTS public.payroll_owners",
    );
    expect(migration).toContain(
      "ALTER TABLE public.payroll_owners ENABLE ROW LEVEL SECURITY",
    );
    expect(migration).toContain(
      "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_owners FROM anon, authenticated",
    );
  });

  it("lets only an Admin set the flag, and audits every change", () => {
    const fn = sqlFunction("set_payroll_owner");
    expect(fn).toContain("public.has_role(v_uid, 'admin')");
    expect(fn).toContain("INSERT INTO public.audit_logs");
    expect(fn).toContain("'severity', 'critical'");
  });

  it("allows self-publish only for the flagged owner on the owner path", () => {
    const guard = sqlFunction("guard_payroll_run_transition");
    expect(guard).toContain("IF v_uid = OLD.prepared_by_user_id");
    expect(guard).toContain("public.is_payroll_owner(v_uid)");
    expect(guard).toContain(
      "current_setting('app.payroll_owner_override_run', true), '') = OLD.id::text",
    );
    expect(guard).toContain(
      "RAISE EXCEPTION 'The person who prepared this payroll run cannot publish it. A different HR or Admin user must confirm.'",
    );
    // The rest of the 0087 guard is kept.
    for (const kept of [
      "RAISE EXCEPTION 'Cannot delete a finalized payroll run.'",
      "RAISE EXCEPTION 'Only the status can change when a payroll run is finalized.'",
      "NEW.prepared_by_user_id := v_uid;",
      "NEW.confirmed_by_user_id := v_uid;",
      "RAISE EXCEPTION 'Cannot modify a finalized payroll run.'",
      "finalized before the two-person rule",
    ]) {
      expect(guard).toContain(kept);
    }
  });

  it("owner publish needs the flag and a reason, and writes a critical audit row", () => {
    const fn = sqlFunction("publish_payroll_run_as_owner");
    expect(fn).toContain("public.is_payroll_owner(v_uid)");
    expect(fn).toContain("public.has_org_permission('payroll.publish')");
    expect(fn).toContain("length(v_reason) < 10");
    expect(fn).toContain(
      "IF v_run.prepared_by_user_id IS DISTINCT FROM v_uid THEN",
    );
    expect(fn).toContain(
      "set_config('app.payroll_owner_override_run', _run_id::text, true)",
    );
    expect(fn).toContain("'payroll_owner_override_publish'");
    expect(fn).toContain("'severity', 'critical'");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) FROM PUBLIC, anon;",
    );
  });

  it("the server uses the owner RPC and a clear message when it is missing", () => {
    const src = read("src/lib/payroll.server.ts");
    expect(src).toContain('"publish_payroll_run_as_owner"');
    expect(src).toContain("throw new Error(OWNER_OVERRIDE_UNAVAILABLE)");
    expect(src).toContain("ownerOverride: true");
  });
});
