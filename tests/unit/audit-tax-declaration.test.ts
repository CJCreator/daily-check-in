import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { amountProblem, parseAmountText } from "../../src/features/tax/amount";

const form = readFileSync(
  "src/features/tax/components/DeclarationForm.tsx",
  "utf8",
);
const route = readFileSync(
  "src/routes/_authenticated/tax-declaration.tsx",
  "utf8",
);

describe("audit tax declaration", () => {
  it("parses Indian grouped amounts", () => {
    expect(parseAmountText("1,50,000")).toBe(150000);
    expect(parseAmountText("")).toBe(0);
    expect(parseAmountText("abc")).toBeNaN();
    expect(amountProblem("-5")).toBe("Enter zero or more.");
    expect(amountProblem("50,000")).toBeNull();
    expect(amountProblem("x")).toContain("Enter a number");
  });
  it("live comparison reads grouped amounts, never plain Number() (no NaN after blur)", () => {
    expect(form).not.toMatch(/Number\(form\[/);
    expect(form).toContain("function amountOf(");
    expect(form).toContain('section_80c: amountOf(form["section_80c"])');
  });
  it("disables save when pristine and shows the lock banner on top", () => {
    // A first-time declaration can be saved with its defaults.
    expect(form).toContain("disabled={saving || (saved && !dirty)}");
    expect(route).toContain("saved={Boolean(view.updatedAt)}");
    expect(form.indexOf('role="status"')).toBeLessThan(
      form.indexOf("Tax proof check status"),
    );
    expect(form).toContain("onBlur={() => blurAmount(key)}");
  });
  it("uses plain wording, tokens and no raw palette", () => {
    expect(form).not.toMatch(/(emerald|amber)-\d/);
    expect(form).not.toContain("text-[11px]");
    expect(form).toContain('title="The new regime is set by Section 115BAC');
    expect(route).not.toContain("slice(0, 10)");
    expect(route).toContain("SelectTrigger");
  });
});
