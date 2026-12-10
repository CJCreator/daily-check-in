import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(
  path.resolve(process.cwd(), "src/routes/_authenticated/my-payslips.tsx"),
  "utf8",
);

describe("my-payslips audit fixes", () => {
  it("uses plain copy, not marketing copy or compliance claims", () => {
    expect(src).not.toContain("Financial Vault");
    expect(src).not.toContain("Financial Archive");
    expect(src).not.toContain("1-Click");
    expect(src).not.toContain("complies with");
    expect(src).toContain("Deductions follow your company's salary rules");
    expect(src).toContain("Provident Fund");
  });
  it("formats money and dates with shared helpers", () => {
    expect(src).not.toContain("formatMoney");
    expect(src).not.toContain('"₹0"');
    expect(src).not.toContain("{payslip.period_start} to");
  });
  it("uses design tokens and friendly errors", () => {
    expect(src).not.toContain("text-[11px]");
    expect(src).not.toContain("emerald");
    expect(src).toContain("text-success-text");
    expect(src).toContain("toastError(");
    expect(src).not.toContain("e.message");
  });
});
