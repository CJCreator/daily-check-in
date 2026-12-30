/**
 * Bank Detail Change: a change to an employee's salary bank account needs `salary.edit`
 * and takes effect only after a second authorised person approves it.
 *
 * `saveEmployee` uses `planSalaryGuardedFields`:
 *   - without `salary.edit`, PAN, monthly TDS and bank fields are dropped (a profile form never loads them);
 *   - with `salary.edit`, PAN and TDS are written, and a changed bank account becomes a pending
 *     row in `public.bank_detail_changes` (migration 0120).
 *
 * `approveBankDetailChange` copies pending values onto the employee. The requester and account
 * holder cannot approve. Audit rows record ids and field names only (never account numbers, IFSC, or PAN).
 *
 * Before migration 0120 is applied, `loadPendingBankDetailChange` and `listBankDetailChanges`
 * answer `available: false`, and `saveEmployee` leaves stored bank details untouched.
 */
import {
  recordCriticalAudit,
  undoStep,
  type AuditWriter,
} from "@/lib/audit-events.server";
import { recordAuditLog } from "@/lib/security";
import { dbError } from "@/lib/user-message";

type Db = any;

const BANK_FIELDS = [
  "bank_name",
  "bank_account_number",
  "bank_ifsc",
  "bank_account_holder_name",
] as const;
type BankField = (typeof BANK_FIELDS)[number];
type BankFields = Record<BankField, string | null>;

/** Fields only a `salary.edit` holder may change through saveEmployee. */
const SALARY_GUARDED_FIELDS = ["pan", "monthly_tds", ...BANK_FIELDS] as const;
type SalaryGuardedField = (typeof SALARY_GUARDED_FIELDS)[number];

const BANK_CHANGE_TABLE = "bank_detail_changes";

export const BANK_CHANGE_UNAVAILABLE_MESSAGE =
  "Bank details can't be changed yet: the database update for bank detail approvals hasn't been applied. Other details were saved.";
export const BANK_CHANGE_ALREADY_PENDING_MESSAGE =
  "A bank detail change for this employee is already waiting for approval. Approve or reject it first.";
export const BANK_CHANGE_SELF_APPROVAL_MESSAGE =
  "You asked for this bank detail change, so someone else with salary permission must approve it.";
export const BANK_CHANGE_OWN_ACCOUNT_MESSAGE =
  "You can't approve a change to your own bank account. Someone else with salary permission must approve it.";
export const BANK_CHANGE_ALREADY_DECIDED_MESSAGE =
  "This bank detail change has already been approved or rejected.";
const BANK_CHANGE_NOT_FOUND_MESSAGE = "Bank detail change not found.";

/** True when an error says the bank_detail_changes table doesn't exist (migration 0120 not applied). */
export function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes(BANK_CHANGE_TABLE) &&
    /does not exist|could not find/i.test(message)
  );
}

function normalise(value: unknown): unknown {
  if (value === undefined || value === "") return null;
  return value;
}

/** A value a person actually entered: not blank, and for monthly TDS not the 0 a blank box sends. */
function isEntered(field: SalaryGuardedField, value: unknown): boolean {
  const v = normalise(value);
  if (v === null) return false;
  if (field === "monthly_tds") return Number(v) !== 0;
  return true;
}

type SalaryGuardPlan<P> = {
  /** What saveEmployee may write to public.employees. */
  payload: Omit<P, SalaryGuardedField> &
    Partial<Pick<P, Extract<keyof P, SalaryGuardedField>>>;
  /** New bank details to hold for a second person's approval, or null when the bank didn't change. */
  bankChange: BankFields | null;
  /** Guarded fields the caller entered but may not change (no salary permission). */
  ignoredFields: SalaryGuardedField[];
};

/**
 * Splits a saveEmployee payload by permission. `before` is the stored row on an edit and null on
 * create. On create, a `salary.edit` holder sets the first bank details directly: there is no
 * account to redirect yet, so that is not a Bank Detail Change.
 */
