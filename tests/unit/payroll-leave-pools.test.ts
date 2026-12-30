/**
 * What payroll counts against the paid leave allowance: how many days had been earned by the end
 * of the period, and how many had been used by then, whether the leave came through a request or
 * HR marked it straight onto attendance.
 */
import { beforeEach, describe, expect, it } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  leaveAvailableForEmployee,
  loadLeavePools,
  leaveUsedAgainstBalance,
} from "@/lib/payroll-inputs.server";

const CL = "code-cl";
const P = "code-p";
const CODES = [
  { id: CL, short_code: "CL", day_weight: 1 },
  { id: P, short_code: "P", day_weight: 1 },
];
const TREATMENTS = {
  CL: { treatment: "leave_deduction" as const },
  P: { treatment: "paid_working" as const },
};

let db: InMemoryTestDatabase;
let nextId = 0;

beforeEach(() => {
  db = new InMemoryTestDatabase();
  nextId = 0;
  db.tables.employees.push({ id: "e1", team_id: null });
});

function balance(accrued: number, carried = 0) {
  db.tables.leave_balances.push({
    id: `b-${nextId++}`,
    employee_id: "e1",
    code_id: CL,
    year: 2026,
    accrued_days: accrued,
    carried_forward_days: carried,
    used_days: 0,
  });
}

const marked = (date: string, slot = "full_day") =>
  db.tables.attendance_entries.push({
    id: `a-${String(nextId++).padStart(3, "0")}`,
    employee_id: "e1",
    date,
    code_id: CL,
    slot,
    approval_state: "approved",
  });

const request = (date: string, slot = "full_day", status = "approved") =>
  db.tables.leave_requests.push({
    id: `r-${String(nextId++).padStart(3, "0")}`,
    employee_id: "e1",
    date,
    code_id: CL,
    slot,
    status,
  });

const credited = (month: number, amount = 1) =>
  db.tables.leave_accrual_log.push({
    id: `l-${String(nextId++).padStart(3, "0")}`,
    employee_id: "e1",
    code_id: CL,
    year: 2026,
    month,
    amount,
  });

async function pool(asOf: string) {
  const { pools } = await loadLeavePools(db.createClient() as any, {
    codes: CODES,
    codeTreatmentMap: TREATMENTS,
    year: 2026,
    from: `${asOf.slice(0, 7)}-01`,
    asOf,
  });
  return pools.get("e1")?.get(CL);
}

/** Days still available to the period that starts after everything before `periodStart`. */
async function availableFor(periodStart: string, periodEnd: string) {
  const { pools, shortCodeById } = await loadLeavePools(
    db.createClient() as any,
    {
      codes: CODES,
      codeTreatmentMap: TREATMENTS,
      year: 2026,
      from: periodStart,
      asOf: periodEnd,
    },
  );
  const datedAttendance = db.tables.attendance_entries
    .filter((e) => e.date >= periodStart && e.date <= periodEnd)
    .map((e) => ({ code: "CL", slot: e.slot }));
  return leaveAvailableForEmployee({
    pools,
    employeeId: "e1",
    codes: [],
    datedAttendance,
    codeTreatmentMap: TREATMENTS,
    shortCodeById,
  })["CL"];
}

describe("leave HR marks on attendance uses up the allowance", () => {
  it("counts days marked without a request", async () => {
    balance(10);
    for (let d = 1; d <= 10; d++)
      marked(`2026-01-${String(d).padStart(2, "0")}`);
    for (const d of ["01", "02", "03"]) marked(`2026-04-${d}`);

    expect((await pool("2026-04-30"))?.used).toBe(13);
    expect(await availableFor("2026-04-01", "2026-04-30")).toBe(0);
  });

  it("counts a day once when it has both a request and an attendance row", async () => {
    balance(10);
    request("2026-02-02");
    marked("2026-02-02");
    request("2026-02-03", "first_half");
    marked("2026-02-03", "first_half");

    expect((await pool("2026-02-28"))?.used).toBe(1.5);
  });

  it("adds the other half HR marked on a day with a half-day request", async () => {
    balance(10);
    request("2026-02-03", "first_half");
    marked("2026-02-03", "first_half");
    marked("2026-02-03", "second_half");
    request("2026-02-04", "first_half");
    marked("2026-02-04", "full_day");
    marked("2026-02-05", "second_half");

    expect((await pool("2026-02-28"))?.used).toBe(2.5);
  });

  it("counts only the part of a leave that falls by the end of the period", async () => {
    balance(10);
    request("2026-03-31");
    marked("2026-03-31");
    request("2026-04-01");
    marked("2026-04-01");
    marked("2026-04-02");

    expect((await pool("2026-03-31"))?.used).toBe(1);
    expect((await pool("2026-04-30"))?.used).toBe(3);
    expect(await availableFor("2026-04-01", "2026-04-30")).toBe(9);
  });

  it("ignores attendance that is not approved", async () => {
    balance(10);
    marked("2026-02-02");
    db.tables.attendance_entries[0].approval_state = "applied";

    expect((await pool("2026-02-28"))?.used).toBe(0);
  });
});

