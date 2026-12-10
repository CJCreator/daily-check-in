import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const dialog = readFileSync(
  join(root, "src/components/EmployeeProfileDialog.tsx"),
  "utf8",
);
const page = readFileSync(
  join(root, "src/routes/_authenticated/employees.tsx"),
  "utf8",
);

describe("EmployeeProfileDialog pay block", () => {
  test("does not read revoked pay columns from the employee row", () => {
    expect(dialog).not.toMatch(/employee\.base_salary/);
    expect(dialog).not.toMatch(/employee\.tax_regime/);
    expect(dialog).not.toMatch(/EmployeeWithPay/);
  });

  test("takes base salary as a prop and formats it with formatRupees", () => {
    expect(dialog).toMatch(/baseSalary\?: number \| null/);
    expect(dialog).toMatch(/formatRupees\(baseSalary\)/);
    expect(dialog).toContain('"Not set"');
    expect(dialog).not.toContain("Not configured");
  });

  test("never labels join_date as the salary effective date", () => {
    expect(dialog).not.toMatch(/Salary Effective Date/i);
    expect(dialog).not.toMatch(/Tax Regime/i);
  });

  test("employees page passes the HR-loaded salary into the dialog", () => {
    expect(page).toMatch(/baseSalary=\{[\s\S]*salaryByEmployee\.get\(/);
  });
});
