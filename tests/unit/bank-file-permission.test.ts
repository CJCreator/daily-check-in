import { describe, expect, it } from "bun:test";
import {
  exportBankPayoutBatchCore,
  PAYROLL_EXPORT_DENIED_MESSAGE,
  type BankFileDb,
} from "../../src/lib/exportPayrollXlsx.functions";
import {
  PAYMENT_BATCH_EXISTS_MESSAGE,
  type PaymentBatch,
  type PaymentBatchStore,
} from "../../src/lib/payment-batch.server";

type Row = Record<string, unknown>;
type AuditEntry = Parameters<
  Parameters<typeof exportBankPayoutBatchCore>[2]["audit"]
>[0];

const tables: Record<string, Row[]> = {
  payroll_runs: [
    { id: "run-1", period_start: "2026-10-01", status: "finalized" },
  ],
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
          return Object.assign(Promise.resolve({ data: rows, error: null }), {
            maybeSingle: () =>
              Promise.resolve({ data: rows[0] ?? null, error: null }),
            order: () => ({
              range: (from: number, to: number) =>
                Promise.resolve({
                  data: rows.slice(from, to + 1),
                  error: null,
                }),
            }),
          });
        },
        in: (col: string, vs: unknown[]) =>
          Promise.resolve({
            data: tables[t].filter((r) => vs.includes(r[col])),
            error: null,
          }),
      }),
    }),
  } as unknown as BankFileDb;
}

/** A fresh in-memory batch store that allows one active batch per run. */
function memoryBatchStore(): PaymentBatchStore {
  const rows: PaymentBatch[] = [];
  return {
    async create({ runId, createdBy, employeeCount, totalAmount }) {
      if (rows.some((r) => r.payrollRunId === runId && r.status === "active"))
        throw new Error(PAYMENT_BATCH_EXISTS_MESSAGE);
      const b: PaymentBatch = {
        id: `b${rows.length + 1}`,
        payrollRunId: runId,
        status: "active",
        employeeCount,
        totalAmount,
        createdBy,
        createdAt: new Date().toISOString(),
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
      };
      rows.push(b);
      return b;
    },
    async cancel({ batchId, cancelledBy, reason }) {
      const b = rows.find((r) => r.id === batchId && r.status === "active");
      if (!b) throw new Error("not active");
      Object.assign(b, {
        status: "cancelled",
        cancelledBy,
        cancelledAt: new Date().toISOString(),
        cancelReason: reason,
      });
      return b;
    },
    async list(runId) {
      return {
        available: true,
        batches: rows.filter((r) => r.payrollRunId === runId),
      };
    },
  };
}

const supabase = (allowed: boolean) => ({
  rpc: async () => ({ data: allowed, error: null }),
});

function deps(auditFails = false) {
  const calls: { header: string[]; rows: (string | number)[][] }[] = [];
  const audits: AuditEntry[] = [];
  return {
    calls,
    audits,
    d: {
      db: async () => fakeDb(),
      batches: async () => memoryBatchStore(),
      audit: async (entry: AuditEntry) => {
        if (auditFails) throw new Error("audit down");
        audits.push(entry);
      },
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
        { supabase: supabase(false), userId: "u1" },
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
      { supabase: supabase(true), userId: "u1" },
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
        { supabase: supabase(true), userId: "u1" },
        d,
      ),
    ).rejects.toThrow("Payroll run not found.");
  });

  it("writes one critical audit entry with no account numbers", async () => {
    const { audits, d } = deps();
    await exportBankPayoutBatchCore(
      { runId: "run-1" },
      { supabase: supabase(true), userId: "u1" },
      d,
    );
    // One statutory-read entry, plus the Payment Batch entry (no bank details in either).
    const reads = audits.filter(
      (a) => a.action === "read_statutory_identifiers",
    );
    expect(reads.length).toBe(1);
    expect(reads[0].actorUserId).toBe("u1");
    expect(reads[0].metadata.payrollRunId).toBe("run-1");
    expect(reads[0].metadata.count).toBe(1);
    expect(audits.map((a) => a.action)).toEqual([
      "payment_batch_created",
      "read_statutory_identifiers",
    ]);
    const text = JSON.stringify(audits);
    expect(text).not.toContain("111");
    expect(text).not.toContain("HDFC0001");
  });

  it("writes no audit entry and reads nothing when permission is refused", async () => {
    let dbOpened = false;
    const { audits, d } = deps();
    await expect(
      exportBankPayoutBatchCore(
        { runId: "run-1" },
        { supabase: supabase(false), userId: "u1" },
        {
          ...d,
          db: async () => {
            dbOpened = true;
            return fakeDb();
          },
        },
      ),
    ).rejects.toThrow(PAYROLL_EXPORT_DENIED_MESSAGE);
    expect(audits.length).toBe(0);
    expect(dbOpened).toBe(false);
  });

  it("refuses to hand over the file when the audit entry cannot be saved", async () => {
    const { calls, d } = deps(true);
    await expect(
      exportBankPayoutBatchCore(
        { runId: "run-1" },
        { supabase: supabase(true), userId: "u1" },
        d,
      ),
    ).rejects.toThrow("audit down");
    expect(calls.length).toBe(0);
  });
});
