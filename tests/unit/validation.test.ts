import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { parseApprovalChainInput } from "../../src/lib/chains.functions";
import { parsePayslipDeductionInput } from "../../src/lib/payroll.functions";
import {
  sanitizeSalaryRulePayload,
  type SalaryRuleWritePayload,
} from "../../src/lib/salary-rules.functions";
import { fields, parseInput } from "../../src/lib/validation";

const holiday = parseInput(
  z.object({
    holiday_date: fields.isoDate("Holiday date"),
    name: fields.requiredText("Holiday name"),
    is_optional: z.coerce.boolean().optional().default(false),
  }),
);

describe("parseInput", () => {
  test("trims text and applies defaults", () => {
    expect(
      holiday({ holiday_date: "2026-01-26", name: "  Republic Day " }),
    ).toEqual({
      holiday_date: "2026-01-26",
      name: "Republic Day",
      is_optional: false,
    });
  });

  test("throws the first issue as a readable message", () => {
    expect(() => holiday({ holiday_date: "2026-01-26", name: "   " })).toThrow(
      "Holiday name is required.",
    );
    expect(() => holiday({ holiday_date: "26/01/2026", name: "x" })).toThrow(
      "Holiday date must be a valid date (YYYY-MM-DD).",
    );
    expect(() => holiday(undefined)).toThrow();
  });
});

describe("field rules", () => {
  const dated = parseInput(z.object({ d: fields.isoDate() }));
  const amount = parseInput(z.object({ amount: fields.money("Amount") }));
  const roleOf = parseInput(z.object({ role: fields.role() }));

  test("isoDate rejects a day that is not in the month", () => {
    expect(() => dated({ d: "2026-02-31" })).toThrow(
      "Date must be a valid date (YYYY-MM-DD).",
    );
    expect(dated({ d: "2028-02-29" })).toEqual({ d: "2028-02-29" });
  });

  test("money accepts 0 and rejects values that are not finite numbers in range", () => {
    expect(amount({ amount: 0 })).toEqual({ amount: 0 });
    for (const bad of [NaN, Infinity, "5", -1, 1e9 + 1, null]) {
      expect(() => amount({ amount: bad })).toThrow();
    }
    expect(() => amount({ amount: -1 })).toThrow("Amount cannot be negative.");
    expect(() => amount({ amount: 1e9 + 1 })).toThrow("Amount is too large.");
    expect(() => amount({ amount: NaN })).toThrow("Enter Amount as a number.");
  });

  test("role accepts the five roles only", () => {
    expect(roleOf({ role: "hr_admin" })).toEqual({ role: "hr_admin" });
    expect(() => roleOf({ role: "owner" })).toThrow("Invalid role.");
  });
});

describe("server-side input checks", () => {
  test("a payslip deduction that is not a number is refused", () => {
    expect(() =>
      parsePayslipDeductionInput({ payslipId: "p1", pf: NaN }),
    ).toThrow();
    expect(() =>
      parsePayslipDeductionInput({
        payslipId: "p1",
        itemizedDeductions: [{ id: "i1", name: "Loan", amount: -5 }],
      }),
    ).toThrow('Deduction "Loan" cannot be negative.');
  });

  test("an approval stage with an unknown role is refused", () => {
    expect(() =>
      parseApprovalChainInput({
        codeId: "c1",
        stages: [{ approver_role: "owner" as never, timeout_days: null }],
      }),
    ).toThrow("Invalid role.");
    expect(() =>
      parseApprovalChainInput({
        codeId: "c1",
        stages: [{ approver_role: "manager", timeout_days: 1.5 }],
      }),
    ).toThrow();
  });

  test("a salary rule keeps only its own columns and numeric values", () => {
    expect(
      sanitizeSalaryRulePayload({
        team_id: "t1",
        pt_amount: 200,
      } as SalaryRuleWritePayload),
    ).toEqual({ pt_amount: 200 });
    expect(() =>
      sanitizeSalaryRulePayload({ pt_amount: "200" as never }),
    ).toThrow();
  });
});
