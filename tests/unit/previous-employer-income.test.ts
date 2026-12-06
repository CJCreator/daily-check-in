import { describe, expect, it } from "bun:test";

import {
  getPreviousEmployerCore,
  PREVIOUS_EMPLOYER_EDIT_DENIED,
  PREVIOUS_EMPLOYER_UNAVAILABLE,
  savePreviousEmployerCore,
  validatePreviousEmployerInput,
  type PreviousEmployerDeps,
} from "@/lib/previous-employer.functions";
import {
  isPreviousEmployerTableMissing,
  loadPreviousEmployerIncome,
  loadRunTaxInputs,
  withPreviousEmployerIncome,
} from "@/lib/tax-payroll.server";
import { EMPTY_YTD } from "@/lib/tax-declarations";

const EMP = "11111111-1111-4111-8111-111111111111";
const FY = "2026-27";

function deps(over: Partial<PreviousEmployerDeps> = {}) {
  const calls = {
    saved: [] as unknown[],
    audits: [] as Parameters<PreviousEmployerDeps["audit"]>[0][],
    perms: [] as string[],
  };
  const d: PreviousEmployerDeps = {
    requirePermission: async (perm, message) => {
      calls.perms.push(perm);
      if (denied.has(perm)) throw new Error(message);
    },
    actorUserId: "user-hr",
    employeeName: async () => "Asha",
    load: async () => ({ record: null, available: true }),
    save: async (input, actor) => {
      calls.saved.push({ input, actor });
    },
    audit: async (e) => {
      calls.audits.push(e);
    },
    ...over,
  };
  const denied = new Set<string>();
  return { d, calls, denied };
}

const good = {
  employeeId: EMP,
  financialYear: FY,
  previousGross: 300000,
  previousTds: 12000,
  employerName: " Acme ",
};

describe("validatePreviousEmployerInput", () => {
  it("accepts and tidies good input", () => {
    expect(validatePreviousEmployerInput(good)).toEqual({
      employeeId: EMP,
      financialYear: FY,
      previousGross: 300000,
      previousTds: 12000,
      employerName: "Acme",
    });
  });
  it("refuses negative, missing, huge and inconsistent amounts in plain English", () => {
    expect(() =>
      validatePreviousEmployerInput({ ...good, previousGross: -1 }),
    ).toThrow("cannot be negative");
    expect(() =>
      validatePreviousEmployerInput({ ...good, previousTds: Number.NaN }),
    ).toThrow("Enter Previous TDS as a number");
    expect(() =>
      validatePreviousEmployerInput({ ...good, previousGross: 5e12 }),
    ).toThrow("too large");
    expect(() =>
      validatePreviousEmployerInput({ ...good, previousTds: 400000 }),
    ).toThrow("cannot be more than");
    expect(() =>
      validatePreviousEmployerInput({ ...good, financialYear: "2026" }),
    ).toThrow("valid financial year");
  });
});

describe("savePreviousEmployerCore", () => {
  it("is HR only: salary.edit is required before anything is read or written", async () => {
    const { d, calls, denied } = deps();
    denied.add("salary.edit");
    await expect(savePreviousEmployerCore(good, d)).rejects.toThrow(
      PREVIOUS_EMPLOYER_EDIT_DENIED,
    );
    expect(calls.saved).toHaveLength(0);
    expect(calls.audits).toHaveLength(0);
  });

  it("saves with the session user and audits old and new figures", async () => {
    const { d, calls } = deps({
      load: async () => ({
        available: true,
        record: {
          previousGross: 100,
          previousTds: 5,
          employerName: null,
          updatedAt: "x",
        },
      }),
    });
    await savePreviousEmployerCore({ ...good, actorUserId: "someone-else" }, d);
    expect(calls.perms).toEqual(["salary.edit"]);
    expect((calls.saved[0] as { actor: string }).actor).toBe("user-hr");
    expect(calls.audits[0].actorUserId).toBe("user-hr");
    expect(calls.audits[0].metadata.before).toEqual({
      previousGross: 100,
      previousTds: 5,
    });
    expect(calls.audits[0].metadata.after).toEqual({
      previousGross: 300000,
      previousTds: 12000,
    });
  });

  it("is refused with a plain message before migration 0126", async () => {
    const { d, calls } = deps({
      load: async () => ({ record: null, available: false }),
    });
    await expect(savePreviousEmployerCore(good, d)).rejects.toThrow(
      PREVIOUS_EMPLOYER_UNAVAILABLE,
    );
    expect(calls.saved).toHaveLength(0);
  });

  it("refuses an unknown employee", async () => {
    const { d } = deps({ employeeName: async () => null });
    await expect(savePreviousEmployerCore(good, d)).rejects.toThrow(
      "Employee not found",
    );
  });
});

describe("getPreviousEmployerCore", () => {
  it("needs salary.view and returns an empty record when nothing is saved", async () => {
    const { d, calls } = deps();
    const view = await getPreviousEmployerCore(
      { employeeId: EMP, financialYear: FY },
      d,
    );
    expect(calls.perms).toEqual(["salary.view"]);
    expect(view.recorded).toBe(false);
    expect(view.record.previousGross).toBe(0);
  });
});

describe("withPreviousEmployerIncome", () => {
  it("adds gross and TDS once and leaves the month count alone", () => {
    const ytd = { ...EMPTY_YTD, gross: 100000, tds: 1000, monthsProcessed: 2 };
    const out = withPreviousEmployerIncome(ytd, {
      previousGross: 300000,
      previousTds: 12000,
    });
    expect(out.gross).toBe(400000);
    expect(out.tds).toBe(13000);
    expect(out.monthsProcessed).toBe(2);
    expect(ytd.gross).toBe(100000);
  });
  it("changes nothing without a record", () => {
    expect(withPreviousEmployerIncome(EMPTY_YTD, null)).toBe(EMPTY_YTD);
  });
});

