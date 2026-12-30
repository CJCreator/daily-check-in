import { fetchAll } from "@/lib/fetch-all";
import { inChunks } from "@/lib/in-chunks";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Types only (erased at build time); the module itself is loaded with await import() in handlers.
type PaymentBatch = import("@/lib/payment-batch.server").PaymentBatch;
type PaymentBatchStore = import("@/lib/payment-batch.server").PaymentBatchStore;
type UserClient = import("@/lib/authz.server").UserClient;

interface ExportGridPayload {
  header: string[];
  dataRows: (string | number)[][];
  filename: string;
}

export const PAYROLL_EXPORT_DENIED_MESSAGE =
  "Only HR / Admin can download payroll files.";

export const BANK_SHEET_DRAFT_MESSAGE =
  "Finalize this payroll run before downloading the bank sheet.";
export const BANK_SHEET_NOTHING_TO_PAY_MESSAGE =
  "No one in this run has pay to transfer, so there is no bank sheet to download.";

/** The refusal shown when some employees have no bank account number or IFSC code. */
function missingBankDetailsMessage(names: string[]): string {
  return `The bank sheet was not made because ${names.length === 1 ? "this employee has" : "these employees have"} no bank account number or IFSC code: ${names.join(", ")}. Add their bank details, then download again.`;
}

const BANK_PAYOUT_HEADER = [
  "Employee Name",
  "Beneficiary Account Holder",
  "Bank Name",
  "Account Number",
  "IFSC Code",
  "Disbursable Net Amount (INR)",
  "Payment Narration",
];

type Row = {
  id: string;
  period_start: string;
  status: string;
  employee_id: string;
  employee_name: string;
  net_pay: number;
  disbursement_channel: string;
  bank_account_holder_name: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
};
type Result = { data: Row[] | Row | null; error: { message: string } | null };
/** The small slice of the database client the bank file needs. Tests pass a double. */
export interface BankFileDb {
  from(table: string): {
    select(cols: string): {
      eq(
        col: string,
        value: string,
      ): PromiseLike<Result> & {
        maybeSingle(): PromiseLike<Result>;
        order(
          col: string,
          opts: { ascending: boolean },
        ): {
          range(
            from: number,
            to: number,
          ): PromiseLike<{
            data: Row[] | null;
            error: { message: string } | null;
          }>;
        };
      };
      in(col: string, values: string[]): PromiseLike<Result>;
    };
  };
}

/** A blank value, or a stored placeholder such as "N/A", is not a usable bank detail. */
function usable(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || /^(n\/?a|none|null|-+)$/i.test(text)) return null;
  return text;
}

/**
 * Builds the bank payout rows from the saved payroll run. Nothing the browser sends
 * is used for names, account numbers or amounts. Off-cycle settlements are left out
 * so they are never paid twice, and so are rows with no pay (net pay of zero or less).
 *
 * Refuses (throws) when the run is still a draft, when nobody has pay to transfer, or
 * when any included employee has no bank account number or IFSC code. The refusal
 * names those employees. A row is never written with "N/A" in it.
 */
async function buildBankPayoutRowsFromRun(
  db: BankFileDb,
  runId: string,
): Promise<{
  dataRows: (string | number)[][];
  filename: string;
  employeeCount: number;
  totalAmount: number;
}> {
  const { data: run, error: runErr } = await db
    .from("payroll_runs")
    .select("id, period_start, status")
    .eq("id", runId)
    .maybeSingle();
  if (runErr) throw new Error("Could not read the payroll run. Try again.");
  if (!run || Array.isArray(run)) throw new Error("Payroll run not found.");
  if (run.status !== "finalized" && run.status !== "published") {
    throw new Error(BANK_SHEET_DRAFT_MESSAGE);
  }

  const slips = await fetchAll<Row>((from, to) =>
    db
      .from("payslips")
      .select("employee_id, employee_name, net_pay, disbursement_channel")
      .eq("payroll_run_id", runId)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(() => {
    throw new Error("Could not read the payslips. Try again.");
  });
  const payslips = slips.filter(
    (p) =>
      p.disbursement_channel !== "off_cycle_settlement" &&
      Number(p.net_pay) > 0,
  );
  if (!payslips.length) throw new Error(BANK_SHEET_NOTHING_TO_PAY_MESSAGE);

  const ids = payslips.map((p) => p.employee_id as string);
  const { data: emps, error: empErr } = await inChunks(
    ids,
    (chunk) =>
      db
        .from("employees")
        .select(
          "id, bank_account_holder_name, bank_name, bank_account_number, bank_ifsc",
        )
        .in("id", chunk) as unknown as PromiseLike<{
        data: Row[] | null;
        error: { message: string } | null;
      }>,
  );
  if (empErr) throw new Error("Could not read bank details. Try again.");
  const byId = new Map((emps ?? []).map((e) => [e.id, e]));

  const missing = payslips
    .filter((p) => {
      const e = byId.get(p.employee_id);
      return !usable(e?.bank_account_number) || !usable(e?.bank_ifsc);
    })
    .map((p) => p.employee_name || "Unnamed employee");
  if (missing.length) throw new Error(missingBankDetailsMessage(missing));

  const period = String(run.period_start).slice(0, 7);
  let totalPaise = 0;
  const dataRows = payslips.map((p) => {
    const e = byId.get(p.employee_id)!;
    const amount = Number(p.net_pay);
    totalPaise += Math.round(amount * 100);
    return [
      p.employee_name,
      usable(e.bank_account_holder_name) ?? p.employee_name,
      usable(e.bank_name) ?? "",
      usable(e.bank_account_number)!,
      usable(e.bank_ifsc)!.toUpperCase(),
      amount,
      `Salary for ${period}`,
    ];
  });
  return {
    dataRows,
    filename: `bank_payout_${period}.xlsx`,
    employeeCount: dataRows.length,
    totalAmount: totalPaise / 100,
  };
}

type AuditEntry = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
};

