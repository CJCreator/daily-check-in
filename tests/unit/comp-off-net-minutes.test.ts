import { describe, expect, test } from "bun:test";

import { creditCompOffIfEligible } from "@/lib/leave-balance.server";
import { fakeDb, type Row } from "./job-fakes";

// Issue 40: 10:00 to 14:10 with an hour's break is 3h10m of work, under the 4-hour minimum.
const HOLIDAY = "2026-11-10";
const IN = `${HOLIDAY}T10:00:00+05:30`;
const OUT = `${HOLIDAY}T14:10:00+05:30`;

function credit(session: Row) {
  const fake = fakeDb({
    attendance_codes: [
      { id: "p", short_code: "P", payroll_treatment: "paid_working" },
      { id: "ccl", short_code: "CCL", is_comp_off_credit_target: true },
    ],
    employees: [{ id: "emp-1", team_id: null, location_id: null }],
    company_holidays: [
      { id: "h", date: HOLIDAY, is_optional: false, location_id: null },
    ],
    work_sessions: [
      {
        id: "s",
        employee_id: "emp-1",
        date: HOLIDAY,
        check_in_at: IN,
        check_out_at: OUT,
        ...session,
      },
    ],
    comp_off_credits: [],
  });
  return creditCompOffIfEligible(fake.client as never, {
    employeeId: "emp-1",
    date: HOLIDAY,
    codeShortCode: "P",
    checkInAt: IN,
    checkOutAt: OUT,
  });
}

describe("comp-off minimum hours", () => {
  test("breaks do not count", async () => {
    const res = await credit({ worked_minutes: 190, break_minutes: 60 });
    expect(res.reason).toBe("below_min_hours");
  });

  test("breaks do not count when only the break total is stored", async () => {
    const res = await credit({ worked_minutes: null, break_minutes: 60 });
    expect(res.reason).toBe("below_min_hours");
  });

  test("four net hours still qualify", async () => {
    const res = await credit({ worked_minutes: 250, break_minutes: 0 });
    expect(res.reason).toBe("pending_approval");
  });
});