export function planSalaryGuardedFields<P extends Record<string, unknown>>(
  payload: P,
  opts: { canEditSalary: boolean; before: Record<string, unknown> | null },
): SalaryGuardPlan<P> {
  const { canEditSalary, before } = opts;
  const out: Record<string, unknown> = { ...payload };
  const ignoredFields: SalaryGuardedField[] = [];

  if (!canEditSalary) {
    for (const field of SALARY_GUARDED_FIELDS) {
      if (!(field in payload)) continue;
      const incoming = payload[field];
      const stored = before ? normalise(before[field]) : null;
      if (isEntered(field, incoming) && normalise(incoming) !== stored) {
        ignoredFields.push(field);
      }
      delete out[field];
    }
    return {
      payload: out as SalaryGuardPlan<P>["payload"],
      bankChange: null,
      ignoredFields,
    };
  }

  if (!before) {
    return {
      payload: out as SalaryGuardPlan<P>["payload"],
      bankChange: null,
      ignoredFields,
    };
  }

  const sentBank = BANK_FIELDS.some((field) => field in payload);
  const changed = BANK_FIELDS.some(
    (field) =>
      field in payload &&
      normalise(payload[field]) !== normalise(before[field]),
  );
  for (const field of BANK_FIELDS) delete out[field];
  const bankChange: BankFields | null =
    sentBank && changed
      ? (Object.fromEntries(
          BANK_FIELDS.map((field) => [
            field,
            field in payload
              ? (normalise(payload[field]) as string | null)
              : (normalise(before[field]) as string | null),
          ]),
        ) as BankFields)
      : null;
  return {
    payload: out as SalaryGuardPlan<P>["payload"],
    bankChange,
    ignoredFields,
  };
}

type PendingLookup =
  { available: false } | { available: true; pending: { id: string } | null };

/** Whether the table exists, and the employee's pending change if any. Run before any write. */
export async function loadPendingBankDetailChange(
  db: Db,
  employeeId: string,
): Promise<PendingLookup> {
  const { data, error } = await db
    .from(BANK_CHANGE_TABLE)
    .select("id")
    .eq("employee_id", employeeId)
    .eq("status", "pending")
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return { available: false };
    throw dbError(error, "Could not load bank detail changes.");
  }
  return { available: true, pending: data ? { id: data.id } : null };
}

/** Stores a Bank Detail Change as pending, with its audit row. Nothing on the employee changes. */
export async function requestBankDetailChange(
  db: Db,
  input: { employeeId: string; values: BankFields; requestedBy: string },
  write: AuditWriter = recordAuditLog,
): Promise<{ id: string }> {
  const { data, error } = await db
    .from(BANK_CHANGE_TABLE)
    .insert({
      employee_id: input.employeeId,
      ...input.values,
      status: "pending",
      requested_by: input.requestedBy,
    })
    .select("id")
    .single();
  if (error) {
    if (isMissingTableError(error))
      throw new Error(BANK_CHANGE_UNAVAILABLE_MESSAGE);
    if ((error as { code?: string }).code === "23505")
      throw new Error(BANK_CHANGE_ALREADY_PENDING_MESSAGE);
    throw dbError(error, "Could not save the bank detail change.");
  }
  try {
    await recordCriticalAudit(
      db,
      {
        actorUserId: input.requestedBy,
        action: "bank_detail_change_requested",
        entityType: "employees",
        entityId: input.employeeId,
        metadata: {
          employeeId: input.employeeId,
          changeId: data.id,
          fields: BANK_FIELDS.filter((f) => input.values[f] !== null),
        },
      },
      write,
    );
  } catch (err) {
    // No audit row, no pending change.
    await undoStep(
      db,
      undoTrace(input.requestedBy, input.employeeId, data.id, "remove_request"),
      () => db.from(BANK_CHANGE_TABLE).delete().eq("id", data.id),
      write,
    );
    throw err;
  }
  return { id: data.id };
}

type ChangeRow = BankFields & {
  id: string;
  employee_id: string;
  status: "pending" | "approved" | "rejected";
  requested_by: string;
  requested_at: string;
};

