import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");
const page = read("src/routes/_authenticated/policies.tsx");
const rules = read("src/components/policies/LeaveRulesPanel.tsx");
const exit = read("src/components/policies/ExitPolicyPanel.tsx");
const balances = read("src/components/policies/LeaveBalancesPanel.tsx");
const shift = read("src/components/policies/ShiftPolicyPanel.tsx");
const all = [rules, exit, balances, shift].join("\n");

describe("audit policies", () => {
  it("GAP-01: deletes go through ConfirmDialog, irreversible", () => {
    for (const src of [rules, exit]) {
      expect(src).toContain("<ConfirmDialog");
      expect(src).toContain("irreversible");
      expect(src).toContain("mutateAsync");
    }
    expect(rules).not.toMatch(/deleteLeaveRuleMutation\.mutate\(/);
    expect(exit).not.toMatch(/deleteCheckpointMutation\.mutate\(/);
  });

  it("GAP-18: shift panel renamed and validated", () => {
    expect(shift).not.toContain("Overtime Rules");
    expect(shift).toContain("validateShiftTimes");
    expect(shift).not.toContain("aria-label=");
    expect(shift).toContain("does not set overtime pay");
  });

  it("GAP-19: duplicate rule blocked, no raw ids, no first-code default", () => {
    expect(rules).toContain("already exists");
    expect(rules).not.toContain(": id;");
    expect(rules).not.toContain("codes[0]");
    expect(rules).toContain("Example: leave on Friday");
  });

  it("GAP-20: reason marked required and negative balance warned", () => {
    expect(balances).toContain("balance-reason-err");
    expect(balances).toContain("negative balance");
  });

  it("GAP-21: jargon removed", () => {
    expect(exit).not.toMatch(/Divisor|Alumni Vault/);
    expect(exit).toContain("Former employee access");
  });

  it("ADM-16: dirty state is reported by panels, not guessed from button text", () => {
    expect(page).not.toContain("save|apply");
    expect(page).toContain("onDirtyChange={setDirty}");
    for (const src of [rules, exit, balances, shift])
      expect(src).toContain("useReportDirty");
  });

  it("ADM-18 and ADM-28: brand, wording, access denied", () => {
    expect(page).not.toContain("Attendance Tracker");
    expect(page).toContain("CheckInDaily");
    expect(page).toContain("Approval steps");
    expect(page).toContain("<AccessDenied");
  });

  it("design system: no 11px text, no palette colours, no raw errors", () => {
    expect(all).not.toContain("text-[11px]");
    expect(all).not.toMatch(/(emerald|red|amber|green)-\d/);
    expect(all).not.toMatch(/toast\.error\(/);
    expect(all).not.toMatch(/text-destructive(?!-)/);
  });
});
