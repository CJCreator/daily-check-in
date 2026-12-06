/**
 * One-Time Earnings and Payroll Adjustments (CONTEXT.md, migration 0122).
 * Pure maths, the line store logic with an in-memory double, and the server cores with
 * injected dependencies (no database, no mock.module).
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  computePayslip,
  DEFAULT_RULE,
  sumOneTimeLines,
  validateOneTimeLineInput,
  type OneTimeLine,
} from "@/lib/payroll";
import {
  addOneTimeLineCore,
  isOneTimeLinesTableMissing,
  ONE_TIME_LINE_LOCKED,
  ONE_TIME_LINES_UNAVAILABLE,
  ONE_TIME_NOT_IN_RUN,
  ONE_TIME_RUN_LOCKED,
  oneTimeLinesFingerprint,
  oneTimeShortfalls,
  prepareRunOneTimeLines,
  releaseRunOneTimeLines,
  removeOneTimeLineCore,
  supabaseOneTimeLineStore,
  withOneTimeFingerprint,
  type OneTimeDeps,
  type OneTimeLineStore,
} from "@/lib/payroll-lines.server";
import {
  creditsByRunAndEmployee,
  generatePayrollRunSummary,
  oneTimeTotalsByEmployee,
  REGISTER_ONE_TIME_HEADERS,
} from "@/lib/payroll-reports";
import { buildPayrollRegisterGrid } from "@/features/payroll/helpers";

/* ------------------------------------------------------------ doubles */

