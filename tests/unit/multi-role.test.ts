import test from "node:test";
import assert from "node:assert/strict";

import { assertRoleRemovable } from "../../src/lib/employee.functions";

// D6/F93: setEmployeeRole used to delete every role and insert exactly one,
// so the People screen couldn't offer a checkbox-style "Manager + Team
// Lead" control. addEmployeeRole/removeEmployeeRole (additive/idempotent)
// replace it; assertRoleRemovable holds their two guardrails as pure logic.

test("D6: removing a role the person doesn't hold is a no-op (idempotent), not an error", () => {
  assert.doesNotThrow(() =>
    assertRoleRemovable(["manager"], "team_lead", Infinity),
  );
});

test("D6: a person must always hold at least one role", () => {
  assert.throws(
    () => assertRoleRemovable(["manager"], "manager", Infinity),
    /only role/,
  );
  // Multi-role: removing one of several is fine.
  assert.doesNotThrow(() =>
    assertRoleRemovable(["manager", "team_lead"], "team_lead", Infinity),
  );
});

test("D6: the last active HR Admin cannot be demoted", () => {
  assert.throws(
    () => assertRoleRemovable(["hr_admin", "manager"], "hr_admin", 1),
    /last active HR Admin/,
  );
  assert.doesNotThrow(() =>
    assertRoleRemovable(["hr_admin", "manager"], "hr_admin", 2),
  );
});

test("D6: a Manager + Team Lead person can lose either role and keep the other", () => {
  assert.doesNotThrow(() =>
    assertRoleRemovable(["manager", "team_lead"], "manager", Infinity),
  );
  assert.doesNotThrow(() =>
    assertRoleRemovable(["manager", "team_lead"], "team_lead", Infinity),
  );
});
