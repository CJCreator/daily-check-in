/**
 * Pure rules for reimbursement claims (WP 6.7): statuses, input checks and how approved claims
 * become a non-taxable earning on a payslip. No database access here; the server functions in
 * reimbursements.functions.ts and payroll.functions.ts call these.
 */

export const CLAIM_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "withdrawn",
  "paid",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  paid: "Paid",
};

export const MAX_CLAIM_AMOUNT = 10_000_000;

export function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export type ClaimInput = {
  categoryId: string;
  amount: number;
  expenseDate: string;
  description: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns the first problem with a new claim, or null when it can be filed. */
export function claimInputError(
  input: ClaimInput,
  today: string,
): string | null {
  if (!input.categoryId) return "Pick a category.";
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    return "Enter an amount above zero.";
  if (amount > MAX_CLAIM_AMOUNT) return "The amount is too large.";
  if (round2(amount) !== amount)
    return "The amount can have at most two decimal places.";
  if (!ISO_DATE.test(input.expenseDate))
    return "Enter the date of the expense.";
  if (input.expenseDate > today)
    return "The expense date cannot be in the future.";
  if (!input.description.trim()) return "Describe the expense.";
  if (input.description.trim().length > 500)
    return "The description is too long.";
  return null;
}

/** A claim as payroll sees it. */
export type PayableClaim = {
  id: string;
  employee_id: string;
  amount: number | string;
  expense_date: string;
  status: string;
  description?: string | null;
  category_label?: string | null;
  receipt_archived?: boolean;
};

/** One itemised line stored on the payslip. */
export type ReimbursementItem = {
  claim_id: string;
  amount: number;
  expense_date: string;
  category: string;
  description: string;
};

/**
 * The claims a payroll run pays for one employee: approved, not yet paid, filed for this employee,
 * with an expense date on or before the period end. A claim approved after the run was calculated is
 * not in the list the run was calculated with, so it waits for the next run.
 */
export function claimsPayableInRun(
  claims: PayableClaim[],
  employeeId: string,
  periodEnd: string,
): PayableClaim[] {
  return claims
    .filter(
      (c) =>
        c.employee_id === employeeId &&
        c.status === "approved" &&
        c.expense_date <= periodEnd,
    )
    .sort((a, b) =>
      a.expense_date === b.expense_date
        ? a.id.localeCompare(b.id)
        : a.expense_date.localeCompare(b.expense_date),
    );
}

export function buildReimbursementItems(claims: PayableClaim[]): {
  items: ReimbursementItem[];
  total: number;
} {
  const items = claims.map((c) => ({
    claim_id: c.id,
    amount: round2(Number(c.amount)),
    expense_date: c.expense_date,
    category: c.category_label ?? "Other",
    description: String(c.description ?? "").trim(),
  }));
  return { items, total: round2(items.reduce((s, i) => s + i.amount, 0)) };
}

/**
 * Net pay including reimbursements. Gross pay and the deductions are never changed by a claim, so
 * the gross used for TDS and statutory deductions stays what it was.
 */
export function netPayWithReimbursements(
  grossPay: number,
  totalDeductions: number,
  reimbursements: number,
): number {
  return round2(grossPay - totalDeductions + reimbursements);
}

export type ReceiptAttentionItem = {
  kind: "reimbursement_receipt_archived";
  claimId: string;
  employeeId: string;
  message: string;
};

/** Payroll attention items for approved claims whose receipt document has been archived. */
export function receiptAttentionItems(
  claims: (PayableClaim & { employee_name?: string | null })[],
): ReceiptAttentionItem[] {
  return claims
    .filter((c) => c.receipt_archived)
    .map((c) => ({
      kind: "reimbursement_receipt_archived" as const,
      claimId: c.id,
      employeeId: c.employee_id,
      message: `${c.employee_name ?? "An employee"}'s approved claim of ${formatClaimAmount(Number(c.amount))} (${c.expense_date}) has an archived receipt. Check it before finalizing the run.`,
    }));
}

export function formatClaimAmount(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
