import * as bunTest from "bun:test";
import { describe, it, expect, beforeEach, afterEach } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import {
  OPTIONAL_HOLIDAY_CODE_KEY,
  claimOptionalHolidayCore,
  findApprovedLeaveOnDate,
  resolveOptionalHolidayCodeId,
  setOptionalHolidayCodeCore,
} from "@/lib/holidays.functions";
import {
  expireStaleCompOffCredits,
  recordLeaveConsumption,
  restoreLeaveConsumption,
} from "@/lib/leave-balance.server";
import { describeLeaveOnHoliday } from "@/features/holidays/types";

const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};

const EMP = TEST_IDS.employees.employee;
const CL = TEST_IDS.codes.requiresApproval;
const HOLIDAY_ID = "hol-opt-rules";
const HOLIDAY_DATE = "2026-10-20";

/** One row of an in-memory table; the tests read and write fields by name. */
type Row = Record<string, unknown>;
type TestClient = ReturnType<InMemoryTestDatabase["createSupabaseClient"]>;

describe("Optional holiday claims use only the code HR designates", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;
  const context = {
    supabase: null as TestClient | null,
    userId: TEST_IDS.users.employee,
  };

  beforeEach(async () => {
    setSystemTime(new Date("2026-10-01T06:00:00.000Z"));
    db = new InMemoryTestDatabase();
    await seedDatabase(db);
    client = db.createSupabaseClient();
    context.supabase = client;
    db.tables.company_holidays = [
      ...db.tables.company_holidays,
      {
        id: HOLIDAY_ID,
        name: "Floating Festival",
        date: HOLIDAY_DATE,
        is_optional: true,
        year: 2026,
      },
    ];
  });
  afterEach(() => setSystemTime());

  it("refuses the claim, with a plain message, until HR picks a code", async () => {
    await expect(
      claimOptionalHolidayCore({ holidayId: HOLIDAY_ID, context }),
    ).rejects.toThrow(
      /HR hasn't chosen which leave type optional holidays use/,
    );
    // Nothing was created, and nothing fell back to CL.
    expect(
      db.tables.leave_requests.filter((r: Row) =>
        String(r.note ?? "").startsWith("Optional Holiday:"),
      ),
    ).toHaveLength(0);
  });

  it("uses the designated code, not CL", async () => {
    db.tables.attendance_codes.push({
      id: "code-oh",
      short_code: "OH",
      label: "Optional Holiday",
      archived: false,
      requires_approval: true,
      payroll_treatment: "paid",
    });
    // Give the new code the same approval route CL has.
    for (const chain of db.tables.approval_chains.filter(
      (c: Row) => c.code_id === CL,
    )) {
      const newId = `${chain.id}-oh`;
      db.tables.approval_chains.push({
        ...chain,
        id: newId,
        code_id: "code-oh",
      });
      for (const st of db.tables.approval_chain_stages.filter(
        (s: Row) => s.chain_id === chain.id,
      )) {
        db.tables.approval_chain_stages.push({
          ...st,
          id: `${st.id}-oh`,
          chain_id: newId,
        });
      }
    }
    await setOptionalHolidayCodeCore(client, "code-oh");
    expect(await resolveOptionalHolidayCodeId(client)).toBe("code-oh");

    const res = await claimOptionalHolidayCore({
      holidayId: HOLIDAY_ID,
      context,
    });
    const req = db.tables.leave_requests.find(
      (r: Row) => r.id === (res as { requestId: string }).requestId,
    );
    expect(req.code_id).toBe("code-oh");
    expect(req.code_id).not.toBe(CL);
  });

  it("refuses when the designated code needs no approval or is archived", async () => {
    db.tables.attendance_codes.push({
      id: "code-free",
      short_code: "FR",
      label: "Free",
      archived: false,
      requires_approval: false,
    });
    await expect(
      setOptionalHolidayCodeCore(client, "code-free"),
    ).rejects.toThrow(/need approval/);
    await expect(setOptionalHolidayCodeCore(client, "nope")).rejects.toThrow(
      /not found/,
    );

    // HR chose a code that was archived afterwards.
    db.tables.app_config = [{ key: OPTIONAL_HOLIDAY_CODE_KEY, value: CL }];
    const cl = db.tables.attendance_codes.find((c: Row) => c.id === CL);
    cl.archived = true;
    await expect(
      claimOptionalHolidayCore({ holidayId: HOLIDAY_ID, context }),
    ).rejects.toThrow(/no longer available/);
  });

  it("refuses an optional holiday dated before the join date", async () => {
    db.tables.app_config = [{ key: OPTIONAL_HOLIDAY_CODE_KEY, value: CL }];
    const emp = db.tables.employees.find((e: Row) => e.id === EMP);
    emp.join_date = "2026-11-01";
    await expect(
      claimOptionalHolidayCore({ holidayId: HOLIDAY_ID, context }),
    ).rejects.toThrow(
      "You can't request leave before your join date (2026-11-01).",
    );
  });
});

