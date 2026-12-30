/** A run reads only the requested days of people with leave, not the company's year of attendance. */
import { describe, expect, it } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { loadLeavePools } from "@/lib/payroll-inputs.server";

const CODES = [
  { id: "code-cl", short_code: "CL", day_weight: 1 },
  { id: "code-p", short_code: "P", day_weight: 1 },
];
const TREATMENTS = {
  CL: { treatment: "leave_deduction" as const },
  P: { treatment: "paid_working" as const },
};
const date = (n: number) =>
  new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

/** `people` people with a balance, each present every day, with three requested days of their own. */
function company(people: number) {
  const db = new InMemoryTestDatabase();
  for (let p = 0; p < people; p++) {
    const id = `00000000-0000-4000-8000-${String(p).padStart(12, "0")}`;
    db.tables.employees.push({ id, team_id: null });
    db.tables.leave_balances.push({
      id: `b-${p}`,
      employee_id: id,
      code_id: "code-cl",
      year: 2026,
      accrued_days: 10,
      carried_forward_days: 0,
      used_days: 0,
    });
    for (let d = 0; d < 60; d++)
      db.tables.attendance_entries.push({
        id: `a-${p}-${d}`,
        employee_id: id,
        date: date(d),
        code_id: "code-p",
        slot: "full_day",
        approval_state: "approved",
      });
    // The first of the three was worked; the other two have no attendance.
    for (const d of [p % 50, 100 + (p % 50), 200 + (p % 50)])
      db.tables.leave_requests.push({
        id: `r-${p}-${d}`,
        employee_id: id,
        date: date(d),
        code_id: "code-cl",
        status: "approved",
        slot: "full_day",
      });
  }
  return db;
}

describe("days worked on asked-for leave", () => {
  it("are found without reading everyone's attendance", async () => {
    const db = company(150);
    const client: any = db.createClient();
    let attendanceRows = 0;
    let attendanceReads = 0;
    const from = client.from.bind(client);
    client.from = (table: string) => {
      const query: any = from(table);
      if (table === "attendance_entries") {
        const then = query.then.bind(query);
        query.then = (ok: any, no: any) =>
          then((result: any) => {
            attendanceReads++;
            attendanceRows += result.data?.length ?? 0;
            return ok(result);
          }, no);
      }
      return query;
    };

    const { pools } = await loadLeavePools(client, {
      codes: CODES,
      codeTreatmentMap: TREATMENTS,
      year: 2026,
      from: "2026-12-01",
      asOf: "2026-12-31",
    });

    for (const perCode of pools.values())
      expect(perCode.get("code-cl")?.used).toBe(2);
    // One worked day per person, and one read for leave marked on attendance.
    expect(attendanceRows).toBe(150);
    expect(attendanceReads).toBeLessThan(20);
  });
});
