import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import {
  finalizeBlockedReason,
  formatInr,
  formatPeriodRange,
  publishBlockedReason,
} from "@/features/payroll/helpers";

const read = (p: string) => readFileSync(p, "utf8");
const dir = "src/features/payroll/components/";
const finalize = read(dir + "FinalizeDialog.tsx");
const publish = read(dir + "PublishDialog.tsx");
const del = read(dir + "DeleteDraftDialog.tsx");
const toolbar = read(dir + "RunToolbar.tsx");
const page = read("src/routes/_authenticated/payroll-runs.tsx");
const mutations = read("src/features/payroll/hooks/usePayrollMutations.ts");

describe("PAY-01 reopen a finalized run", () => {
  it("says what can be undone and what cannot", () => {
    expect(finalize.replace(/\s+/g, " ")).toContain(
      "You can reopen the run until it is published",
    );
    expect(finalize).toContain("Publishing is permanent");
    expect(publish).toContain("irreversible");
  });
  it("has a reopen dialog that asks for a reason and calls reopenPayrollRun", () => {
    expect(finalize).toContain("ReopenDraftDialog");
    expect(finalize).toContain("at least ${REOPEN_REASON_MIN} characters");
    expect(mutations).toContain("reopenPayrollRun");
    expect(mutations).toContain("isFeatureNotReady");
    expect(mutations).toContain(
      "Reopening isn't switched on yet. Contact support.",
    );
    expect(toolbar).toContain("Reopen draft");
    expect(page).toContain("<ReopenDraftDialog");
  });
});

describe("PAY-02 / PAY-03 plain wording", () => {
  it("lists what finalize freezes and drops database jargon", () => {
    expect(finalize).toContain("days worked");
    const all = finalize + publish + del;
    expect(all).not.toMatch(
      /PostgreSQL|immutable|triggers|validates attendance/i,
    );
  });
});

describe("PAY-04 / PAY-05 one publish dialog", () => {
  it("uses ConfirmDialog with the PUBLISH word, so it resets on close", () => {
    expect(publish).toContain("ConfirmDialog");
    expect(publish).toContain('typedWord="PUBLISH"');
  });
  it("both screens use the shared PublishDialog", () => {
    expect(page.match(/<PublishDialog/g)?.length).toBe(2);
    expect(page).not.toContain("Confirm payroll publication");
  });
  it("delete draft confirms through ConfirmDialog and names the run", () => {
    expect(del).toContain("ConfirmDialog");
    expect(del).toContain("irreversible");
  });
});

describe("PAY-10 dates", () => {
  it("formats pay periods without raw ISO text", () => {
    expect(formatPeriodRange("2026-11-01", "2026-11-30")).toBe(
      "1 Nov 2026 – 30 Nov 2026",
    );
    expect(toolbar).not.toContain("slice(0, 10)");
    expect(toolbar).toContain("formatDateIst");
    expect(finalize).not.toMatch(/\{selected\?\.period_start\}/);
    expect(page).not.toContain("function formatIst");
  });
  it("formats money with the shared rupee formatter", () => {
    // Owner's choice: paise only when there are any.
    expect(formatInr(123456)).toBe("₹1,23,456");
    expect(formatInr(123456.5)).toBe("₹1,23,456.50");
  });
});

describe("PAY-11 / PAY-12 / PAY-13", () => {
  it("links the run to reconciliation", () => {
    expect(toolbar).toContain('to="/pilot-reconciliation"');
  });
  it("drops the decorative banner", () => {
    expect(page).not.toContain("Cockpit");
    expect(page).not.toContain("Activity");
  });
  it("puts Delete in an overflow menu with a label", () => {
    expect(toolbar).toContain('aria-label="More actions"');
    expect(toolbar).toContain("Delete draft run");
    expect(toolbar).not.toContain("Statutory working papers </Button>");
  });
});

describe("PAY-14 disabled actions say why", () => {
  it("explains a blocked Finalize", () => {
    expect(finalizeBlockedReason({ needs_recalc: false }, 0, false)).toContain(
      "no payslips",
    );
    expect(finalizeBlockedReason({ needs_recalc: false }, 3, true)).toContain(
      "same dates",
    );
    expect(finalizeBlockedReason({ needs_recalc: true }, 3, false)).toContain(
      "Recalculate",
    );
    expect(finalizeBlockedReason({ needs_recalc: false }, 3, false)).toBeNull();
  });
  it("explains a blocked Publish", () => {
    expect(publishBlockedReason(true)).toContain("same dates");
    expect(publishBlockedReason(false)).toBeNull();
    expect(toolbar).toContain("aria-describedby");
  });
});

describe("design rules in the payroll files", () => {
  const files = [
    "AttentionPanel",
    "BlockersPanel",
    "ConflictsBanner",
    "RecalcBanner",
    "RunHistory",
    "ItemizedDeductionsDialog",
    "PaymentBatchPanel",
    "OneTimeEarningsPanel",
  ].map((n) => read(dir + n + ".tsx"));
  it("has no raw palette colours or text-[11px]", () => {
    for (const src of files) {
      expect(src).not.toMatch(
        /(amber|blue|red|rose|emerald|green|yellow|orange)-\d{2,3}/,
      );
      expect(src).not.toContain("text-[11px]");
    }
  });
  it("shows no raw error messages in toasts", () => {
    expect(mutations).not.toContain("toast.error(e.message)");
    expect(read("src/features/payroll/hooks/usePayrollExports.ts")).not.toMatch(
      /err instanceof Error \? err\.message/,
    );
  });
});
