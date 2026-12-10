import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

const read = (p: string) => readFileSync(p, "utf8");
const dir = "src/features/reimbursements/components/";

describe("claims audit fixes", () => {
  const table = read(dir + "ClaimsTable.tsx");
  test("withdraw uses the destructive shared confirm dialog", () => {
    expect(table).toContain("ConfirmDialog");
    expect(table).toContain('tone="destructive"');
    expect(table).toContain("irreversible");
  });
  test("dates and amounts use shared helpers on both layouts", () => {
    expect(table).not.toMatch(/\{claim\.expense_date\}/);
    expect(table).not.toMatch(/\{claim\.paid_on\}/);
    expect(table).not.toContain("formatRupees");
    expect(table).toContain("formatDayShortIst");
  });
  test("no raw palette colours or 11px text", () => {
    for (const f of ["ClaimsTable", "ClaimRulesPanel", "ClaimStatusChip"]) {
      const s = read(dir + f + ".tsx");
      expect(s).not.toMatch(/(amber|red|green|emerald)-\d/);
      expect(s).not.toContain("text-[11px]");
    }
  });
  test("status chip uses tones", () => {
    expect(read(dir + "ClaimStatusChip.tsx")).toContain('"destructive"');
  });
  test("all-claims view points to approvals", () => {
    expect(read(dir + "AllClaimsPanel.tsx")).toContain('to="/approvals"');
  });
  test("route withdraws with mutateAsync so the dialog sees errors", () => {
    expect(read("src/routes/_authenticated/reimbursements.tsx")).toContain(
      "withdraw.mutateAsync",
    );
  });
});
