import { describe, expect, test } from "bun:test";

import { recalculateCarryForward } from "@/lib/leave-balance.server";
import { fakeDb, type Row } from "./job-fakes";

/** 2026 closes with 2 days and 2027 carries 3, so the recalculation changes it and tells someone. */
async function told(hrPerson: Row) {
  const balance = (year: number, carried: number, accrued: number) => ({
    id: `b-${year}`,
    employee_id: "emp-1",
    code_id: "code-el",
    year,
    carried_forward_days: carried,
    accrued_days: accrued,
    used_days: 0,
  });
  const fake = fakeDb({
    leave_balances: [balance(2026, 0, 2), balance(2027, 3, 0)],
    leave_rules: [
      {
        code_id: "code-el",
        team_id: null,
        carry_forward: true,
        max_carry_forward: 30,
      },
    ],
    attendance_codes: [
      { id: "code-el", short_code: "EL", label: "Earned Leave" },
    ],
    employees: [
      {
        id: "emp-1",
        name: "Meena",
        user_id: "u-1",
        status: "active",
        active: true,
      },
      { id: "emp-hr", name: "Asha", user_id: "u-hr", ...hrPerson },
    ],
    user_roles: [
      { user_id: "u-hr", role: "hr_admin" },
      { user_id: "u-admin", role: "admin" },
    ],
  });
  await recalculateCarryForward(fake.client as never, "emp-1", "code-el", 2026);
  return (fake.tables["notifications"] ?? []).map((n) => n["user_id"]);
}

describe("the notice about a changed carried figure", () => {
  test("goes to HR only", async () => {
    expect(await told({ status: "active", active: true })).toEqual(["u-hr"]);
  });

  test("goes to Admins when no HR person is active", async () => {
    expect(await told({ status: "active", active: false })).toEqual([
      "u-admin",
    ]);
  });
});
