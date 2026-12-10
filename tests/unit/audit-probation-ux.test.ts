import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

const read = (p: string) => readFileSync(p, "utf8");
const panel = read("src/features/onboarding/components/ProbationPanel.tsx");
const vault = read("src/components/home/AlumniVault.tsx");
const route = read("src/routes/_authenticated/onboarding-checklist.tsx");

describe("EMP-11 probation confirm", () => {
  it("asks before confirming and names the person", () => {
    expect(panel).toContain("<ConfirmDialog");
    expect(panel).toContain("mutateAsync");
    expect(panel).toContain("confirming?.name");
    expect(panel).toContain("onClick={() => setConfirming(p)}");
  });
});

describe("EMP-16 former employee documents", () => {
  it("separates error from expired and offers retry", () => {
    expect(vault).toContain("isError");
    expect(vault).toContain("Try again");
    expect(vault).toContain("Access to your documents has ended");
    expect(vault).not.toContain("Alumni Vault");
  });
  it("uses date and money helpers, no raw ISO", () => {
    expect(vault).toContain("formatDateIst(settlement.last_working_day)");
    expect(vault).not.toContain("{settlement.last_working_day}");
    expect(vault).not.toContain("formatMoney");
    expect(vault).not.toMatch(/text-\[11px\]|emerald|amber/);
  });
});

describe("EMP-28 checklist tabs", () => {
  it("keeps the tab in the URL and waits for user data", () => {
    expect(route).toContain("validateSearch");
    expect(route).toContain("value={active}");
    expect(route).toContain("me ? (");
  });
});
