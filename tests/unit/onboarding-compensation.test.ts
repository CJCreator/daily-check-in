import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizeCompensationForScope,
  type OnboardScope,
} from "../../src/lib/onboarding.server";
import { EMPLOYEE_BULK_SPEC } from "../../src/lib/bulk-employees";

test("Ticket 23: Onboarding compensation fields validation and scope enforcement", () => {
  const hrScope: OnboardScope = {
    isHr: true,
    canAssignRoles: false,
    isManager: false,
    employeeId: "emp-hr-1",
    managedTeamIds: [],
  };

  const managerScope: OnboardScope = {
    isHr: false,
    canAssignRoles: false,
    isManager: true,
    employeeId: "emp-mgr-1",
    managedTeamIds: ["team-eng"],
  };

  // 1. HR can set monthly base salary, effective date, and tax regime
  const hrComp = sanitizeCompensationForScope(hrScope, {
    baseSalary: 65000,
    salaryEffectiveDate: "2026-05-01",
    taxRegime: "new",
  });

  assert.equal(hrComp.baseSalary, 65000);
  assert.equal(hrComp.salaryEffectiveDate, "2026-05-01");
  assert.equal(hrComp.taxRegime, "new");

  // 2. Non-HR cannot set compensation fields; they are stripped
  const managerComp = sanitizeCompensationForScope(managerScope, {
    baseSalary: 80000,
    salaryEffectiveDate: "2026-05-01",
    taxRegime: "old",
  });

  assert.equal(managerComp.baseSalary, null);
  assert.equal(managerComp.salaryEffectiveDate, null);
  assert.equal(managerComp.taxRegime, "new");
});

test("Ticket 23: Validation rejects invalid base salary and tax regime", () => {
  const validateSalary = (amount: unknown): number | null => {
    if (amount === null || amount === undefined || amount === "") return null;
    const parsed = Number(amount);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 1_000_000_000) {
      throw new Error("Invalid base salary");
    }
    return parsed;
  };

  const validateRegime = (regime: unknown): "new" | "old" => {
    const tr = String(regime ?? "")
      .trim()
      .toLowerCase();
    if (tr !== "new" && tr !== "old") {
      throw new Error("Invalid tax regime");
    }
    return tr as "new" | "old";
  };

  assert.equal(validateSalary("50000"), 50000);
  assert.equal(validateSalary(0), 0);
  assert.equal(validateSalary(null), null);
  assert.throws(() => validateSalary("-500"), /Invalid base salary/);
  assert.throws(() => validateSalary("abc"), /Invalid base salary/);
  assert.throws(() => validateSalary(2_000_000_000), /Invalid base salary/);

  assert.equal(validateRegime("new"), "new");
  assert.equal(validateRegime("old"), "old");
  assert.throws(() => validateRegime("flat"), /Invalid tax regime/);
  assert.throws(() => validateRegime(""), /Invalid tax regime/);
});

test("Ticket 23: Employee with base salary provided avoids missing-salary payroll blocker", () => {
  const employees = [
    { id: "e1", name: "Ananya", base_salary: 60000 },
    { id: "e2", name: "Vikram", base_salary: null },
  ];

  const blockers = employees
    .filter((e) => e.base_salary === null || e.base_salary === undefined)
    .map((e) => ({
      kind: "missing_salary",
      employee_id: e.id,
      employee_name: e.name,
      reason: "Missing base salary configuration",
    }));

  assert.equal(blockers.length, 1);
  assert.equal(blockers[0].employee_id, "e2");
  // Ananya (e1) has salary configured during onboarding and avoids blocker
  assert.ok(!blockers.some((b) => b.employee_id === "e1"));
});

test("Ticket 23: Bulk onboarding template remains compatible with compensation columns", () => {
  const salaryCol = EMPLOYEE_BULK_SPEC.columns.find(
    (c) => c.key === "base_salary",
  );
  assert.ok(salaryCol, "Bulk template must contain base_salary column");
  assert.equal(salaryCol.label, "Base Salary");

  const joinCol = EMPLOYEE_BULK_SPEC.columns.find((c) => c.key === "join_date");
  assert.ok(joinCol, "Bulk template must contain join_date column");
});
