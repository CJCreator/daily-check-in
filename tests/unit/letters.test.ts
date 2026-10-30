import { describe, expect, test } from "bun:test";

import {
  extractPlaceholders,
  formatLetterDate,
  formatLetterMoney,
  formatLetterNumber,
  letterEligibilityError,
  renderLetter,
  snapshotVariables,
  validateTemplate,
  wrapLetterText,
} from "@/lib/letters";

const vars = {
  employee_name: "Asha Rao",
  designation: "Analyst",
  monthly_salary: "INR 50,000.00",
};

describe("validateTemplate", () => {
  test("accepts known placeholders and reports them in order", () => {
    const r = validateTemplate(
      "Dear {{employee_name}}, {{ designation }} {{employee_name}}",
    );
    expect(r).toEqual({
      ok: true,
      placeholders: ["employee_name", "designation"],
      usesSalary: false,
    });
  });

  test("fails loudly on an unknown placeholder", () => {
    const r = validateTemplate("Hello {{employee_nmae}} and {{x}}");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.unknown).toEqual(["employee_nmae", "x"]);
      expect(r.error).toContain("{{employee_nmae}}");
    }
  });

  test("rejects stray braces and empty text", () => {
    expect(validateTemplate("Dear {{employee_name}} }").ok).toBe(false);
    expect(validateTemplate("Dear {employee_name}").ok).toBe(false);
    expect(validateTemplate("   ").ok).toBe(false);
  });

  test("flags a salary template", () => {
    const r = validateTemplate("Pay {{monthly_salary}}");
    expect(r.ok && r.usesSalary).toBe(true);
  });

  test("extractPlaceholders is empty for plain text", () => {
    expect(extractPlaceholders("no fields here")).toEqual([]);
  });
});

describe("renderLetter", () => {
  test("fills every occurrence", () => {
    expect(
      renderLetter(
        "{{employee_name}} / {{employee_name}} ({{designation}})",
        vars,
        {
          canViewSalary: false,
        },
      ),
    ).toBe("Asha Rao / Asha Rao (Analyst)");
  });

  test("a missing value throws and names the field instead of printing a blank", () => {
    expect(() =>
      renderLetter("{{employee_name}} {{last_working_day}}", vars, {
        canViewSalary: false,
      }),
    ).toThrow(/Last working day/);
    expect(() =>
      renderLetter(
        "{{designation}}",
        { designation: "  " },
        { canViewSalary: false },
      ),
    ).toThrow(/Designation/);
  });

  test("an unknown placeholder throws and never prints {{x}}", () => {
    expect(() =>
      renderLetter("Hi {{nope}}", vars, { canViewSalary: true }),
    ).toThrow(/Unknown placeholder/);
  });

  test("a salary placeholder is refused without salary access", () => {
    expect(() =>
      renderLetter("Pay {{monthly_salary}}", vars, { canViewSalary: false }),
    ).toThrow(/salary/i);
  });

  test("a salary placeholder renders with salary access", () => {
    expect(
      renderLetter("Pay {{monthly_salary}}", vars, { canViewSalary: true }),
    ).toBe("Pay INR 50,000.00");
  });
});

describe("snapshotVariables", () => {
  test("keeps the used values and drops salary", () => {
    expect(
      snapshotVariables("{{employee_name}} {{monthly_salary}}", vars),
    ).toEqual({ employee_name: "Asha Rao" });
  });
});

describe("formatting", () => {
  test("dates read as the IST calendar day", () => {
    expect(formatLetterDate("2026-04-09")).toBe("9 April 2026");
    // 20:00 UTC on 31 Dec is already 1 Jan 01:30 in IST.
    expect(formatLetterDate("2026-12-31T20:00:00Z")).toBe("1 January 2027");
    expect(formatLetterDate(new Date("2026-06-15T10:00:00Z"))).toBe(
      "15 June 2026",
    );
    expect(formatLetterDate(null)).toBe("");
    expect(formatLetterDate("not a date")).toBe("");
  });

  test("money uses Indian grouping and two decimals", () => {
    expect(formatLetterMoney(1234567.5)).toBe("INR 12,34,567.50");
    expect(formatLetterMoney(null)).toBe("");
  });

  test("letter numbers are zero padded per type", () => {
    expect(formatLetterNumber("offer", 2026, 7)).toBe("OFF/2026/0007");
    expect(formatLetterNumber("relieving", 2026, 12345)).toBe("REL/2026/12345");
    expect(formatLetterNumber("experience", 2027, 1)).toBe("EXP/2027/0001");
    expect(formatLetterNumber("appointment", 2027, 1)).toBe("APP/2027/0001");
  });
});

describe("letterEligibilityError", () => {
  test("offer and appointment letters need no offboarding status", () => {
    expect(letterEligibilityError("offer", "active")).toBeNull();
    expect(letterEligibilityError("appointment", "active")).toBeNull();
  });

  test("experience and relieving letters need serving notice or later", () => {
    for (const type of ["experience", "relieving"] as const) {
      expect(letterEligibilityError(type, "active")).not.toBeNull();
      expect(letterEligibilityError(type, null)).not.toBeNull();
      for (const s of [
        "notice_period",
        "clearance_pending",
        "settlement_drafted",
        "settled_and_archived",
      ])
        expect(letterEligibilityError(type, s)).toBeNull();
    }
  });
});

describe("wrapLetterText", () => {
  test("wraps long lines and keeps paragraph gaps", () => {
    const lines = wrapLetterText("aaa bbb ccc\n\nddd eee", 7);
    expect(lines).toEqual(["aaa bbb", "ccc", "", "ddd eee"]);
  });
});