async function loadChange(db: Db, changeId: string): Promise<ChangeRow> {
  const { data, error } = await db
    .from(BANK_CHANGE_TABLE)
    .select(
      "id, employee_id, status, requested_by, requested_at, bank_name, bank_account_number, bank_ifsc, bank_account_holder_name",
    )
    .eq("id", changeId)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error))
      throw new Error(BANK_CHANGE_UNAVAILABLE_MESSAGE);
    throw dbError(error, "Could not load the bank detail change.");
  }
  if (!data) throw new Error(BANK_CHANGE_NOT_FOUND_MESSAGE);
  if (data.status !== "pending")
    throw new Error(BANK_CHANGE_ALREADY_DECIDED_MESSAGE);
  return data as ChangeRow;
}

/** Moves a pending change to `status` only if it is still pending. False when someone got there first. */
async function claim(
  db: Db,
  changeId: string,
  status: "approved" | "rejected",
  deciderUserId: string,
  note: string | null,
): Promise<boolean> {
  const { data, error } = await db
    .from(BANK_CHANGE_TABLE)
    .update({
      status,
      decided_by: deciderUserId,
      decided_at: new Date().toISOString(),
      decision_note: note,
    })
    .eq("id", changeId)
    .eq("status", "pending")
    .select("id");
  if (error) throw dbError(error, "Could not save the decision.");
  return Array.isArray(data) && data.length > 0;
}

function undoTrace(
  actorUserId: string,
  employeeId: string,
  changeId: string,
  step: "remove_request" | "reopen_request" | "restore_details",
) {
  return {
    actorUserId,
    action: "bank_detail_change_undo_failed",
    entityType: "employees",
    entityId: employeeId,
    metadata: { employeeId, changeId, step },
  };
}

async function unclaim(
  db: Db,
  change: { id: string; employee_id: string },
  actorUserId: string,
  write: AuditWriter,
): Promise<void> {
  await undoStep(
    db,
    undoTrace(actorUserId, change.employee_id, change.id, "reopen_request"),
    () =>
      db
        .from(BANK_CHANGE_TABLE)
        .update({
          status: "pending",
          decided_by: null,
          decided_at: null,
          decision_note: null,
        })
        .eq("id", change.id)
        .eq("status", "approved"),
    write,
  );
}

/**
 * A second authorised person approves: the pending values are copied onto the employee. The caller
 * has already checked `salary.edit`. The requester and the account holder are refused.
 */
export async function approveBankDetailChange(
  db: Db,
  input: { changeId: string; approverUserId: string },
  write: AuditWriter = recordAuditLog,
): Promise<{ employeeId: string }> {
  const change = await loadChange(db, input.changeId);
  if (change.requested_by === input.approverUserId)
    throw new Error(BANK_CHANGE_SELF_APPROVAL_MESSAGE);

  const { data: employee, error: empError } = await db
    .from("employees")
    .select(`id, user_id, ${BANK_FIELDS.join(", ")}`)
    .eq("id", change.employee_id)
    .maybeSingle();
  if (empError) throw dbError(empError, "Could not load employee details.");
  if (!employee) throw new Error("Employee not found.");
  if (employee.user_id && employee.user_id === input.approverUserId)
    throw new Error(BANK_CHANGE_OWN_ACCOUNT_MESSAGE);

  if (!(await claim(db, change.id, "approved", input.approverUserId, null)))
    throw new Error(BANK_CHANGE_ALREADY_DECIDED_MESSAGE);

  const previous = Object.fromEntries(
    BANK_FIELDS.map((f) => [f, employee[f] ?? null]),
  ) as BankFields;
  const next = Object.fromEntries(
    BANK_FIELDS.map((f) => [f, change[f] ?? null]),
  ) as BankFields;

  const { error: applyError } = await db
    .from("employees")
    .update(next)
    .eq("id", change.employee_id);
  if (applyError) {
    await unclaim(db, change, input.approverUserId, write);
    throw dbError(applyError, "Could not apply the new bank details.");
  }

  try {
    await recordCriticalAudit(
      db,
      {
        actorUserId: input.approverUserId,
        action: "bank_detail_change_approved",
        entityType: "employees",
        entityId: change.employee_id,
        metadata: {
          employeeId: change.employee_id,
          changeId: change.id,
          requestedBy: change.requested_by,
          changedFields: BANK_FIELDS.filter((f) => previous[f] !== next[f]),
        },
      },
      write,
    );
  } catch (err) {
    // No audit row, no change: put the old details back and reopen the request.
    const restored = await undoStep(
      db,
      undoTrace(
        input.approverUserId,
        change.employee_id,
        change.id,
        "restore_details",
      ),
      () => db.from("employees").update(previous).eq("id", change.employee_id),
      write,
    );
    // With the new details still in place, the request stays approved.
    if (restored) await unclaim(db, change, input.approverUserId, write);
    throw err;
  }
  return { employeeId: change.employee_id };
}

