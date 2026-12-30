import { describe, expect, it } from "bun:test";

import {
  asRole,
  testDbUrl,
  type DbRole,
  type Fixture,
} from "../fixtures/real-db";

/** The signed-in person, a colleague, and one row of everything Home reads for each of them. */
async function seed(tx: any, f: Fixture) {
  for (const id of [f.employeeId, f.colleagueEmployeeId]) {
    await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
             VALUES (${id}, '2030-03-05', ${f.attendanceCodeId})`;
    const [session] = await tx`
      INSERT INTO public.work_sessions (employee_id, date, check_in_at)
      VALUES (${id}, '2030-03-05', '2030-03-05T04:00:00Z') RETURNING id`;
    await tx`INSERT INTO public.work_breaks (session_id, employee_id, started_at)
             VALUES (${session.id}, ${id}, '2030-03-05T07:00:00Z')`;
  }
}

const read = (role: DbRole) =>
  asRole(
    role,
    async (tx, f) => {
      const [row] = await tx`
        SELECT public.home_bootstrap('2030-03-05', '2030-03-01', '2030-03-31') AS home`;
      return { home: row.home, f };
    },
    { extraSeed: seed },
  );

describe.skipIf(!testDbUrl)("home_bootstrap (0156)", () => {
  it("returns only the caller's own rows", async () => {
    const { home, f } = await read("authenticated");
    expect(home.employee_id).toBe(f.employeeId);
    expect(home.entries).toHaveLength(1);
    expect(home.entries[0]).toMatchObject({
      employee_id: f.employeeId,
      date: "2030-03-05",
      slot: "full_day",
    });
    expect(home.sessions).toHaveLength(1);
    expect(home.sessions[0].employee_id).toBe(f.employeeId);
    expect(home.breaks).toHaveLength(1);
    for (const key of ["requests", "balances", "comp_off"])
      for (const row of home[key]) expect(row.employee_id).toBe(f.employeeId);
    expect(home.codes.length).toBeGreaterThan(0);
  });

  it("refuses a visitor who is not signed in", async () => {
    await expect(read("anon")).rejects.toThrow(/permission denied/);
  });
});