describe("a run done late does not use leave earned after the period", () => {
  it("leaves out monthly credits for later months", async () => {
    balance(11);
    for (let m = 1; m <= 11; m++) credited(m);

    expect((await pool("2026-10-31"))?.totalEarned).toBe(10);
    expect((await pool("2026-11-30"))?.totalEarned).toBe(11);
  });

  it("keeps a balance HR set, and carried days", async () => {
    balance(5, 3);
    credited(11);

    expect((await pool("2026-10-31"))?.totalEarned).toBe(7);
  });

  it("does not take back a later credit the yearly limit already swallowed", async () => {
    balance(10);
    for (let m = 1; m <= 11; m++) credited(m);
    db.tables.leave_rules.push({
      id: "rule-1",
      code_id: CL,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 10,
      max_carry_forward: 0,
    });

    expect((await pool("2026-10-31"))?.totalEarned).toBe(10);
  });

  it("leaves out comp-off worked after the period", async () => {
    balance(2);
    db.tables.comp_off_credits.push(
      {
        id: "cc-1",
        employee_id: "e1",
        code_id: CL,
        date: "2026-10-11",
        status: "approved",
      },
      {
        id: "cc-2",
        employee_id: "e1",
        code_id: CL,
        date: "2026-11-08",
        status: "approved",
      },
    );

    expect((await pool("2026-10-31"))?.totalEarned).toBe(1);
  });
});

describe("a day already taken as Loss of Pay does not use up later credits", () => {
  it("one day a month: 3 off in January and 1 in February docks 2 in all", async () => {
    balance(2);
    credited(1);
    credited(2);
    for (const d of [27, 28, 29]) marked(`2026-01-${d}`);
    marked("2026-02-10");

    // January covered 1 of its 3 days, so February's day is covered by February's credit.
    expect(await availableFor("2026-02-01", "2026-02-28")).toBe(1);
  });

  it("does the same for leave taken through requests, with half days", async () => {
    balance(2);
    credited(1);
    credited(2);
    request("2026-01-05");
    request("2026-01-06", "first_half");
    request("2026-02-10", "first_half");
    marked("2026-02-10", "first_half");

    expect((await pool("2026-02-28"))?.used).toBe(1.5);
  });

  it("counts 8 imported in April, with zero rows for January to April, as earned by April", async () => {
    balance(9);
    for (let m = 1; m <= 4; m++) credited(m, 0);
    credited(5);
    for (const d of ["02", "03", "04", "05", "06", "09", "10", "11"])
      marked(`2026-04-${d}`);

    expect((await pool("2026-05-31"))?.used).toBe(8);
    expect(await availableFor("2026-05-01", "2026-05-31")).toBe(1);
  });

  it("uses carried days before anything is docked", async () => {
    balance(1, 2);
    credited(2);
    for (const d of [27, 28, 29]) marked(`2026-01-${d}`);

    // Two carried days covered two of January's three; the third was docked.
    expect((await pool("2026-02-28"))?.used).toBe(2);
    expect((await pool("2026-02-28"))?.totalEarned).toBe(3);
  });
});

describe("a credit the yearly limit may have swallowed", () => {
  it("is not taken back when part of a balance at the limit was imported", async () => {
    // 8 imported, then July to December credits of 1; the limit of 12 held the balance at 12.
    balance(12);
    for (let m = 7; m <= 12; m++) credited(m);
    db.tables.leave_rules.push({
      id: "rule-1",
      code_id: CL,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 0,
    });

    expect((await pool("2026-11-30"))?.totalEarned).toBe(12);
  });
});

const worked = (date: string, slot = "full_day") => {
  marked(date, slot);
  db.tables.attendance_entries.at(-1).code_id = P;
};

describe("a requested day that attendance says was worked", () => {
  it("uses no leave, whether the whole day or the requested half", async () => {
    balance(10);
    request("2026-02-02");
    worked("2026-02-02");
    request("2026-02-03", "first_half");
    worked("2026-02-03", "first_half");
    request("2026-03-04", "second_half");
    worked("2026-03-04");

    expect((await pool("2026-03-31"))?.used).toBe(0);
  });

  it("uses half a day when half was worked and half was leave", async () => {
    balance(10);
    request("2026-02-02");
    worked("2026-02-02", "first_half");
    request("2026-02-03");
    worked("2026-02-03", "first_half");
    marked("2026-02-03", "second_half");
    request("2026-02-04", "first_half");
    worked("2026-02-04", "second_half");

    expect((await pool("2026-02-28"))?.used).toBe(1.5);
  });

  it("still counts a request with no attendance, or unapproved attendance", async () => {
    balance(10);
    request("2026-02-02");
    request("2026-02-03");
    worked("2026-02-03");
    db.tables.attendance_entries.at(-1).approval_state = "applied";

    expect((await pool("2026-02-28"))?.used).toBe(2);
  });
});

describe("a balance imported in June, at the yearly limit by December", () => {
  // 8 imported in June, limit 12, one credit a month from July: 9 by July, 12 by October.
  function yearEnd() {
    balance(12);
    for (let m = 7; m <= 12; m++) credited(m);
    db.tables.leave_rules.push({
      id: "rule-1",
      code_id: CL,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 0,
    });
    for (const d of ["06", "07", "08", "09", "10", "13", "14", "15", "16"])
      marked(`2026-07-${d}`);
    for (const d of ["07", "08", "09", "10", "11"]) marked(`2026-12-${d}`);
  }

  it("counts all nine July days, leaving three for December", async () => {
    yearEnd();
    expect(await availableFor("2026-12-01", "2026-12-31")).toBe(3);
  });

  it("can be asked about one person, leave type and date", async () => {
    yearEnd();
    db.tables.attendance_codes.push(
      { id: CL, short_code: "CL", payroll_treatment: "leave_deduction" },
      { id: P, short_code: "P", payroll_treatment: "paid_working" },
    );
    const ask = (employeeId: string) =>
      leaveUsedAgainstBalance(db.createClient() as any, {
        employeeId,
        codeId: CL,
        year: 2026,
        date: "2026-12-31",
      });

    expect(await ask("e1")).toEqual({ earned: 12, used: 14 });
    expect(await ask("nobody")).toBeNull();
  });
});