/** Rejects a pending change. Nothing on the employee changes. The requester may reject (withdraw). */
export async function rejectBankDetailChange(
  db: Db,
  input: { changeId: string; deciderUserId: string; note?: string | null },
  write: AuditWriter = recordAuditLog,
): Promise<{ employeeId: string }> {
  const change = await loadChange(db, input.changeId);
  const note = input.note?.trim() ? input.note.trim().slice(0, 500) : null;
  if (!(await claim(db, change.id, "rejected", input.deciderUserId, note)))
    throw new Error(BANK_CHANGE_ALREADY_DECIDED_MESSAGE);
  // A rejected change is final, so the audit write is attempted but cannot undo the decision.
  await recordCriticalAudit(
    db,
    {
      actorUserId: input.deciderUserId,
      action: "bank_detail_change_rejected",
      entityType: "employees",
      entityId: change.employee_id,
      metadata: {
        employeeId: change.employee_id,
        changeId: change.id,
        requestedBy: change.requested_by,
        withdrawnByRequester: change.requested_by === input.deciderUserId,
      },
    },
    write,
  );
  return { employeeId: change.employee_id };
}

type BankDetailChangeView = {
  id: string;
  employeeId: string;
  bankName: string | null;
  accountNumberLast4: string | null;
  ifsc: string | null;
  holderName: string | null;
  requestedAt: string;
  requestedByName: string | null;
  requestedByMe: boolean;
};

/** Pending changes for one employee, with the account number masked to its last 4 digits. */
export async function listPendingBankDetailChanges(
  db: Db,
  employeeId: string,
  viewerUserId: string,
): Promise<{ available: boolean; changes: BankDetailChangeView[] }> {
  const { data, error } = await db
    .from(BANK_CHANGE_TABLE)
    .select(
      "id, employee_id, requested_by, requested_at, bank_name, bank_account_number, bank_ifsc, bank_account_holder_name",
    )
    .eq("employee_id", employeeId)
    .eq("status", "pending")
    .order("requested_at", { ascending: false });
  if (error) {
    if (isMissingTableError(error)) return { available: false, changes: [] };
    throw dbError(error, "Could not load bank detail changes.");
  }
  const rows = (data ?? []) as ChangeRow[];
  const requesterIds = [...new Set(rows.map((r) => r.requested_by))];
  const names = new Map<string, string>();
  if (requesterIds.length > 0) {
    const { data: people, error: peopleErr } = await db
      .from("employees")
      .select("user_id, name")
      .in("user_id", requesterIds);
    if (peopleErr) throw dbError(peopleErr, "Could not load employee details.");
    for (const p of (people ?? []) as { user_id: string; name: string }[])
      names.set(p.user_id, p.name);
  }
  return {
    available: true,
    changes: rows.map((r) => ({
      id: r.id,
      employeeId: r.employee_id,
      bankName: r.bank_name,
      accountNumberLast4: r.bank_account_number
        ? r.bank_account_number.slice(-4)
        : null,
      ifsc: r.bank_ifsc,
      holderName: r.bank_account_holder_name,
      requestedAt: r.requested_at,
      requestedByName: names.get(r.requested_by) ?? null,
      requestedByMe: r.requested_by === viewerUserId,
    })),
  };
}
