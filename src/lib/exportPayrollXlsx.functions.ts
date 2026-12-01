import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface ExportGridPayload {
  header: string[];
  dataRows: (string | number)[][];
  filename: string;
}

export const PAYROLL_EXPORT_DENIED_MESSAGE =
  "Only HR / Admin can download payroll files.";

export const BANK_PAYOUT_HEADER = [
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
      };
      in(col: string, values: string[]): PromiseLike<Result>;
    };
  };
}

/**
 * Builds the bank payout rows from the saved payroll run. Nothing the browser sends
 * is used for names, account numbers or amounts. Off-cycle settlements are left out
 * so they are never paid twice.
 */
export async function buildBankPayoutRowsFromRun(
  db: BankFileDb,
  runId: string,
): Promise<{ dataRows: (string | number)[][]; filename: string }> {
  const { data: run, error: runErr } = await db
    .from("payroll_runs")
    .select("id, period_start")
    .eq("id", runId)
    .maybeSingle();
  if (runErr) throw new Error("Could not read the payroll run. Try again.");
  if (!run || Array.isArray(run)) throw new Error("Payroll run not found.");

  const { data: slips, error: slipErr } = await db
    .from("payslips")
    .select("employee_id, employee_name, net_pay, disbursement_channel")
    .eq("payroll_run_id", runId);
  if (slipErr) throw new Error("Could not read the payslips. Try again.");
  const payslips = ((slips ?? []) as Row[]).filter(
    (p) => p.disbursement_channel !== "off_cycle_settlement",
  );

  const ids = payslips.map((p) => p.employee_id as string);
  const { data: emps, error: empErr } = ids.length
    ? await db
        .from("employees")
        .select(
          "id, bank_account_holder_name, bank_name, bank_account_number, bank_ifsc",
        )
        .in("id", ids)
    : { data: [], error: null };
  if (empErr) throw new Error("Could not read bank details. Try again.");
  const byId = new Map(((emps ?? []) as Row[]).map((e) => [e.id, e]));

  const period = String(run.period_start).slice(0, 7);
  const dataRows = payslips.map((p) => {
    const e = byId.get(p.employee_id);
    return [
      p.employee_name,
      e?.bank_account_holder_name || p.employee_name,
      e?.bank_name || "N/A",
      e?.bank_account_number || "N/A",
      e?.bank_ifsc || "N/A",
      p.net_pay,
      `Salary for ${period}`,
    ];
  });
  return { dataRows, filename: `bank_payout_${period}.xlsx` };
}

/** Checks payroll permission, then builds the bank file from the stored run. */
export async function exportBankPayoutBatchCore(
  data: { runId: string },
  context: { supabase: any; userId: string },
  deps: {
    db: () => Promise<BankFileDb>;
    /** Writes the critical audit row. A failure here refuses the export. */
    audit: (entry: {
      actorUserId: string;
      action: string;
      entityType: string;
      entityId: string | null;
      metadata: Record<string, unknown>;
    }) => Promise<void>;
    build: (header: string[], rows: (string | number)[][]) => Promise<string>;
  },
) {
  const { requirePermission } = await import("@/lib/authz.server");
  await requirePermission(
    context.supabase,
    "payroll.run",
    PAYROLL_EXPORT_DENIED_MESSAGE,
  );
  if (!data || typeof data.runId !== "string" || !data.runId) {
    throw new Error("Choose a payroll run to export.");
  }
  const { dataRows, filename } = await buildBankPayoutRowsFromRun(
    await deps.db(),
    data.runId,
  );
  // Same entry listStatutoryDetails writes. If it cannot be saved, the file is
  // not handed over (fail closed). Metadata holds no account numbers, IFSC or PAN.
  await deps.audit({
    actorUserId: context.userId,
    action: "read_statutory_identifiers",
    entityType: "employee",
    entityId: null,
    metadata: {
      source: "bank_payout_export",
      payrollRunId: data.runId,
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
  return { base64, filename };
}

export const exportPayrollRegisterXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ExportGridPayload) => input)
  .handler(async ({ data, context }) => {
    const { requirePermission } = await import("@/lib/authz.server");
    await requirePermission(
      context.supabase,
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
  .handler(async ({ data, context }) =>
    exportBankPayoutBatchCore(data, context, {
      db: async () => {
        const mod = await import("@/integrations/supabase/client.server");
        return mod.supabaseAdmin as unknown as BankFileDb;
      },
      audit: async (entry) => {
        const mod = await import("@/integrations/supabase/client.server");
        const { recordCriticalAudit } =
          await import("@/lib/audit-events.server");
        await recordCriticalAudit(mod.supabaseAdmin, entry);
      },
      build: async (header, rows) => {
        const { buildBankPayoutBatchXlsx } =
          await import("@/lib/exportPayrollXlsx.server");
        return buildBankPayoutBatchXlsx(header, rows);
      },
    }),
  );