function memoryStore(
  initial: OneTimeLine[] = [],
  runs: Record<string, { period_end: string }> = {},
  opts: { missing?: boolean } = {},
) {
  const rows = initial.map((l) => ({ ...l }));
  let seq = 0;
  const store: OneTimeLineStore = {
    async listForRun(runId) {
      if (opts.missing) return { available: false, lines: [] };
      return {
        available: true,
        lines: rows.filter((r) => r.payroll_run_id === runId),
      };
    },
    async listForRuns(ids) {
      if (opts.missing) return [];
      return rows.filter(
        (r) => r.payroll_run_id && ids.includes(r.payroll_run_id),
      );
    },
    async listPending(employeeIds) {
      if (opts.missing) return { available: false, lines: [] };
      return {
        available: true,
        lines: rows.filter(
          (r) =>
            r.payroll_run_id === null &&
            (!employeeIds || employeeIds.includes(r.employee_id)),
        ),
      };
    },
    async get(id) {
      if (opts.missing) throw new Error(ONE_TIME_LINES_UNAVAILABLE);
      return rows.find((r) => r.id === id) ?? null;
    },
    async insert(input) {
      if (opts.missing) throw new Error(ONE_TIME_LINES_UNAVAILABLE);
      const line: OneTimeLine = {
        id: `l${++seq}`,
        employee_id: input.employeeId,
        kind: input.kind,
        direction: input.direction,
        amount: input.amount,
        reason: input.reason,
        payroll_run_id: input.payrollRunId,
        source_run_id: input.sourceRunId,
        claimed_at: null,
        created_by: input.createdBy,
        created_at: "2026-11-30T10:00:00Z",
      };
      rows.push(line);
      return line;
    },
    async remove(id) {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
    async claim(ids, runId) {
      let n = 0;
      for (const r of rows)
        if (ids.includes(r.id) && r.payroll_run_id === null) {
          r.payroll_run_id = runId;
          r.claimed_at = "now";
          n += 1;
        }
      return n;
    },
    async release(ids, runId) {
      for (const r of rows)
        if (
          ids.includes(r.id) &&
          r.payroll_run_id === runId &&
          r.source_run_id
        ) {
          r.payroll_run_id = null;
          r.claimed_at = null;
        }
    },
    async runPeriodEnds(ids) {
      return new Map(
        ids.filter((id) => runs[id]).map((id) => [id, runs[id]!.period_end]),
      );
    },
  };
  return { store, rows };
}

function line(p: Partial<OneTimeLine>): OneTimeLine {
  return {
    id: "x",
    employee_id: "e1",
    kind: "bonus",
    direction: "credit",
    amount: 1000,
    reason: "Diwali bonus",
    payroll_run_id: "draft",
    source_run_id: null,
    claimed_at: null,
    created_by: "u1",
    created_at: "2026-11-01T00:00:00Z",
    ...p,
  };
}

const allowed = { rpc: async () => ({ data: true, error: null }) };
const denied = { rpc: async () => ({ data: false, error: null }) };

function deps(
  store: OneTimeLineStore,
  status: string,
  slip: { net_pay: number; reimbursements: number } | null = {
    net_pay: 40000,
    reimbursements: 0,
  },
) {
  const audits: Parameters<OneTimeDeps["audit"]>[0][] = [];
  const d: OneTimeDeps = {
    store: async () => store,
    loadRun: async (id) => ({
      id,
      status,
      period_start: "2026-10-01",
      period_end: "2026-10-31",
    }),
    payslip: async () => (slip ? { employee_name: "Asha", ...slip } : null),
    audit: async (e) => {
      audits.push(e);
    },
  };
  return { d, audits };
}

const ADD = {
  runId: "r1",
  employeeId: "e1",
  kind: "bonus",
  direction: "credit",
  amount: 5000,
  reason: "Diwali bonus 2026",
};

/* -------------------------------------------------------------- maths */

const baseInput = {
  approvedCodes: Array(30).fill("P"),
  scopedDays: 30,
  baseSalary: 50000,
  rule: DEFAULT_RULE,
  fullPeriod: true,
};

describe("computePayslip with one-time lines", () => {
  it("is unchanged when there are no lines", () => {
    const a = computePayslip(baseInput);
    const b = computePayslip({
      ...baseInput,
      oneTimeCredits: 0,
      oneTimeDeductions: 0,
    });
    expect(b).toEqual(a);
    expect("one_time_credits" in a).toBe(false);
  });

  it("net = gross + credits - line deductions - statutory, statutory bases unchanged", () => {
    const a = computePayslip({ ...baseInput, isEsiEligible: true });
    const b = computePayslip({
      ...baseInput,
      isEsiEligible: true,
      oneTimeCredits: 10000,
      oneTimeDeductions: 2000,
    });
    expect(b.gross_pay).toBe(a.gross_pay);
    expect(b.deduction_pf).toBe(a.deduction_pf);
    expect(b.deduction_esi).toBe(a.deduction_esi);
    expect(b.deduction_pt).toBe(a.deduction_pt);
    expect(b.one_time_credits).toBe(10000);
    expect(b.one_time_deductions).toBe(2000);
    expect(b.net_pay).toBeCloseTo(
      b.gross_pay + 10000 - 2000 - b.total_deductions,
      2,
    );
  });

  it("credits raise TDS once (through year-to-date), not times the months remaining", () => {
    const taxProfile = {
      regime: "new" as const,
      ytdGross: 0,
      ytdTdsDeducted: 0,
      monthsCompleted: 0,
    };
    const high = { ...baseInput, baseSalary: 150000, taxProfile };
    const plain = computePayslip(high);
    const withBonus = computePayslip({ ...high, oneTimeCredits: 120000 });
    const sameAsYtd = computePayslip({
      ...high,
      taxProfile: { ...taxProfile, ytdGross: 120000 },
    });
    expect(withBonus.deduction_tds).toBeGreaterThan(plain.deduction_tds);
    expect(withBonus.deduction_tds).toBe(sameAsYtd.deduction_tds);
  });

  it("a flat monthly TDS set by HR is not changed by credits", () => {
    const r = computePayslip({
      ...baseInput,
      monthlyTds: 3000,
      oneTimeCredits: 50000,
    });
    expect(r.deduction_tds).toBe(3000);
  });

  it("never goes negative; the unrecovered part is reported", () => {
    const r = computePayslip({ ...baseInput, oneTimeDeductions: 10_000_000 });
    expect(r.net_pay).toBe(0);
    expect(r.one_time_deductions_unrecovered!).toBeGreaterThan(0);
  });
});

describe("validateOneTimeLineInput", () => {
  it("accepts a valid line and trims the reason", () => {
    expect(
      validateOneTimeLineInput({
        kind: "arrears",
        direction: "credit",
        amount: "1200.5",
        reason: "  Oct arrears ",
      }),
    ).toEqual({
      kind: "arrears",
      direction: "credit",
      amount: 1200.5,
      reason: "Oct arrears",
    });
  });
  it("refuses a missing reason, zero amount, three decimals and unknown kind", () => {
    const ok = {
      kind: "bonus",
      direction: "credit",
      amount: 10,
      reason: "Good work",
    };
    expect(() => validateOneTimeLineInput({ ...ok, reason: "  " })).toThrow(
      /reason/,
    );
    expect(() => validateOneTimeLineInput({ ...ok, amount: 0 })).toThrow(
      /above zero/,
    );
    expect(() => validateOneTimeLineInput({ ...ok, amount: 1.234 })).toThrow(
      /two decimals/,
    );
    expect(() => validateOneTimeLineInput({ ...ok, kind: "gift" })).toThrow();
    expect(() => validateOneTimeLineInput({ ...ok, direction: "x" })).toThrow();
  });
  it("sums credits and deductions", () => {
    expect(
      sumOneTimeLines([
        { direction: "credit", amount: 100.1 },
        { direction: "credit", amount: "200.2" },
        { direction: "deduction", amount: 50 },
      ]),
    ).toEqual({ credits: 300.3, deductions: 50 });
  });
});

/* -------------------------------------------------------------- cores */

describe("adding and removing lines", () => {
  it("adds a line to a draft run and writes a critical audit row", async () => {
    const { store, rows } = memoryStore();
    const { d, audits } = deps(store, "draft");
    const out = await addOneTimeLineCore(
      ADD,
      { supabase: allowed, userId: "u1" },
      d,
    );
    expect(out.payroll_run_id).toBe("r1");
    expect(out.source_run_id).toBeNull();
    expect(rows).toHaveLength(1);
    expect(audits[0]!.action).toBe("add_one_time_line");
    expect(audits[0]!.metadata?.reason).toBe("Diwali bonus 2026");
  });

  it("refuses without payroll permission", async () => {
    const { store, rows } = memoryStore();
    const { d } = deps(store, "draft");
    await expect(
      addOneTimeLineCore(ADD, { supabase: denied, userId: "u1" }, d),
    ).rejects.toThrow("Only HR / Admin can do this.");
    expect(rows).toHaveLength(0);
  });

  it("refuses on a finalized run", async () => {
    const { store } = memoryStore();
    const { d } = deps(store, "finalized");
    await expect(
      addOneTimeLineCore(ADD, { supabase: allowed, userId: "u1" }, d),
    ).rejects.toThrow(ONE_TIME_RUN_LOCKED);
  });

  it("refuses an employee with no payslip in the run", async () => {
    const { store } = memoryStore();
    const { d } = deps(store, "draft", null);
    await expect(
      addOneTimeLineCore(ADD, { supabase: allowed, userId: "u1" }, d),
    ).rejects.toThrow(ONE_TIME_NOT_IN_RUN);
  });

  it("refuses a recovery larger than the pay left", async () => {
    const { store } = memoryStore();
    const { d } = deps(store, "draft", { net_pay: 3000, reimbursements: 500 });
    await expect(
      addOneTimeLineCore(
        { ...ADD, direction: "deduction", amount: 2600 },
        { supabase: allowed, userId: "u1" },
        d,
      ),
    ).rejects.toThrow(/more than the pay left/);
  });

  it("before migration 0122, adding says the update must be applied", async () => {
    const { store } = memoryStore([], {}, { missing: true });
    const { d } = deps(store, "draft");
    await expect(
      addOneTimeLineCore(ADD, { supabase: allowed, userId: "u1" }, d),
    ).rejects.toThrow(ONE_TIME_LINES_UNAVAILABLE);
  });

  it("on a published run raises a pending Payroll Adjustment", async () => {
    const { store } = memoryStore();
    const { d, audits } = deps(store, "published");
    const out = await addOneTimeLineCore(
      { ...ADD, kind: "bonus" },
      { supabase: allowed, userId: "u1" },
      d,
    );
    expect(out.kind).toBe("adjustment");
    expect(out.payroll_run_id).toBeNull();
    expect(out.source_run_id).toBe("r1");
    expect(audits[0]!.action).toBe("raise_payroll_adjustment");
  });

  it("removes a draft line, refuses a locked one", async () => {
    const { store, rows } = memoryStore([
      line({ id: "a", payroll_run_id: "r1" }),
    ]);
    const draft = deps(store, "draft");
    await removeOneTimeLineCore(
      { lineId: "a" },
      { supabase: allowed, userId: "u1" },
      draft.d,
    );
    expect(rows).toHaveLength(0);
    expect(draft.audits[0].action).toBe("remove_one_time_line");

    const locked = memoryStore([line({ id: "b", payroll_run_id: "r1" })]);
    await expect(
      removeOneTimeLineCore(
        { lineId: "b" },
        { supabase: allowed, userId: "u1" },
        deps(locked.store, "published").d,
      ),
    ).rejects.toThrow(ONE_TIME_LINE_LOCKED);
    expect(locked.rows).toHaveLength(1);
  });
});

/* ------------------------------------------------ calculate lifecycle */

describe("pending adjustments land in the next draft run exactly once", () => {
  const runs = {
    pub: { period_end: "2026-09-30" },
    later: { period_end: "2026-12-31" },
  };
  const nextRun = { id: "oct", period_start: "2026-10-01" };

  it("claims, keeps on recalculation, never double-applies", async () => {
    const { store, rows } = memoryStore(
      [
        line({
          id: "adj",
          kind: "adjustment",
          payroll_run_id: null,
          source_run_id: "pub",
          amount: 700,
        }),
        line({ id: "direct", payroll_run_id: "oct", amount: 1000 }),
        line({
          id: "future",
          kind: "adjustment",
          payroll_run_id: null,
          source_run_id: "later",
        }),
      ],
      runs,
    );
    const first = await prepareRunOneTimeLines(store, nextRun, ["e1"]);
    expect(first.lines.map((l) => l.id).sort()).toEqual(["adj", "direct"]);
    expect(rows.find((r) => r.id === "adj")!.payroll_run_id).toBe("oct");
    expect(rows.find((r) => r.id === "future")!.payroll_run_id).toBeNull();

    const again = await prepareRunOneTimeLines(store, nextRun, ["e1"]);
    expect(again.lines.map((l) => l.id).sort()).toEqual(["adj", "direct"]);
    expect(sumOneTimeLines(again.byEmployee.get("e1")!).credits).toBe(1700);

    // A second draft run cannot claim it again.
    const other = await prepareRunOneTimeLines(
      store,
      { id: "nov", period_start: "2026-11-01" },
      ["e1"],
    );
    expect(other.lines).toHaveLength(0);
  });

  it("releases an adjustment when the employee leaves scope or the draft is deleted", async () => {
    const { store, rows } = memoryStore(
      [
        line({
          id: "adj",
          kind: "adjustment",
          payroll_run_id: null,
          source_run_id: "pub",
        }),
        line({ id: "direct", payroll_run_id: "oct" }),
      ],
      runs,
    );
    await prepareRunOneTimeLines(store, nextRun, ["e1"]);
    const out = await prepareRunOneTimeLines(store, nextRun, ["e2"]);
    expect(out.lines.map((l) => l.id)).toEqual(["direct"]);
    expect(rows.find((r) => r.id === "adj")!.payroll_run_id).toBeNull();

    await prepareRunOneTimeLines(store, nextRun, ["e1"]);
    const res = await releaseRunOneTimeLines(store, "oct");
    expect(res).toEqual({ removed: 1, released: 1 });
    expect(rows.map((r) => [r.id, r.payroll_run_id])).toEqual([["adj", null]]);
  });

  it("before migration 0122 a run has no lines and an unchanged fingerprint", async () => {
    const { store } = memoryStore([], {}, { missing: true });
    const out = await prepareRunOneTimeLines(store, nextRun, ["e1"]);
    expect(out).toMatchObject({ available: false, lines: [], fingerprint: "" });
    expect(withOneTimeFingerprint("tax", out.fingerprint)).toBe("tax");
    expect(await releaseRunOneTimeLines(store, "oct")).toEqual({
      removed: 0,
      released: 0,
    });
  });

  it("the fingerprint changes when a line is added", () => {
    const a = oneTimeLinesFingerprint([line({ id: "a" })]);
    const b = oneTimeLinesFingerprint([line({ id: "a" }), line({ id: "b" })]);
    expect(a).not.toBe(b);
    expect(withOneTimeFingerprint("tax", a)).not.toBe("tax");
  });

  it("finalize check: a net pay that does not match the lines is a shortfall", () => {
    const byEmployee = new Map([
      [
        "e1",
        [line({ amount: 1000 }), line({ direction: "deduction", amount: 300 })],
      ],
    ]);
    const good = {
      employee_id: "e1",
      gross_pay: 50000,
      total_deductions: 2000,
      reimbursements: 100,
      net_pay: 48800,
    };
    expect(oneTimeShortfalls([good], byEmployee)).toEqual([]);
    expect(
      oneTimeShortfalls([{ ...good, net_pay: 48000 }], byEmployee),
    ).toHaveLength(1);
  });
});

/* --------------------------------------------------- store + reports */

describe("service-role store before migration 0122", () => {
  const missing = {
    code: "PGRST205",
    message: "Could not find the table 'public.payroll_one_time_lines'",
  };
  const chain: object = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === "then"
          ? (resolve: (result: unknown) => unknown) =>
              resolve({ data: null, error: missing })
          : () => chain,
    },
  );
  const db = { from: () => chain };

  it("reads as no lines and refuses writes with a plain message", async () => {
    expect(isOneTimeLinesTableMissing(missing)).toBe(true);
    expect(isOneTimeLinesTableMissing({ code: "42P01" })).toBe(true);
    expect(
      isOneTimeLinesTableMissing({ code: "57014", message: "timeout" }),
    ).toBe(false);
    const store = supabaseOneTimeLineStore(db);
    expect(await store.listForRun("r")).toEqual({
      available: false,
      lines: [],
    });
    expect(await store.listForRuns(["r"])).toEqual([]);
    await expect(
      store.insert({
        employeeId: "e",
        kind: "bonus",
        direction: "credit",
        amount: 1,
        reason: "xxxxx",
        payrollRunId: "r",
        sourceRunId: null,
        createdBy: "u",
      }),
    ).rejects.toThrow(ONE_TIME_LINES_UNAVAILABLE);
  });

  it("any other database error is thrown, never read as no lines", async () => {
    const broken: object = new Proxy(
      {},
      {
        get: (_t, prop) =>
          prop === "then"
            ? (resolve: (result: unknown) => unknown) =>
                resolve({
                  data: null,
                  error: { code: "57014", message: "timeout" },
                })
            : () => broken,
      },
    );
    const store = supabaseOneTimeLineStore({ from: () => broken });
    await expect(store.listForRun("r")).rejects.toThrow(/Could not/);
  });
});

