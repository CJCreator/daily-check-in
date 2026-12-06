/**
 * Payment Batch (CONTEXT.md): the recorded hand-off of one payroll run's net pay to the bank.
 *
 * Every successful bank sheet download inserts one row into public.payment_batches (migration
 * 0121). A partial unique index allows at most one active batch per run, so the database itself
 * refuses a second batch, even when two downloads start at the same moment. The earlier batch has
 * to be cancelled, with a reason, before the run can be downloaded again.
 *
 * Before migration 0121 is applied the table is missing. The bank sheet download is then refused
 * with a plain message (no file without a batch record), and the batch list says it is unavailable.
 *
 * `db` is the service-role client, typed structurally because the new table isn't in the generated
 * Supabase types until the types are regenerated after the migration.
 */
/** The only part of the service-role client this module uses. */
interface Db {
  from(table: string): unknown;
}

/** A PostgREST error as the client returns it. */
interface DbError {
  code?: string | null;
  message?: string | null;
}

/** A payment_batches row as selected by COLUMNS. */
interface BatchRow {
  id: string;
  payroll_run_id: string;
  status: string;
  employee_count: number | null;
  total_amount: number | null;
  created_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

/** The query builder calls used on payment_batches. */
interface BatchQuery extends PromiseLike<{
  data: BatchRow[] | null;
  error: DbError | null;
}> {
  insert(values: Record<string, unknown>): BatchQuery;
  update(values: Record<string, unknown>): BatchQuery;
  select(columns: string): BatchQuery;
  eq(column: string, value: string): BatchQuery;
  order(column: string, options: { ascending: boolean }): BatchQuery;
  single(): Promise<{ data: BatchRow | null; error: DbError | null }>;
  maybeSingle(): Promise<{ data: BatchRow | null; error: DbError | null }>;
}

/** The query builder calls used on employees by loadUserNames. */
interface EmployeeNamesQuery {
  select(columns: string): {
    in(
      column: string,
      values: string[],
    ): PromiseLike<{
      data: { user_id: string; name: string }[] | null;
      error: DbError | null;
    }>;
  };
}

function batchTable(db: Db): BatchQuery {
  // payment_batches is not in the generated types yet, so its query builder is typed here.
  return db.from(PAYMENT_BATCH_TABLE) as BatchQuery;
}

export const PAYMENT_BATCH_TABLE = "payment_batches";

export const PAYMENT_BATCH_EXISTS_MESSAGE =
  "A payment batch already exists for this run. Cancel it with a reason before downloading again.";
export const PAYMENT_BATCH_UNAVAILABLE_MESSAGE =
  "Bank sheet downloads are switched off until the database update for payment batches (migration 0121) is applied. Ask your administrator to apply it.";
export const PAYMENT_BATCH_NOT_ACTIVE_MESSAGE =
  "This payment batch is not active any more. It may already have been cancelled.";
export const PAYMENT_BATCH_REASON_MESSAGE =
  "Give a reason for cancelling this payment batch (at least 5 characters).";
export const PAYMENT_BATCH_REASON_TOO_LONG_MESSAGE =
  "Keep the reason under 500 characters.";

export const PAYMENT_BATCH_REASON_MIN = 5;
export const PAYMENT_BATCH_REASON_MAX = 500;

export type PaymentBatchStatus = "active" | "cancelled";

export interface PaymentBatch {
  id: string;
  payrollRunId: string;
  status: PaymentBatchStatus;
  employeeCount: number;
  totalAmount: number;
  createdBy: string;
  createdAt: string;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}

/** Where payment batches are kept. The service-role implementation is below; tests use a double. */
export interface PaymentBatchStore {
  /** Inserts an active batch. Throws PAYMENT_BATCH_EXISTS_MESSAGE when the run already has one. */
  create(input: {
    runId: string;
    createdBy: string;
    employeeCount: number;
    totalAmount: number;
  }): Promise<PaymentBatch>;
  /** Cancels an active batch. Throws PAYMENT_BATCH_NOT_ACTIVE_MESSAGE when it is not active. */
  cancel(input: {
    batchId: string;
    cancelledBy: string;
    reason: string;
  }): Promise<PaymentBatch>;
  /** Batches for a run, newest first. `available: false` before migration 0121. */
  list(runId: string): Promise<{ available: boolean; batches: PaymentBatch[] }>;
}

/** True when an error says the payment_batches table doesn't exist (migration 0121 not applied). */
export function isPaymentBatchTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes(PAYMENT_BATCH_TABLE) &&
    /does not exist|could not find/i.test(message)
  );
}

