/**
 * Server-side reimbursement helpers: what a payroll run pays, and the notifications that follow a
 * claim's life. Decisions themselves are made by the transition_reimbursement SQL function (0096).
 */

import {
  buildReimbursementItems,
  claimsPayableInRun,
  formatClaimAmount,
  isMissingSchemaError,
  receiptAttentionItems,
  type PayableClaim,
  type ReceiptAttentionItem,
  type ReimbursementItem,
} from "@/lib/reimbursements";
import { dbError } from "@/lib/server-utils.server";
import type { ChainStage } from "@/lib/approval";

// Typed as any: unit tests pass hand-written fakes to these functions, and a generated client type would reject them.
type Db = any;

/** One row of the payable-claims read (PAYABLE_COLUMNS, plus taxable when the migration exists). */
type PayableClaimRow = {
  id: string;
  employee_id: string;
  amount: number | string;
  expense_date: string;
  status: string;
  description: string;
  category?: { label?: string | null } | null;
  receipt?: { archived_at?: string | null } | null;
  taxable?: boolean | null;
};

const PAYABLE_COLUMNS =
  "id, employee_id, amount, expense_date, status, description, category:reimbursement_categories(label), receipt:employee_documents(archived_at)";

/**
 * Per employee: the itemised claims, `total` (all of them, paid on top of net salary) and
 * `taxableTotal` (the part from taxable Claim Categories). Payroll must add `taxableTotal` to the
 * month's taxable pay so TDS applies to it.
 */
type RunReimbursements = {
  byEmployee: Map<
    string,
    { items: ReimbursementItem[]; total: number; taxableTotal: number }
  >;
  attention: ReceiptAttentionItem[];
};

/**
 * Reads every approved, unpaid claim dated on or before the period end for the employees in a run
 * and itemises them per employee. Nothing is written: the same call on a recalculation returns the
 * same lines, so a claim is never counted twice or lost.
 */
export async function loadRunReimbursements(
  db: Db,
  periodEnd: string,
  employees: { id: string; name?: string | null }[],
): Promise<RunReimbursements> {
  const byEmployee: RunReimbursements["byEmployee"] = new Map();
  if (employees.length === 0) return { byEmployee, attention: [] };

  const read = (columns: string) =>
    db
      .from("reimbursement_claims")
      .select(columns)
      .eq("status", "approved")
      .lte("expense_date", periodEnd)
      .in(
        "employee_id",
        employees.map((e) => e.id),
      );
  // `taxable` arrives with migration 0136. Before it, every claim is non-taxable as it always was.
  let { data, error } = await read(`${PAYABLE_COLUMNS}, taxable`);
  if (error && isMissingSchemaError(error)) {
    ({ data, error } = await read(PAYABLE_COLUMNS));
  }
  if (error) throw dbError(error, "Could not load reimbursement claims.");

  const names = new Map(employees.map((e) => [e.id, e.name ?? null]));
  const claims: (PayableClaim & { employee_name?: string | null })[] = (
    (data ?? []) as unknown as PayableClaimRow[]
  ).map((row) => ({
    id: row.id as string,
    employee_id: row.employee_id as string,
    amount: row.amount as number | string,
    expense_date: row.expense_date as string,
    status: row.status as string,
    description: row.description as string,
    category_label: (row.category?.label as string | undefined) ?? null,
    receipt_archived: !!row.receipt?.archived_at,
    taxable: row.taxable === true,
    employee_name: names.get(row.employee_id as string) ?? null,
  }));

  const payable: typeof claims = [];
  for (const employee of employees) {
    const mine = claimsPayableInRun(claims, employee.id, periodEnd);
    if (mine.length === 0) continue;
    byEmployee.set(employee.id, buildReimbursementItems(mine));
    payable.push(...mine);
  }
  return { byEmployee, attention: receiptAttentionItems(payable) };
}

/** After a finalize: tell each employee which of their claims the run paid. */
export async function notifyClaimsPaid(db: Db, runId: string): Promise<void> {
  const { data, error } = await db
    .from("reimbursement_claims")
    .select("id, employee_id, amount")
    .eq("payroll_run_id", runId)
    .eq("status", "paid");
  if (error) throw dbError(error, "Could not load the paid claims.");
  const claims = (data ?? []) as {
    id: string;
    employee_id: string;
    amount: number | string;
  }[];
  if (claims.length === 0) return;
  const { notify, employeeUserId } = await import("@/lib/notify.server");
  const rows = [];
  for (const claim of claims) {
    rows.push({
      userId: await employeeUserId(db, claim.employee_id),
      type: "reimbursement_paid",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message: `Your reimbursement of ${formatClaimAmount(Number(claim.amount))} is included in payroll and marked paid.`,
    });
  }
  await notify(db, rows);
}

