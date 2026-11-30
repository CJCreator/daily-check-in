import { describe, expect, it } from "bun:test";
import {
  exportBankPayoutBatchCore,
  PAYROLL_EXPORT_DENIED_MESSAGE,
  type BankFileDb,
} from "../../src/lib/exportPayrollXlsx.functions";

const tables: Record<string, any[]> = {
  payroll_runs: [{ id: "run-1", period_start: "2026-10-01" }],
  payslips: [
    {
      payroll_run_id: "run-1",
      employee_id: "e1",
      employee_name: "Asha",
      net_pay: 50000,
      disbursement_channel: "regular",
    },
    {
      payroll_run_id: "run-1",
      employee_id: "e2",
      employee_name: "Ravi",
      net_pay: 40000,
      disbursement_channel: "off_cycle_settlement",
    },
  ],
  employees: [
    {
      id: "e1",
      bank_account_holder_name: "Asha K",
      bank_name: "HDFC",
      bank_account_number: "111",
      bank_ifsc: "HDFC0001",
    },
  ],
};

function fakeDb(): BankFileDb {
  return {
    from: (t: string) => ({
      select: () => ({
        eq: (col: string, v: string) => {
          const rows = tables[t].filter((r) => r[col] === v);
          const p: any = Promise.resolve({ data: rows, error: null });
          p.maybeSingle = () =>
            Promise.resolve({ data: rows[0] ?? null, error: null });
          return p;
        },
        in: (col: string, vs: string[]) =>
          Promise.resolve({
            data: tables[t].filter((r) => vs.includes(r[col])),
            error: null,
          }),
      }),
    }),
  } as BankFileDb;
}

const supabase = (allowed: boolean) => ({
  rpc: async () => ({ data: allowed, error: null }),
});

function deps() {
  const calls: { header: string[]; rows: (string | number)[][] }[] = [];
  return {
    calls,
    d: {
      db: async () => fakeDb(),
      build: async (header: string[], rows: (string | number)[][]) => {
        calls.push({ header, rows });
        return "BASE64";
      },
    },
  };
}

describe("bank payout file", () => {
  it("refuses a caller without payroll permission and builds nothing", async () => {
    const { calls, d } = deps();
    await expect(
      exportBankPayoutBatchCore(
        { runId: "run-1" },
        { supabase: supabase(false) },
        d,
      ),
    ).rejects.toThrow(PAYROLL_EXPORT_DENIED_MESSAGE);
    expect(calls.length).toBe(0);
  });

  it("builds rows from the stored run even if the input supplies others", async () => {
    const { calls, d } = deps();
    const evil = {
      runId: "run-1",
      dataRows: [["Mallory", "Mallory", "X", "999", "X0", 9999999, "x"]],
      header: ["hacked"],
      filename: "evil.xlsx",
    };
    const res = await exportBankPayoutBatchCore(
      evil,
      { supabase: supabase(true) },
      d,
    );
    expect(res.filename).toBe("bank_payout_2026-10.xlsx");
    expect(calls[0].header[0]).toBe("Employee Name");
    expect(calls[0].rows).toEqual([
      [
        "Asha",
        "Asha K",
        "HDFC",
        "111",
        "HDFC0001",
        50000,
        "Salary for 2026-10",
      ],
    ]);
  });

  it("says plainly when the run does not exist", async () => {
    const { d } = deps();
    await expect(
      exportBankPayoutBatchCore(
        { runId: "nope" },
        { supabase: supabase(true) },
        d,
      ),
    ).rejects.toThrow("Payroll run not found.");
  });
});
