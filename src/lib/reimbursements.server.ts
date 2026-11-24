/**
 * Server-side reimbursement helpers: what a payroll run pays, and the notifications that follow a
 * claim's life. Decisions themselves are made by the transition_reimbursement SQL function (0096).
 */

import {
  buildReimbursementItems,
  claimsPayableInRun,
  formatClaimAmount,
  receiptAttentionItems,
  type PayableClaim,
  type ReceiptAttentionItem,
  type ReimbursementItem,
} from "@/lib/reimbursements";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

export type RunReimbursements = {
  byEmployee: Map<string, { items: ReimbursementItem[]; total: number }>;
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

  const { data, error } = await db
    .from("reimbursement_claims")
    .select(
      "id, employee_id, amount, expense_date, status, description, category:reimbursement_categories(label), receipt:employee_documents(archived_at)",
    )
    .eq("status", "approved")
    .lte("expense_date", periodEnd)
    .in(
      "employee_id",
      employees.map((e) => e.id),
    );
  if (error) throw dbError(error, "Could not load reimbursement claims.");

  const names = new Map(employees.map((e) => [e.id, e.name ?? null]));
  const claims: (PayableClaim & { employee_name?: string | null })[] = (
    (data ?? []) as any[]
  ).map((row) => ({
    id: row.id as string,
    employee_id: row.employee_id as string,
    amount: row.amount as number | string,
    expense_date: row.expense_date as string,
    status: row.status as string,
    description: row.description as string,
    category_label: (row.category?.label as string | undefined) ?? null,
    receipt_archived: !!row.receipt?.archived_at,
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
  const { data } = await db
    .from("reimbursement_claims")
    .select("id, employee_id, amount")
    .eq("payroll_run_id", runId)
    .eq("status", "paid");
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

/** Everyone who can decide a claim for this employee (their managers and lead, and HR). */
export async function claimApproverUserIds(
  db: Db,
  employeeId: string,
): Promise<string[]> {
  const { stageApproverUserIds, usersWithRole } =
    await import("@/lib/notify.server");
  const stage = {
    id: "reimbursement",
    stage_order: 1,
    approver_role: "team_lead",
    timeout_days: null,
  } as any;
  const scoped = await stageApproverUserIds(db, stage, employeeId);
  const hr = await usersWithRole(db, "hr_admin");
  const own = await (
    await import("@/lib/notify.server")
  ).employeeUserId(db, employeeId);
  return [...new Set([...scoped, ...hr])].filter((id) => id !== own);
}

export async function notifyClaimSubmitted(
  db: Db,
  claim: { id: string; employee_id: string; amount: number },
  employeeName: string,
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
      message: `${employeeName} submitted a reimbursement claim of ${formatClaimAmount(claim.amount)}. Review it in Approvals.`,
    })),
  );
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