/** The paid claims a run settled; read before a reopen moves them back to approved. */
export async function claimsPaidByRun(
  db: Db,
  runId: string,
): Promise<{ id: string; employee_id: string; amount: number | string }[]> {
  const { data, error } = await db
    .from("reimbursement_claims")
    .select("id, employee_id, amount")
    .eq("payroll_run_id", runId)
    .eq("status", "paid");
  if (error) throw dbError(error, "Could not load the paid claims.");
  return (data ?? []) as {
    id: string;
    employee_id: string;
    amount: number | string;
  }[];
}

/** Owner's choice: tell each employee when a reopened run moves their paid claim back. */
export function claimReversedMessage(amount: number): string {
  return `Your reimbursement of ${formatClaimAmount(amount)} will now be paid in a later payroll run.`;
}

export async function notifyClaimsReversed(
  db: Db,
  claims: { id: string; employee_id: string; amount: number | string }[],
): Promise<void> {
  if (claims.length === 0) return;
  const { notify, employeeUserId } = await import("@/lib/notify.server");
  const rows = [];
  for (const claim of claims) {
    rows.push({
      userId: await employeeUserId(db, claim.employee_id),
      type: "reimbursement_payment_reversed",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message: claimReversedMessage(Number(claim.amount)),
    });
  }
  await notify(db, rows);
}

/** Everyone who can decide a claim for this employee (their managers and lead, and HR). */
export async function claimApproverUserIds(
  db: Db,
  employeeId: string,
): Promise<string[]> {
  const { stageApproverUserIds, usersWithRole } =
    await import("@/lib/notify.server");
  const stage: ChainStage = {
    id: "reimbursement",
    stage_order: 1,
    approver_role: "team_lead",
    timeout_days: null,
  };
  const scoped = await stageApproverUserIds(db, stage, employeeId);
  const hr = await usersWithRole(db, "hr_admin");
  const own = await (
    await import("@/lib/notify.server")
  ).employeeUserId(db, employeeId);
  return [...new Set([...scoped, ...hr])].filter((id) => id !== own);
}

/** In-app only (owner's choice): the approver message for a new claim, with its flags. */
export function claimSubmittedMessage(
  employeeName: string,
  amount: number,
  flags: { possibleDuplicate?: boolean; needsSecondApproval?: boolean } = {},
): string {
  const parts = [
    `${employeeName} submitted a reimbursement claim of ${formatClaimAmount(amount)}.`,
  ];
  if (flags.possibleDuplicate)
    parts.push(
      "Possible duplicate: it matches an earlier claim on amount, date and category, or on bill number.",
    );
  if (flags.needsSecondApproval) parts.push("It needs two approvals.");
  parts.push("Review it in Approvals.");
  return parts.join(" ");
}

export async function notifyClaimSubmitted(
  db: Db,
  claim: { id: string; employee_id: string; amount: number },
  employeeName: string,
  flags: { possibleDuplicate?: boolean; needsSecondApproval?: boolean } = {},
): Promise<void> {
  const { notify } = await import("@/lib/notify.server");
  const approvers = await claimApproverUserIds(db, claim.employee_id);
  await notify(
    db,
    approvers.map((userId) => ({
      userId,
      type: "reimbursement_submitted",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message: claimSubmittedMessage(employeeName, claim.amount, flags),
    })),
  );
}

/**
 * After the first of two approvals: tell the claimant, and ask the other approvers (not the one who
 * just approved) for the second approval.
 */
export async function notifyClaimFirstApproved(
  db: Db,
  claim: { id: string; employee_id: string; amount: number },
  firstApproverUserId: string,
): Promise<void> {
  const { notify, employeeUserId } = await import("@/lib/notify.server");
  const amount = formatClaimAmount(claim.amount);
  const approvers = (await claimApproverUserIds(db, claim.employee_id)).filter(
    (id) => id !== firstApproverUserId,
  );
  await notify(db, [
    {
      userId: await employeeUserId(db, claim.employee_id),
      // Links the claimant to /reimbursements (reimbursement_submitted links to /approvals).
      type: "reimbursement_approved",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message: `Your reimbursement claim of ${amount} has its first approval. It needs one more approval.`,
    },
    ...approvers.map((userId) => ({
      userId,
      type: "reimbursement_submitted",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message: `A reimbursement claim of ${amount} has its first approval and needs a second. Review it in Approvals.`,
    })),
  ]);
}

export async function notifyClaimDecided(
  db: Db,
  claim: { id: string; employee_id: string; amount: number },
  outcome: "approved" | "rejected",
  comment: string | null,
): Promise<void> {
  const { notify, employeeUserId } = await import("@/lib/notify.server");
  const userId = await employeeUserId(db, claim.employee_id);
  const amount = formatClaimAmount(claim.amount);
  await notify(db, [
    {
      userId,
      type:
        outcome === "approved"
          ? "reimbursement_approved"
          : "reimbursement_rejected",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      message:
        outcome === "approved"
          ? `Your reimbursement claim of ${amount} was approved. It will be paid in the next payroll run.`
          : `Your reimbursement claim of ${amount} was rejected: ${comment ?? ""}`.trim(),
    },
  ]);
}