/** True when an insert hit the "one active batch per run" unique index. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** Trims and checks a cancel reason. Returns the clean reason or throws a plain message. */
export function cleanCancelReason(reason: unknown): string {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < PAYMENT_BATCH_REASON_MIN) {
    throw new Error(PAYMENT_BATCH_REASON_MESSAGE);
  }
  if (text.length > PAYMENT_BATCH_REASON_MAX) {
    throw new Error(PAYMENT_BATCH_REASON_TOO_LONG_MESSAGE);
  }
  return text;
}

function toBatch(row: BatchRow): PaymentBatch {
  return {
    id: String(row.id),
    payrollRunId: String(row.payroll_run_id),
    status: row.status === "cancelled" ? "cancelled" : "active",
    employeeCount: Number(row.employee_count ?? 0),
    totalAmount: Number(row.total_amount ?? 0),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    cancelledBy: row.cancelled_by ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancelReason: row.cancel_reason ?? null,
  };
}

const COLUMNS =
  "id, payroll_run_id, status, employee_count, total_amount, created_by, created_at, cancelled_by, cancelled_at, cancel_reason";

/** The service-role implementation of PaymentBatchStore. */
export function supabasePaymentBatchStore(db: Db): PaymentBatchStore {
  return {
    async create({ runId, createdBy, employeeCount, totalAmount }) {
      const { data, error } = await batchTable(db)
        .insert({
          payroll_run_id: runId,
          status: "active",
          employee_count: employeeCount,
          total_amount: totalAmount,
          created_by: createdBy,
        })
        .select(COLUMNS)
        .single();
      if (error) {
        if (isUniqueViolation(error))
          throw new Error(PAYMENT_BATCH_EXISTS_MESSAGE);
        if (isPaymentBatchTableMissing(error))
          throw new Error(PAYMENT_BATCH_UNAVAILABLE_MESSAGE);
        console.error(
          `[payment-batch] create failed code=${error.code ?? "none"}`,
        );
        throw new Error("Could not record the payment batch. Try again.");
      }
      return toBatch(data as BatchRow);
    },

    async cancel({ batchId, cancelledBy, reason }) {
      const { data, error } = await batchTable(db)
        .update({
          status: "cancelled",
          cancelled_by: cancelledBy,
          cancelled_at: new Date().toISOString(),
          cancel_reason: reason,
        })
        .eq("id", batchId)
        .eq("status", "active")
        .select(COLUMNS)
        .maybeSingle();
      if (error) {
        if (isPaymentBatchTableMissing(error))
          throw new Error(PAYMENT_BATCH_UNAVAILABLE_MESSAGE);
        console.error(
          `[payment-batch] cancel failed code=${error.code ?? "none"}`,
        );
        throw new Error("Could not cancel the payment batch. Try again.");
      }
      if (!data) throw new Error(PAYMENT_BATCH_NOT_ACTIVE_MESSAGE);
      return toBatch(data);
    },

    async list(runId) {
      const { data, error } = await batchTable(db)
        .select(COLUMNS)
        .eq("payroll_run_id", runId)
        .order("created_at", { ascending: false });
      if (error) {
        if (isPaymentBatchTableMissing(error))
          return { available: false, batches: [] };
        console.error(
          `[payment-batch] list failed code=${error.code ?? "none"}`,
        );
        throw new Error("Could not read the payment batches. Try again.");
      }
      return { available: true, batches: (data ?? []).map(toBatch) };
    },
  };
}

/** Looks up display names for auth user ids (from employees.user_id). Best effort. */
export async function loadUserNames(
  db: Db,
  userIds: string[],
): Promise<Record<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return {};
  try {
    const { data, error } = await (db.from("employees") as EmployeeNamesQuery)
      .select("user_id, name")
      .in("user_id", ids);
    if (error || !data) return {};
    const out: Record<string, string> = {};
    for (const row of data as { user_id: string; name: string }[]) {
      if (row.user_id && row.name) out[row.user_id] = row.name;
    }
    return out;
  } catch {
    return {};
  }
}
