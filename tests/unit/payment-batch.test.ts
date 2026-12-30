import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BANK_SHEET_DRAFT_MESSAGE,
  BANK_SHEET_NOTHING_TO_PAY_MESSAGE,
  cancelPaymentBatchCore,
  exportBankPayoutBatchCore,
  listPaymentBatchesCore,
  PAYROLL_EXPORT_DENIED_MESSAGE,
  type BankFileDb,
} from "../../src/lib/exportPayrollXlsx.functions";
import {
  PAYMENT_BATCH_EXISTS_MESSAGE,
  PAYMENT_BATCH_NOT_ACTIVE_MESSAGE,
  PAYMENT_BATCH_REASON_MESSAGE,
  PAYMENT_BATCH_UNAVAILABLE_MESSAGE,
  supabasePaymentBatchStore,
  type PaymentBatch,
  type PaymentBatchStore,
} from "../../src/lib/payment-batch.server";

/** One fake table row; the double reads and writes fields by name. */
type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** The fields of an audit row that these tests read. */
type AuditRecord = {
  action: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
};
type MemoryStore = ReturnType<typeof memoryBatchStore>;

function baseTables(): Tables {
  return {
    payroll_runs: [
      { id: "run-1", period_start: "2026-10-01", status: "finalized" },
      { id: "draft-1", period_start: "2026-11-01", status: "draft" },
    ],
    payslips: [
      {
        payroll_run_id: "run-1",
        employee_id: "e1",
        employee_name: "Asha",
        net_pay: 50000.5,
        disbursement_channel: "regular",
      },
      {
        payroll_run_id: "run-1",
        employee_id: "e2",
        employee_name: "Ravi",
        net_pay: 40000,
        disbursement_channel: "regular",
      },
      {
        payroll_run_id: "run-1",
        employee_id: "e3",
        employee_name: "Zero Pay",
        net_pay: 0,
        disbursement_channel: "regular",
      },
      {
        payroll_run_id: "draft-1",
        employee_id: "e1",
        employee_name: "Asha",
        net_pay: 1000,
        disbursement_channel: "regular",
      },
    ],
    employees: [
      {
        id: "e1",
        bank_account_holder_name: "Asha K",
        bank_name: "HDFC",
        bank_account_number: "111",
        bank_ifsc: "hdfc0001",
      },
      {
        id: "e2",
        bank_account_holder_name: null,
        bank_name: "SBI",
        bank_account_number: "222",
        bank_ifsc: "SBIN0002",
      },
      // e3 has no bank details, but has no pay either, so is left out.
      { id: "e3" },
    ],
  };
}

function fakeDb(tables: Tables): BankFileDb {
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

/** Behaves like the table with its "one active batch per run" unique index. */
function memoryBatchStore(): PaymentBatchStore & { rows: PaymentBatch[] } {
  const rows: PaymentBatch[] = [];
  return {
    rows,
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
        createdAt: "2026-12-01T10:00:00.000Z",
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
      };
      rows.push(b);
      return b;
    },
    async cancel({ batchId, cancelledBy, reason }) {
      const b = rows.find((r) => r.id === batchId && r.status === "active");
      if (!b) throw new Error(PAYMENT_BATCH_NOT_ACTIVE_MESSAGE);
      Object.assign(b, {
        status: "cancelled",
        cancelledBy,
        cancelledAt: "2026-12-01T11:00:00.000Z",
        cancelReason: reason,
      });
      return b;
    },
    async list(runId) {
      return {
        available: true,
        batches: rows.filter((r) => r.payrollRunId === runId).reverse(),
      };
    },
  };
}

const supabase = (allowed: boolean) => ({
  rpc: async () => ({ data: allowed, error: null }),
});
const ctx = (allowed = true) => ({ supabase: supabase(allowed), userId: "u1" });

function setup(
  opts: {
    tables?: Tables;
    store?: PaymentBatchStore;
    failAudit?: string;
    failBuild?: boolean;
  } = {},
) {
  const tables = opts.tables ?? baseTables();
  const store = opts.store ?? memoryBatchStore();
  const built: (string | number)[][][] = [];
  const audits: AuditRecord[] = [];
  const deps = {
    db: async () => fakeDb(tables),
    batches: async () => store,
    audit: async (entry: AuditRecord) => {
      if (opts.failAudit === entry.action) throw new Error("audit down");
      audits.push(entry);
    },
    build: async (_h: string[], rows: (string | number)[][]) => {
      if (opts.failBuild) throw new Error("build failed");
      built.push(rows);
      return "BASE64";
    },
  };
  return { tables, store, built, audits, deps };
}