/**
 * Checks payroll permission, builds the bank file from the stored run, and records it
 * as a Payment Batch.
 *
 * Order matters for money: the batch row is inserted before the file is built. The
 * database allows one active batch per run, so if two downloads race, the second insert
 * fails and that caller gets no file. If anything after the insert fails (the audit
 * entry or building the file), the batch is cancelled automatically so HR is not left
 * with an active batch and no file.
 */
export async function exportBankPayoutBatchCore(
  data: { runId: string },
  context: { supabase: unknown; userId: string },
  deps: {
    db: () => Promise<BankFileDb>;
    /** Writes a critical audit row. A failure here refuses the export. */
    audit: (entry: AuditEntry) => Promise<void>;
    build: (header: string[], rows: (string | number)[][]) => Promise<string>;
    /** Where payment batches are recorded (migration 0121). */
    batches: () => Promise<PaymentBatchStore>;
  },
) {
  const { requirePermission } = await import("@/lib/authz.server");
  await requirePermission(
    context.supabase as UserClient,
    "payroll.run",
    PAYROLL_EXPORT_DENIED_MESSAGE,
  );
  if (!data || typeof data.runId !== "string" || !data.runId) {
    throw new Error("Choose a payroll run to export.");
  }
  const runId = data.runId;
  // Best effort: a refused attempt is worth recording, but must not hide the reason.
  const recordRefusal = (err: unknown) =>
    deps
      .audit({
        actorUserId: context.userId,
        action: "payment_batch_refused",
        entityType: "payroll_run",
        entityId: runId,
        metadata: {
          payrollRunId: runId,
          reason: err instanceof Error ? err.message : "unknown",
        },
      })
      .catch(() => {});

  let built: Awaited<ReturnType<typeof buildBankPayoutRowsFromRun>>;
  try {
    built = await buildBankPayoutRowsFromRun(await deps.db(), runId);
  } catch (err) {
    await recordRefusal(err);
    throw err;
  }
  const { dataRows, filename, employeeCount, totalAmount } = built;

  const store = await deps.batches();
  let batch: PaymentBatch;
  try {
    batch = await store.create({
      runId,
      createdBy: context.userId,
      employeeCount,
      totalAmount,
    });
  } catch (err) {
    await recordRefusal(err);
    throw err;
  }

  try {
    await deps.audit({
      actorUserId: context.userId,
      action: "payment_batch_created",
      entityType: "payment_batch",
      entityId: batch.id,
      metadata: { payrollRunId: runId, employeeCount, totalAmount },
    });
    // Same entry listStatutoryDetails writes. If it cannot be saved, the file is
    // not handed over (fail closed). Metadata holds no account numbers, IFSC or PAN.
    await deps.audit({
      actorUserId: context.userId,
      action: "read_statutory_identifiers",
      entityType: "employee",
      entityId: null,
      metadata: {
        source: "bank_payout_export",
        payrollRunId: runId,
        paymentBatchId: batch.id,
        fields: [
          "bank_name",
          "bank_account_number",
          "bank_ifsc",
          "bank_account_holder_name",
        ],
        count: dataRows.length,
      },
    });
    const base64 = await deps.build(BANK_PAYOUT_HEADER, dataRows);
    return { base64, filename, batchId: batch.id, employeeCount, totalAmount };
  } catch (err) {
    // Release the batch: no file was handed over, so nothing was paid from it.
    const reason =
      "Cancelled automatically: the bank sheet could not be made, so no file was handed over.";
    try {
      await store.cancel({
        batchId: batch.id,
        cancelledBy: context.userId,
        reason,
      });
      await deps
        .audit({
          actorUserId: context.userId,
          action: "payment_batch_cancelled",
          entityType: "payment_batch",
          entityId: batch.id,
          metadata: { payrollRunId: runId, reason, automatic: true },
        })
        .catch(() => {});
    } catch {
      // The batch stays active; HR can cancel it from the payroll screen.
    }
    throw err;
  }
}