describe("Saving a holiday lists approved leave on that date", () => {
  it("lists names and dates, filtered by location, without changing anything", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      { id: "e1", name: "Asha", location_id: "loc-a" },
      { id: "e2", name: "Bala", location_id: "loc-b" },
    ];
    db.tables.leave_requests = [
      { id: "r1", employee_id: "e1", date: "2027-01-26", status: "approved" },
      { id: "r2", employee_id: "e2", date: "2027-01-26", status: "approved" },
      { id: "r3", employee_id: "e1", date: "2027-01-26", status: "pending" },
      { id: "r4", employee_id: "e1", date: "2027-01-27", status: "approved" },
    ];
    const client = db.createSupabaseClient();
    const all = await findApprovedLeaveOnDate(client, "2027-01-26", null);
    expect(all).toEqual([
      { employeeName: "Asha", date: "2027-01-26" },
      { employeeName: "Bala", date: "2027-01-26" },
    ]);
    const onlyA = await findApprovedLeaveOnDate(client, "2027-01-26", "loc-a");
    expect(onlyA).toEqual([{ employeeName: "Asha", date: "2027-01-26" }]);
    expect(db.tables.leave_requests.map((r: Row) => r.status)).toEqual([
      "approved",
      "approved",
      "pending",
      "approved",
    ]);
    expect(describeLeaveOnHoliday(all)).toContain("Asha (2027-01-26)");
    expect(describeLeaveOnHoliday([])).toBeNull();
  });
});

describe("Carry-forward recalculates when last year's leave changes", () => {
  let db: InMemoryTestDatabase;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    db.tables.attendance_codes = [
      { id: "c1", short_code: "CL", is_comp_off_credit_target: false },
    ];
    db.tables.leave_rules = [
      { code_id: "c1", team_id: null, max_carry_forward: 5 },
    ];
    db.tables.employees = [{ id: "e1", team_id: null }];
    db.tables.leave_balances = [
      {
        id: "b26",
        employee_id: "e1",
        code_id: "c1",
        year: 2026,
        carried_forward_days: 0,
        accrued_days: 10,
        used_days: 4,
      },
      {
        id: "b27",
        employee_id: "e1",
        code_id: "c1",
        year: 2027,
        carried_forward_days: 5,
        accrued_days: 0,
        used_days: 0,
      },
    ];
  });
  const carry = () =>
    db.tables.leave_balances.find((b: Row) => b.id === "b27")
      .carried_forward_days;

  it("shrinks the carry when more December leave is approved", async () => {
    // closing 6 -> capped 5. Using 3 more gives closing 3.
    await recordLeaveConsumption(
      db.createSupabaseClient(),
      "e1",
      2026,
      3,
      "c1",
    );
    expect(carry()).toBe(3);
  });

  it("grows it back (up to the cap) when December leave is cancelled", async () => {
    await recordLeaveConsumption(
      db.createSupabaseClient(),
      "e1",
      2026,
      3,
      "c1",
    );
    await restoreLeaveConsumption(
      db.createSupabaseClient(),
      "e1",
      2026,
      3,
      "c1",
    );
    expect(carry()).toBe(5);
  });

  it("leaves next year alone when it has no row yet", async () => {
    db.tables.leave_balances = db.tables.leave_balances.filter(
      (b: Row) => b.year === 2026,
    );
    await recordLeaveConsumption(
      db.createSupabaseClient(),
      "e1",
      2026,
      1,
      "c1",
    );
    expect(db.tables.leave_balances).toHaveLength(1);
  });
});

describe("Comp-off expiry handles half-day usage", () => {
  const setup = (used: number) => {
    const db = new InMemoryTestDatabase();
    db.tables.comp_off_credits = [
      {
        id: "k1",
        employee_id: "e1",
        code_id: "c1",
        date: "2026-01-01",
        expires_on: "2026-02-01",
        status: "approved",
      },
      {
        id: "k2",
        employee_id: "e1",
        code_id: "c1",
        date: "2026-01-02",
        expires_on: "2026-02-02",
        status: "approved",
      },
    ];
    db.tables.leave_balances = [
      {
        id: "b1",
        employee_id: "e1",
        code_id: "c1",
        year: 2026,
        carried_forward_days: 0,
        accrued_days: 2,
        used_days: used,
      },
    ];
    return db;
  };

  it("a half-used credit loses only its unused half", async () => {
    const db = setup(0.5);
    const r = await expireStaleCompOffCredits(
      db.createSupabaseClient(),
      "2026-06-01",
    );
    expect(r.decrementedDays).toBe(1.5);
    expect(db.tables.leave_balances[0].accrued_days).toBe(0.5);
  });

  it("whole-day usage still works as before", async () => {
    const db = setup(1);
    const r = await expireStaleCompOffCredits(
      db.createSupabaseClient(),
      "2026-06-01",
    );
    expect(r.decrementedDays).toBe(1);
    expect(
      db.tables.comp_off_credits.find((c: Row) => c.id === "k1").status,
    ).toBe("approved");
  });
});
