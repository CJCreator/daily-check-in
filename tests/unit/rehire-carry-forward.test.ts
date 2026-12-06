/**
 * Rehire carry-forward floor: a rehired person's leave from the earlier period of service was
 * settled at that exit, so nothing is carried into a year from a year before
 * employees.service_start_date (migration 0130). Covers first-time row creation, the year-end
 * rollover, the recalculation after a change in an old year, and codes without a monthly allowance.
 */
import { describe, expect, it } from "bun:test";

import {
  carryAllowedIntoYear,
  getOrInitializeLeaveBalance,
  recalculateCarryForward,
  resetLeaveBalancesForRehire,
  restoreLeaveConsumption,
  rolloverAnnualBalances,
} from "../../src/lib/leave-balance.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

const CL = "code-cl";
const EL = "code-el"; // no monthly allowance: granted by hand
const EMP = "emp-rehired";

function setup(serviceStartDate: string | null) {
  const db = new InMemoryTestDatabase();
  db.tables.employees.push({
    id: EMP,
    active: true,
    team_id: null,
    join_date: "2020-01-01",
    service_start_date: serviceStartDate,
  });
  db.tables.leave_rules.push(
    {
      code_id: CL,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 10,
      requires_balance_check: true,
    },
    {
      code_id: EL,
      team_id: null,
      monthly_allowance: 0,
      annual_quota: null,
      max_carry_forward: 30,
      requires_balance_check: true,
    },
  );
  // Earlier period of service: 2025 closing balances (already encashed at that exit).
  db.tables.leave_balances.push(
    {
      id: "cl-2025",
      employee_id: EMP,
      code_id: CL,
      year: 2025,
      carried_forward_days: 2,
      accrued_days: 8,
      used_days: 4,
    },
    {
      id: "el-2025",
      employee_id: EMP,
      code_id: EL,
      year: 2025,
      carried_forward_days: 0,
      accrued_days: 15,
      used_days: 0,
    },
  );
  return { db, client: db.createSupabaseClient() };
}

type Row = Record<string, unknown>;

describe("carryAllowedIntoYear", () => {
  it("allows carry only from a year inside the current period of service", () => {
    expect(carryAllowedIntoYear(2026, "2026-03-01")).toBe(false);
    expect(carryAllowedIntoYear(2027, "2026-03-01")).toBe(true);
    expect(carryAllowedIntoYear(2027, "2027-01-05")).toBe(false);
    expect(carryAllowedIntoYear(2025, "2026-03-01")).toBe(false);
  });
  it("no service start (never rehired, or before 0130) means no floor", () => {
    expect(carryAllowedIntoYear(2026, null)).toBe(true);
    expect(carryAllowedIntoYear(2026, undefined)).toBe(true);
    expect(carryAllowedIntoYear(2026, "")).toBe(true);
  });
});