describe("bank sheet contents", () => {
  it("leaves out zero-pay rows and never writes N/A", async () => {
    const { built, deps } = setup();
    const res = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    expect(built[0]).toEqual([
      [
        "Asha",
        "Asha K",
        "HDFC",
        "111",
        "HDFC0001",
        50000.5,
        "Salary for 2026-10",
      ],
      ["Ravi", "Ravi", "SBI", "222", "SBIN0002", 40000, "Salary for 2026-10"],
    ]);
    expect(JSON.stringify(built)).not.toContain("N/A");
    expect(res.employeeCount).toBe(2);
    expect(res.totalAmount).toBe(90000.5);
  });

  it("refuses, naming each employee, when bank details are missing", async () => {
    const tables = baseTables();
    tables.employees[0].bank_ifsc = "  ";
    tables.employees[1].bank_account_number = "N/A";
    const { built, store, deps } = setup({ tables });
    await expect(
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ).rejects.toThrow(
      "The bank sheet was not made because these employees have no bank account number or IFSC code: Asha, Ravi.",
    );
    expect(built.length).toBe(0);
    expect((store as MemoryStore).rows.length).toBe(0);
  });

  it("refuses when an included employee has no employee record", async () => {
    const tables = baseTables();
    tables.employees = tables.employees.filter((e) => e.id !== "e2");
    const { deps } = setup({ tables });
    await expect(
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ).rejects.toThrow(
      "this employee has no bank account number or IFSC code: Ravi.",
    );
  });

  it("refuses a draft run", async () => {
    const { deps } = setup();
    await expect(
      exportBankPayoutBatchCore({ runId: "draft-1" }, ctx(), deps),
    ).rejects.toThrow(BANK_SHEET_DRAFT_MESSAGE);
  });

  it("refuses when nobody has pay to transfer", async () => {
    const tables = baseTables();
    for (const p of tables.payslips) p.net_pay = 0;
    const { deps } = setup({ tables });
    await expect(
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ).rejects.toThrow(BANK_SHEET_NOTHING_TO_PAY_MESSAGE);
  });
});

describe("payment batch", () => {
  it("records a batch with who, count and total, and audits it", async () => {
    const { store, audits, deps } = setup();
    await exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps);
    const rows = (store as MemoryStore).rows as PaymentBatch[];
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      payrollRunId: "run-1",
      status: "active",
      createdBy: "u1",
      employeeCount: 2,
      totalAmount: 90000.5,
    });
    const created = audits.find((a) => a.action === "payment_batch_created");
    expect(created?.entityId).toBe(rows[0].id);
    expect(created?.metadata).toEqual({
      payrollRunId: "run-1",
      employeeCount: 2,
      totalAmount: 90000.5,
    });
  });

  it("blocks a second download while the first batch is active", async () => {
    const { built, audits, deps } = setup();
    await exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps);
    await expect(
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ).rejects.toThrow(PAYMENT_BATCH_EXISTS_MESSAGE);
    expect(built.length).toBe(1);
    expect(audits.some((a) => a.action === "payment_batch_refused")).toBe(true);
  });

  it("two downloads at once: only one gets a file", async () => {
    const { built, deps } = setup();
    const results = await Promise.allSettled([
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(built.length).toBe(1);
  });

  it("allows a new batch after the first is cancelled with a reason", async () => {
    const { store, audits, deps } = setup();
    const first = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    const cancelled = await cancelPaymentBatchCore(
      { batchId: first.batchId, reason: "  Bank rejected the file  " },
      ctx(),
      { batches: deps.batches, audit: deps.audit },
    );
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("Bank rejected the file");
    const audit = audits.find((a) => a.action === "payment_batch_cancelled");
    expect(audit?.entityId).toBe(first.batchId);
    expect(audit?.metadata.reason).toBe("Bank rejected the file");

    const second = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    expect(second.batchId).not.toBe(first.batchId);
    const rows = (store as MemoryStore).rows as PaymentBatch[];
    expect(rows.map((r) => r.status)).toEqual(["cancelled", "active"]);
  });

  it("refuses a cancel without a real reason", async () => {
    const { deps } = setup();
    const first = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    await expect(
      cancelPaymentBatchCore({ batchId: first.batchId, reason: "   " }, ctx(), {
        batches: deps.batches,
        audit: deps.audit,
      }),
    ).rejects.toThrow(PAYMENT_BATCH_REASON_MESSAGE);
  });

  it("refuses cancelling twice", async () => {
    const { deps } = setup();
    const first = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    const d = { batches: deps.batches, audit: deps.audit };
    await cancelPaymentBatchCore(
      { batchId: first.batchId, reason: "Wrong file" },
      ctx(),
      d,
    );
    await expect(
      cancelPaymentBatchCore(
        { batchId: first.batchId, reason: "Wrong file" },
        ctx(),
        d,
      ),
    ).rejects.toThrow(PAYMENT_BATCH_NOT_ACTIVE_MESSAGE);
  });

  it("only payroll staff can cancel or list batches", async () => {
    const { deps } = setup();
    await expect(
      cancelPaymentBatchCore(
        { batchId: "b1", reason: "Wrong file" },
        ctx(false),
        {
          batches: deps.batches,
          audit: deps.audit,
        },
      ),
    ).rejects.toThrow(PAYROLL_EXPORT_DENIED_MESSAGE);
    await expect(
      listPaymentBatchesCore({ runId: "run-1" }, ctx(false), {
        batches: deps.batches,
        names: async () => ({}),
      }),
    ).rejects.toThrow(PAYROLL_EXPORT_DENIED_MESSAGE);
  });

  it("lists batches with the names of who downloaded and cancelled", async () => {
    const { deps } = setup();
    const first = await exportBankPayoutBatchCore(
      { runId: "run-1" },
      ctx(),
      deps,
    );
    await cancelPaymentBatchCore(
      { batchId: first.batchId, reason: "Wrong file" },
      ctx(),
      { batches: deps.batches, audit: deps.audit },
    );
    const res = await listPaymentBatchesCore({ runId: "run-1" }, ctx(), {
      batches: deps.batches,
      names: async () => ({ u1: "Hema (HR)" }),
    });
    expect(res.available).toBe(true);
    expect(res.batches[0].createdByName).toBe("Hema (HR)");
    expect(res.batches[0].cancelledByName).toBe("Hema (HR)");
  });

  it("releases the batch when the file cannot be made, so HR is not locked out", async () => {
    for (const opts of [
      { failAudit: "payment_batch_created" },
      { failAudit: "read_statutory_identifiers" },
      { failBuild: true },
    ]) {
      const { store, built, deps } = setup(opts);
      await expect(
        exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
      ).rejects.toThrow();
      expect(built.length).toBe(0);
      const rows = (store as MemoryStore).rows as PaymentBatch[];
      expect(rows.length).toBe(1);
      expect(rows[0].status).toBe("cancelled");
      expect(rows[0].cancelReason).toContain("Cancelled automatically");
    }
  });
});