/** A Payment Batch as the payroll screen shows it. */
export interface PaymentBatchView extends PaymentBatch {
  createdByName: string | null;
  cancelledByName: string | null;
}

/** Lists the payment batches for a run, newest first. Payroll permission only. */
export async function listPaymentBatchesCore(
  data: { runId: string },
  context: { supabase: unknown },
  deps: {
    batches: () => Promise<PaymentBatchStore>;
    names: (userIds: string[]) => Promise<Record<string, string>>;
  },
): Promise<{ available: boolean; batches: PaymentBatchView[] }> {
  const { requirePermission } = await import("@/lib/authz.server");
  await requirePermission(
    context.supabase as UserClient,
    "payroll.run",
    PAYROLL_EXPORT_DENIED_MESSAGE,
  );
  if (!data || typeof data.runId !== "string" || !data.runId) {
    throw new Error("Choose a payroll run.");
  }
  const store = await deps.batches();
  const { available, batches } = await store.list(data.runId);
  const names = await deps.names(
    batches.flatMap((b) => [b.createdBy, b.cancelledBy ?? ""]),
  );
  return {
    available,
    batches: batches.map((b) => ({
      ...b,
      createdByName: names[b.createdBy] ?? null,
      cancelledByName: b.cancelledBy ? (names[b.cancelledBy] ?? null) : null,
    })),
  };
}

/** Cancels an active payment batch with a reason. Payroll permission only; audit-logged. */
export async function cancelPaymentBatchCore(
  data: { batchId: string; reason: string },
  context: { supabase: unknown; userId: string },
  deps: {
    batches: () => Promise<PaymentBatchStore>;
    audit: (entry: AuditEntry) => Promise<void>;
  },
): Promise<PaymentBatch> {
  const { requirePermission } = await import("@/lib/authz.server");
  await requirePermission(
    context.supabase as UserClient,
    "payroll.run",
    PAYROLL_EXPORT_DENIED_MESSAGE,
  );
  if (!data || typeof data.batchId !== "string" || !data.batchId) {
    throw new Error("Choose a payment batch to cancel.");
  }
  const { cleanCancelReason } = await import("@/lib/payment-batch.server");
  const reason = cleanCancelReason(data.reason);
  const store = await deps.batches();
  const batch = await store.cancel({
    batchId: data.batchId,
    cancelledBy: context.userId,
    reason,
  });
  // Critical: if this cannot be saved the caller sees an error. The batch is already
  // cancelled by then, which is the safe direction (no new file is handed over here).
  await deps.audit({
    actorUserId: context.userId,
    action: "payment_batch_cancelled",
    entityType: "payment_batch",
    entityId: batch.id,
    metadata: {
      payrollRunId: batch.payrollRunId,
      reason,
      employeeCount: batch.employeeCount,
      totalAmount: batch.totalAmount,
    },
  });
  return batch;
}

async function adminDb() {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function batchStore(): Promise<PaymentBatchStore> {
  const { supabasePaymentBatchStore } =
    await import("@/lib/payment-batch.server");
  return supabasePaymentBatchStore(await adminDb());
}

async function criticalAudit(entry: AuditEntry): Promise<void> {
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(await adminDb(), entry);
}

export const exportPayrollRegisterXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ExportGridPayload) => input)
  .handler(async ({ data, context }) => {
    const { requirePermission } = await import("@/lib/authz.server");
    await requirePermission(
      context.supabase as UserClient,
      "payroll.run",
      PAYROLL_EXPORT_DENIED_MESSAGE,
    );
    const { buildPayrollRegisterXlsx } =
      await import("@/lib/exportPayrollXlsx.server");
    const base64 = await buildPayrollRegisterXlsx(data.header, data.dataRows);
    return {
      base64,
      filename: data.filename,
    };
  });

export const exportBankPayoutBatchXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => ({ runId: input.runId }))
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return exportBankPayoutBatchCore(data, context, {
      db: async () => (await adminDb()) as unknown as BankFileDb,
      audit: criticalAudit,
      build: async (header, rows) => {
        const { buildBankPayoutBatchXlsx } =
          await import("@/lib/exportPayrollXlsx.server");
        return buildBankPayoutBatchXlsx(header, rows);
      },
      batches: batchStore,
    });
  });

export const listPaymentBatchesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => ({ runId: input.runId }))
  .handler(async ({ data, context }) =>
    listPaymentBatchesCore(data, context, {
      batches: batchStore,
      names: async (ids) => {
        const { loadUserNames } = await import("@/lib/payment-batch.server");
        return loadUserNames(await adminDb(), ids);
      },
    }),
  );

export const cancelPaymentBatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { batchId: string; reason: string }) => ({
    batchId: input.batchId,
    reason: input.reason,
  }))
  .handler(async ({ data, context }) =>
    cancelPaymentBatchCore(data, context, {
      batches: batchStore,
      audit: criticalAudit,
    }),
  );
