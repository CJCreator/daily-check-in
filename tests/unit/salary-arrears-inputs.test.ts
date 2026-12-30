/** Item 4: what a paid month is priced from matches what a payroll run reads. */
import { expect, test } from "bun:test";

import { loadArrearsInputs } from "../../src/lib/salary-arrears.server";

const day = (n: number) => `2026-09-${String(n).padStart(2, "0")}`;

function fakeDb(tables: Record<string, unknown>, failing?: string) {
  return {
    from: (table: string) => {
      const answer = {
        data: table === failing ? null : (tables[table] ?? []),
        error: table === failing ? { message: "down" } : null,
      };
      const q: any = new Proxy(
        {},
        {
          get: (_t, key) =>
            key === "then"
              ? (ok: (v: unknown) => unknown) => ok(answer)
              : () => q,
        },
      );
      return q;
    },
  };
}

const tables = {
  employees: {
    team_id: null,
    location_id: null,
    join_date: "2026-04-01",
    exit_date: null,
  },
  attendance_codes: [
    {
      id: "p",
      short_code: "P",
      payroll_treatment: "paid_working",
      day_weight: 1,
    },
    {
      id: "x",
      short_code: "LOP",
      payroll_treatment: "unpaid_loss_of_pay",
      day_weight: 1,
    },
  ],
  attendance_entries: Array.from({ length: 30 }, (_, i) => ({
    employee_id: "e1",
    date: day(i + 1),
    code_id: i < 10 ? "x" : "p",
    approval_state: i === 29 ? "applied" : "approved",
    slot: "full_day",
  })),
  company_holidays: [{ date: day(17), location_id: null }],
};
const run = {
  id: "sep",
  period_start: day(1),
  period_end: day(30),
  rule_snapshot: null,
  calculated_at: "2026-09-25T10:00:00Z",
  overtimeHours: 10,
};

test("approved days, approved overtime and only the days counted when the run was calculated", async () => {
  const input = (await loadArrearsInputs(fakeDb(tables), "e1", [run])).get(
    "sep",
  )!;
  expect(input.approvedOtHours).toBe(10);
  expect(input.scopedDays).toBe(25);
  expect(input.fullPeriod).toBe(true);
  expect(input.calendarDaysInPeriod).toBe(30);
  // The day still waiting for approval is not counted.
  expect(input.datedAttendance!.map((d) => d.date)).not.toContain(day(30));
  expect(input.approvedCodes.filter((c) => c === "LOP")).toHaveLength(10);
});

test("a read that fails stops the revision instead of counting as nothing", async () => {
  for (const table of ["employees", "attendance_codes", "company_holidays"])
    await expect(
      loadArrearsInputs(fakeDb(tables, table), "e1", [run]),
    ).rejects.toThrow("Could not load");
});
