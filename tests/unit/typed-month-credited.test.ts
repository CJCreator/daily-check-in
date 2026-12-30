import { afterEach, describe, expect, test } from "bun:test";
import * as bunTest from "bun:test";

import {
  validateImportRows,
  planCommit,
  type RawImportRow,
  type ValidationContext,
} from "@/lib/balances-import";
import { commitBalancesChunk } from "@/lib/balances-import.server";
import {
  accrueMonthlyLeaveBalances,
  adjustLeaveBalance,
} from "@/lib/leave-balance.server";
import { fakeDb, type Row } from "./job-fakes";

const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};
afterEach(() => setSystemTime());

/** One person with a monthly day of casual leave, and the accrual log the nightly credit claims. */
function world(accrued: number) {
  const balance: Row = {
    id: "b",
    employee_id: "emp-1",
    code_id: "cl",
    year: 2027,
    carried_forward_days: 0,
    accrued_days: accrued,
    used_days: 0,
  };
  const log: Row[] = [];
  const fake = fakeDb(
    {
      leave_balances: [balance],
      leave_accrual_log: log,
      audit_logs: [],
      employees: [{ id: "emp-1", active: true, join_date: "2027-01-04" }],
      leave_rules: [
        {
          code_id: "cl",
          team_id: null,
          monthly_allowance: 1,
          annual_quota: 12,
        },
      ],
    },
    {
      rpc: async (args) => {
        if ("_employee_id" in args)
          return { data: { ...balance }, error: null };
        const done = log.some(
          (r) => r["year"] === args["p_year"] && r["month"] === args["p_month"],
        );
        if (done) return { data: false, error: null };
        log.push({
          employee_id: args["p_employee_id"],
          code_id: args["p_code_id"],
          year: args["p_year"],
          month: args["p_month"],
        });
        balance["accrued_days"] =
          Number(balance["accrued_days"]) + Number(args["p_amount"]);
        return { data: true, error: null };
      },
    },
  );
  const night = async (iso: string) => {
    setSystemTime(new Date(`${iso}T20:00:00Z`));
    await accrueMonthlyLeaveBalances(
      fake.client as never,
      Number(iso.slice(0, 4)),
      Number(iso.slice(5, 7)),
    );
  };
  return { balance, fake, night };
}

const context = (accrued: number): ValidationContext => ({
  currentYear: 2027,
  employees: [
    {
      id: "emp-1",
      name: "Fixture",
      employee_code: "E1",
      email: "e1@example.test",
      active: true,
      is_archived: false,
      deleted_at: null,
    },
  ],
  codes: [
    {
      id: "cl",
      short_code: "CL",
      label: "Casual Leave",
      archived: false,
      hasBalance: true,
    },
  ],
  balances: [
    {
      id: "b",
      employee_id: "emp-1",
      code_id: "cl",
      year: 2027,
      carried_forward_days: 0,
      accrued_days: accrued,
      used_days: 0,
    },
  ],
});

const row: RawImportRow = {
  line: 2,
  employeeCode: "E1",
  email: "",
  leaveCode: "CL",
  year: "2027",
  openingDays: "0",
  carriedForwardDays: "",
  reason: "",
};

describe("an imported row the import skips as no change", () => {
  test("is still sent by the upload screen", () => {
    const preview = validateImportRows([row], context(0));
    expect(preview[0]!.status).toBe("no_change");
    const { toWrite, refused } = planCommit(preview, [row]);
    expect(refused).toEqual([]);
    expect(toWrite.map((r) => r.line)).toEqual([2]);
  });

  test("still counts its month as credited: 0 typed on 11 January becomes 1 on 1 February", async () => {
    const { balance, fake, night } = world(0);
    setSystemTime(new Date("2027-01-11T06:00:00Z"));
    const { toWrite } = planCommit(validateImportRows([row], context(0)), [
      row,
    ]);
    const results = await commitBalancesChunk(
      fake.client as never,
      { rows: toWrite, actorUserId: "hr", batchId: "batch" },
      2027,
      { loadContext: async () => context(0) },
    );
    expect(results[0]!.outcome).toBe("skipped");

    await night("2027-01-11");
    expect(balance["accrued_days"]).toBe(0);
    await night("2027-02-01");
    expect(balance["accrued_days"]).toBe(1);
  });
});

describe("a correction on the balance screen", () => {
  /** 1 February's credit failed; HR saves a correction on the 2nd, then that night's job runs. */
  async function correctedOnSecondFebruary(change: {
    accruedDays: number;
    usedDays: number;
    carriedForwardDays: number;
  }) {
    const w = world(1);
    w.fake.tables["leave_accrual_log"]!.push({
      employee_id: "emp-1",
      code_id: "cl",
      year: 2027,
      month: 1,
    });
    setSystemTime(new Date("2027-02-02T06:00:00Z"));
    await adjustLeaveBalance(w.fake.client as never, {
      employeeId: "emp-1",
      codeId: "cl",
      year: 2027,
      actorUserId: "hr",
      reason: "Correction",
      ...change,
    });
    for (const audit of w.fake.tables["audit_logs"]!) {
      audit["created_at"] = "2027-02-02T06:00:00.000Z";
    }
    await w.night("2027-02-02");
    return Number(w.balance["accrued_days"]);
  }

  test("of the used days alone still gets February's day", async () => {
    expect(
      await correctedOnSecondFebruary({
        accruedDays: 1,
        usedDays: 1,
        carriedForwardDays: 0,
      }),
    ).toBe(2);
  });

  test("of the earned days already includes February", async () => {
    expect(
      await correctedOnSecondFebruary({
        accruedDays: 5,
        usedDays: 0,
        carriedForwardDays: 0,
      }),
    ).toBe(5);
  });

  test("of the carried days already includes February", async () => {
    expect(
      await correctedOnSecondFebruary({
        accruedDays: 1,
        usedDays: 0,
        carriedForwardDays: 2,
      }),
    ).toBe(1);
  });
});