describe("rehire carry-forward", () => {
  it("a new row in the rehire year carries nothing, for codes with and without a monthly allowance", async () => {
    const { client } = setup("2026-03-01");
    const cl = await getOrInitializeLeaveBalance(client, EMP, 2026, CL);
    const el = await getOrInitializeLeaveBalance(client, EMP, 2026, EL);
    expect(cl.carried_forward_days).toBe(0);
    expect(el.carried_forward_days).toBe(0);
  });

  it("someone never rehired still carries as before", async () => {
    const { client } = setup(null);
    const cl = await getOrInitializeLeaveBalance(client, EMP, 2026, CL);
    const el = await getOrInitializeLeaveBalance(client, EMP, 2026, EL);
    expect(cl.carried_forward_days).toBe(6);
    expect(el.carried_forward_days).toBe(15);
  });

  it("after the rehire reset, an allowance-less code created later still starts at 0", async () => {
    const { db, client } = setup("2026-03-01");
    await resetLeaveBalancesForRehire(client, EMP, "2026-03-01", {
      year: 2026,
      month: 3,
    });
    const cl = db.tables.leave_balances.find(
      (r: Row) => r.code_id === CL && r.year === 2026,
    );
    expect(Number(cl.carried_forward_days)).toBe(0);
    expect(
      db.tables.leave_balances.some(
        (r: Row) => r.code_id === EL && r.year === 2026,
      ),
    ).toBe(false);
    const el = await getOrInitializeLeaveBalance(client, EMP, 2026, EL);
    expect(el.carried_forward_days).toBe(0);
  });

  it("a restore on the old year's row does not overwrite the rehire year's carry of 0", async () => {
    const { db, client } = setup("2026-03-01");
    await resetLeaveBalancesForRehire(client, EMP, "2026-03-01", {
      year: 2026,
      month: 3,
    });
    await restoreLeaveConsumption(client, EMP, 2025, 2, CL);
    await recalculateCarryForward(client, EMP, EL, 2025);
    const cl = db.tables.leave_balances.find(
      (r: Row) => r.code_id === CL && r.year === 2026,
    );
    expect(Number(cl.carried_forward_days)).toBe(0);
    // The old year's own row did change (the restore itself is not blocked).
    const old = db.tables.leave_balances.find((r: Row) => r.id === "cl-2025");
    expect(Number(old.used_days)).toBe(2);
  });

  it("a change inside the current period of service still flows into the next year", async () => {
    const { db, client } = setup("2026-03-01");
    db.tables.leave_balances.push(
      {
        id: "cl-2026",
        employee_id: EMP,
        code_id: CL,
        year: 2026,
        carried_forward_days: 0,
        accrued_days: 5,
        used_days: 3,
      },
      {
        id: "cl-2027",
        employee_id: EMP,
        code_id: CL,
        year: 2027,
        carried_forward_days: 2,
        accrued_days: 0,
        used_days: 0,
      },
    );
    await restoreLeaveConsumption(client, EMP, 2026, 1, CL);
    const next = db.tables.leave_balances.find((r: Row) => r.id === "cl-2027");
    expect(Number(next.carried_forward_days)).toBe(3);
  });

  it("the year-end rollover carries nothing into the year a later rehire starts", async () => {
    const { db, client } = setup("2026-01-05");
    // Rehired with service starting 2026-01-05; the 2025 rows are from the earlier stint.
    await rolloverAnnualBalances(client, 2025, 2026);
    const rows = db.tables.leave_balances.filter((r: Row) => r.year === 2026);
    expect(rows.length).toBe(2);
    for (const r of rows) expect(Number(r.carried_forward_days)).toBe(0);
  });

  it("backdated rehire: nothing is carried out of the mixed start year", async () => {
    // Exit Oct 2025, rehire recorded Jan 2026 with service from 2025-11-15. The 2025 rows hold
    // both stints; the rehire reset only touched 2026.
    const { db, client } = setup("2025-11-15");
    db.tables.employees[0].rehired_at = "2026-01-10T04:00:00.000Z";
    await resetLeaveBalancesForRehire(client, EMP, "2025-11-15", {
      year: 2026,
      month: 1,
    });
    const cl = db.tables.leave_balances.find(
      (r: Row) => r.code_id === CL && r.year === 2026,
    );
    expect(Number(cl.carried_forward_days)).toBe(0);
    // A restore in 2025 does not push the mixed balance into 2026.
    await restoreLeaveConsumption(client, EMP, 2025, 2, CL);
    const after = db.tables.leave_balances.find(
      (r: Row) => r.code_id === CL && r.year === 2026,
    );
    expect(Number(after.carried_forward_days)).toBe(0);
    // A code without a monthly allowance created later in 2026 starts at 0 too.
    const el = await getOrInitializeLeaveBalance(client, EMP, 2026, EL);
    expect(el.carried_forward_days).toBe(0);
    // Carry from 2026 (fully inside the new stint) into 2027 still works.
    expect(
      carryAllowedIntoYear(2027, "2025-11-15", "2026-01-10T04:00:00.000Z"),
    ).toBe(true);
  });

  it("rehire recorded in the start year is not treated as backdated", () => {
    expect(
      carryAllowedIntoYear(2027, "2026-03-01", "2026-02-20T10:00:00.000Z"),
    ).toBe(true);
    // 31 Dec 2025 20:00 UTC is 1 Jan 2026 in IST: recorded in a later year than a 2025 start.
    expect(
      carryAllowedIntoYear(2026, "2025-12-20", "2025-12-31T20:00:00.000Z"),
    ).toBe(false);
    expect(
      carryAllowedIntoYear(2026, "2025-12-20", "2025-12-31T10:00:00.000Z"),
    ).toBe(true);
  });

  it("the year-end rollover is unchanged for someone never rehired", async () => {
    const { db, client } = setup(null);
    await rolloverAnnualBalances(client, 2025, 2026);
    const cl = db.tables.leave_balances.find(
      (r: Row) => r.code_id === CL && r.year === 2026,
    );
    expect(Number(cl.carried_forward_days)).toBe(6);
  });
});