/** A minimal double of the service-role client's query builder for payment_batches. */
function pgDouble(result: { data: unknown; error: unknown }) {
  const calls: { op: string; args: unknown[] }[] = [];
  const chain: Record<string, unknown> = {};
  for (const op of ["insert", "update", "select", "eq", "order"]) {
    chain[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      return chain;
    };
  }
  chain.single = async () => result;
  chain.maybeSingle = async () => result;
  chain.then = (
    res: (value: unknown) => unknown,
    rej: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(res, rej);
  return { db: { from: () => chain }, calls };
}

describe("service-role batch store", () => {
  it("turns the unique-index error into the plain 'already exists' message", async () => {
    const { db } = pgDouble({
      data: null,
      error: { code: "23505", message: "dup" },
    });
    await expect(
      supabasePaymentBatchStore(db).create({
        runId: "run-1",
        createdBy: "u1",
        employeeCount: 1,
        totalAmount: 10,
      }),
    ).rejects.toThrow(PAYMENT_BATCH_EXISTS_MESSAGE);
  });

  it("refuses the download before migration 0121 is applied", async () => {
    const { db } = pgDouble({
      data: null,
      error: {
        code: "PGRST205",
        message: "Could not find the table 'public.payment_batches'",
      },
    });
    const store = supabasePaymentBatchStore(db);
    const { deps, built } = setup({ store });
    await expect(
      exportBankPayoutBatchCore({ runId: "run-1" }, ctx(), deps),
    ).rejects.toThrow(PAYMENT_BATCH_UNAVAILABLE_MESSAGE);
    expect(built.length).toBe(0);
    expect(await store.list("run-1")).toEqual({
      available: false,
      batches: [],
    });
  });

  it("cancels only an active batch", async () => {
    const { db, calls } = pgDouble({ data: null, error: null });
    await expect(
      supabasePaymentBatchStore(db).cancel({
        batchId: "b1",
        cancelledBy: "u1",
        reason: "Wrong file",
      }),
    ).rejects.toThrow(PAYMENT_BATCH_NOT_ACTIVE_MESSAGE);
    const eqs = calls.filter((c) => c.op === "eq").map((c) => c.args);
    expect(eqs).toContainEqual(["status", "active"]);
  });
});

describe("migration 0121", () => {
  const sql = readFileSync(
    join(
      import.meta.dir,
      "../../drizzle/migrations/0121_payment_batch_wiring.sql",
    ),
    "utf8",
  );
  it("lets the database allow only one active batch per run", () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS payment_batches_one_active_per_run\s+ON public\.payment_batches \(payroll_run_id\) WHERE status = 'active'/,
    );
  });
  it("keeps the table away from browsers", () => {
    expect(sql).toContain(
      "ALTER TABLE public.payment_batches ENABLE ROW LEVEL SECURITY",
    );
    expect(sql).toContain(
      "REVOKE ALL ON public.payment_batches FROM anon, authenticated",
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
  });
  it("requires a reason, who and when on a cancelled batch", () => {
    expect(sql).toMatch(/status = 'cancelled'\s+AND cancelled_by IS NOT NULL/);
    expect(sql).toContain("length(btrim(cancel_reason)) > 0");
  });
});