/** What a fake query resolves to: the same shape the Supabase client returns. */
type FakeResult = { data: unknown; error: unknown };

/** A chainable, awaitable stand-in for a Supabase query builder. */
type FakeQuery = {
  select: () => FakeQuery;
  eq: () => FakeQuery;
  in: () => FakeQuery;
  gte: () => FakeQuery;
  lt: () => FakeQuery;
  order: () => FakeQuery;
  range: () => FakeQuery;
  maybeSingle: () => Promise<FakeResult>;
  then: (resolve: (v: unknown) => void) => void;
};

function fakeQuery(result: () => FakeResult): FakeQuery {
  const b: FakeQuery = {
    select: () => b,
    eq: () => b,
    in: () => b,
    gte: () => b,
    lt: () => b,
    order: () => b,
    range: () => b,
    maybeSingle: async () => result(),
    then: (resolve) => resolve(result()),
  };
  return b;
}

/** A tiny fake database for the tables loadRunTaxInputs reads. */
function fakeDb(opts: { previous?: Record<string, unknown>[] | "missing" }) {
  return {
    from(table: string) {
      const result = (): FakeResult => {
        if (table === "employee_previous_employer_income") {
          if (opts.previous === "missing")
            return {
              data: null,
              error: { code: "42P01", message: "relation does not exist" },
            };
          return { data: opts.previous ?? [], error: null };
        }
        if (table === "company_profile") return { data: null, error: null };
        return { data: [], error: null };
      };
      return fakeQuery(result);
    },
  };
}

describe("loadPreviousEmployerIncome", () => {
  it("treats a missing table (before 0126) as no previous income", async () => {
    const map = await loadPreviousEmployerIncome(
      fakeDb({ previous: "missing" }),
      [EMP],
      FY,
    );
    expect(map.size).toBe(0);
    expect(isPreviousEmployerTableMissing({ code: "PGRST205" })).toBe(true);
    expect(
      isPreviousEmployerTableMissing({ code: "XX000", message: "boom" }),
    ).toBe(false);
  });
  it("throws on any other database error", async () => {
    const db = {
      from: () =>
        fakeQuery(() => ({
          data: null,
          error: { code: "XX000", message: "boom" },
        })),
    };
    await expect(loadPreviousEmployerIncome(db, [EMP], FY)).rejects.toThrow();
  });
});

describe("loadRunTaxInputs with previous employer income", () => {
  const run = { id: "run-1", period_end: "2026-10-31" };
  const employees = [{ id: EMP, name: "Asha", monthly_tds: 0 }];

  it("counts previous gross and TDS in the year to date", async () => {
    const inputs = await loadRunTaxInputs(
      fakeDb({
        previous: [
          {
            employee_id: EMP,
            financial_year: FY,
            previous_gross: 300000,
            previous_tds: 12000,
            employer_name: null,
            updated_at: "t",
          },
        ],
      }),
      run,
      employees,
    );
    const e = inputs.byEmployee.get(EMP)!;
    expect(e.ytd.gross).toBe(300000);
    expect(e.ytd.tds).toBe(12000);
    expect(e.ytd.monthsProcessed).toBe(0);
    expect(e.resolved.taxProfile?.ytdGross).toBe(300000);
    expect(e.resolved.taxProfile?.ytdTdsDeducted).toBe(12000);
  });

  it("changes the tax fingerprint so stale drafts are noticed", async () => {
    const without = await loadRunTaxInputs(fakeDb({}), run, employees);
    const withPrev = await loadRunTaxInputs(
      fakeDb({
        previous: [
          {
            employee_id: EMP,
            financial_year: FY,
            previous_gross: 1,
            previous_tds: 0,
          },
        ],
      }),
      run,
      employees,
    );
    expect(withPrev.fingerprint).not.toBe(without.fingerprint);
  });

  it("behaves exactly as before when the table is missing", async () => {
    const before = await loadRunTaxInputs(fakeDb({}), run, employees);
    const missing = await loadRunTaxInputs(
      fakeDb({ previous: "missing" }),
      run,
      employees,
    );
    expect(missing.byEmployee.get(EMP)!.ytd).toEqual(
      before.byEmployee.get(EMP)!.ytd,
    );
    expect(missing.fingerprint).toBe(before.fingerprint);
  });
});

describe("tax projection", () => {
  it("previous gross raises the remaining tax and previous TDS lowers it, never below zero", async () => {
    const { calculateProjectedMonthlyTds } = await import("@/lib/tax");
    const common = {
      regime: "new" as const,
      currentMonthGross: 100000,
      monthsCompleted: 7,
      declarations: {},
      currentDate: "2026-11-30",
    };
    const call = (ytdGross: number, ytdTdsDeducted: number) =>
      calculateProjectedMonthlyTds({
        ...common,
        ytdGross,
        ytdTdsDeducted,
      }).monthlyTds;
    const none = call(700000, 0);
    const withIncome = call(700000 + 400000, 0);
    const withIncomeAndTds = call(700000 + 400000, 50000);
    expect(withIncome).toBeGreaterThan(none);
    expect(withIncomeAndTds).toBeLessThan(withIncome);
    expect(call(700000, 99999999)).toBe(0);
  });
});