describe("register, summary and year-to-date tax", () => {
  const lines = [
    {
      employee_id: "e1",
      payroll_run_id: "r1",
      kind: "bonus",
      direction: "credit",
      amount: 5000,
      reason: "Diwali",
    },
    {
      employee_id: "e1",
      payroll_run_id: "r1",
      kind: "adjustment",
      direction: "deduction",
      amount: 1200,
      reason: "Excess paid",
    },
  ];

  it("register has one-time columns before Net Pay", () => {
    const slip = {
      employee_id: "e1",
      employee_name: "Asha",
      gross_pay: 50000,
      net_pay: 51800,
    } as Parameters<typeof buildPayrollRegisterGrid>[0][number];
    const { header, dataRows } = buildPayrollRegisterGrid(
      [slip],
      oneTimeTotalsByEmployee(lines),
    );
    const i = header.indexOf(REGISTER_ONE_TIME_HEADERS[0]);
    expect(header.at(-1)).toBe("Net Pay");
    expect(dataRows[0]![i]).toBe(5000);
    expect(dataRows[0]![i + 1]).toBe(1200);
    expect(String(dataRows[0]![i + 2])).toContain("Diwali");
    const empty = buildPayrollRegisterGrid([slip]);
    expect(empty.dataRows[0]![i]).toBe(0);
  });

  it("credits feed year-to-date gross per run and employee", () => {
    expect(creditsByRunAndEmployee(lines).get("r1|e1")).toBe(5000);
  });

  it("run summary totals the lines and counts credits in cost to company", () => {
    const base = {
      gross_pay: 50000,
      basic_wage: 25000,
      hra: 0,
      net_pay: 51800,
      deduction_pf: 0,
      deduction_esi: 0,
      deduction_pt: 0,
      deduction_tds: 2000,
      deduction_other: 0,
    };
    const s = generatePayrollRunSummary({
      payrollRunId: "r1",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      status: "draft",
      payslips: [
        { ...base, one_time_credits: 5000, one_time_deductions: 1200 },
      ],
    });
    expect(s.totalOneTimeCredits).toBe(5000);
    expect(s.totalOneTimeDeductions).toBe(1200);
    expect(s.totalCostToCompany).toBe(55000);
  });
});

describe("migration 0122", () => {
  const sql = fs.readFileSync(
    path.resolve(
      __dirname,
      "../../drizzle/migrations/0122_one_time_earnings.sql",
    ),
    "utf8",
  );
  it("enables RLS and gives browsers no access", () => {
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain(
      "REVOKE ALL ON public.payroll_one_time_lines FROM anon, authenticated",
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
  });
  it("requires a reason and a positive amount, and guards draft-only changes", () => {
    expect(sql).toMatch(/length\(btrim\(reason\)\) >= 5/);
    expect(sql).toMatch(/amount > 0/);
    expect(sql).toContain("can only be added to a draft payroll run");
  });
});
