/**
 * Pure rules for reimbursement claims (WP 6.7, claim rules 0136): statuses, input checks, per-category
 * caps, the taxable flag, the extra approval for large claims, Possible Duplicate Claims and how
 * approved claims become an earning on a payslip. No database access here; the server functions in
 * reimbursements.functions.ts and payroll.server.ts call these.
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
  /** Optional bill or invoice number printed on the receipt. */
  billNumber?: string;
  /** Optional GSTIN of the vendor that issued the bill. */
  vendorGstin?: string;
};

/** The claim form's fields, in the order their errors are reported. */
export const CLAIM_FIELDS = [
  "categoryId",
  "amount",
  "expenseDate",
  "description",
  "billNumber",
  "vendorGstin",
  "receipt",
] as const;
export type ClaimField = (typeof CLAIM_FIELDS)[number];
export type ClaimFieldErrors = Partial<Record<ClaimField, string>>;

/** The rules of the chosen Claim Category that a new claim is checked against. */
export type CategoryRules = {
  label: string;
  /** Per-claim cap in INR. null means no cap. */
  capAmount: number | null;
  taxable?: boolean;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const BILL_NUMBER_MAX = 60;
/** 2-digit state code, the vendor's PAN, entity number, "Z", check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function normaliseGstin(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function normaliseBillNumber(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

/** The cap message for a claim above its category's per-claim cap, or null when it fits. */
export function categoryCapError(
  amount: number,
  rules: CategoryRules | null | undefined,
): string | null {
  if (!rules) return null;
  const cap = rules.capAmount;
  if (cap === null || cap === undefined || !(cap > 0)) return null;
  if (Number(amount) <= cap) return null;
  return `${rules.label} claims are capped at ${formatClaimAmount(cap)} per claim.`;
}

/**
 * Every problem with a new claim, keyed by the field it belongs to, so the form can show each one
 * beside its field. Empty when the claim can be filed.
 */
export function claimFieldErrors(
  input: ClaimInput,
  today: string,
  rules?: CategoryRules | null,
): ClaimFieldErrors {
  const errors: ClaimFieldErrors = {};
  if (!input.categoryId) errors.categoryId = "Pick a category.";
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    errors.amount = "Enter an amount above zero.";
  else if (amount > MAX_CLAIM_AMOUNT)
    errors.amount = "The amount is too large.";
  else if (round2(amount) !== amount)
    errors.amount = "The amount can have at most two decimal places.";
  else {
    const cap = categoryCapError(amount, rules);
    if (cap) errors.amount = cap;
  }
  if (!ISO_DATE.test(input.expenseDate))
    errors.expenseDate = "Enter the date of the expense.";
  else if (input.expenseDate > today)
    errors.expenseDate = "The expense date cannot be in the future.";
  if (!input.description.trim()) errors.description = "Describe the expense.";
  else if (input.description.trim().length > 500)
    errors.description = "The description is too long.";
  const bill = normaliseBillNumber(input.billNumber);
  if (bill.length > BILL_NUMBER_MAX)
    errors.billNumber = `The bill number can be at most ${BILL_NUMBER_MAX} characters.`;
  const gstin = normaliseGstin(input.vendorGstin);
  if (gstin && !GSTIN_PATTERN.test(gstin))
    errors.vendorGstin =
      "Enter the vendor's 15-character GSTIN, for example 29ABCDE1234F1Z5, or leave it empty.";
  return errors;
}

/** The first problem from claimFieldErrors, in form order. */
export function firstClaimError(errors: ClaimFieldErrors): string | null {
  for (const field of CLAIM_FIELDS) {
    const message = errors[field];
    if (message) return message;
  }
  return null;
}

/** Returns the first problem with a new claim, or null when it can be filed. */
export function claimInputError(
  input: ClaimInput,
  today: string,
  rules?: CategoryRules | null,
): string | null {
  return firstClaimError(claimFieldErrors(input, today, rules));
}

// ------------------------------------------------------------------ receipt size
/** Vercel refuses a function request body above 4.5 MB. */
export const VERCEL_REQUEST_LIMIT_BYTES = 4.5 * 1024 * 1024;
/**
 * The receipt travels base64-encoded inside the JSON request (a third larger), so 3 MB of file
 * becomes 4 MB of request and stays under Vercel's limit with room for the other fields.
 */
export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;
export const MAX_RECEIPT_LABEL = "3 MB";

/** Base64 length of a file of the given size. */
export function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

export function receiptSizeError(bytes: number): string | null {
  if (bytes > MAX_RECEIPT_BYTES)
    return `The receipt is larger than ${MAX_RECEIPT_LABEL}. Upload a smaller scan or photo.`;
  return null;
}

// ------------------------------------------------------------------ extra approval
/** A claim above the configured amount needs one extra approval. null or 0 turns this off. */
export function needsSecondApproval(
  amount: number,
  threshold: number | null | undefined,
): boolean {
  if (threshold === null || threshold === undefined || !(threshold > 0))
    return false;
  return Number(amount) > threshold;
}

/** What the decide call did: a final decision, or the first of two approvals. */
export type DecisionOutcome = "approved" | "rejected" | "first_approved";

export function decisionOutcome(result: {
  status?: string | null;
  awaiting_second_approval?: boolean | null;
}): DecisionOutcome {
  if (result.awaiting_second_approval) return "first_approved";
  if (result.status === "approved") return "approved";
  if (result.status === "rejected") return "rejected";
  throw new Error("The claim decision came back in an unexpected state.");
}

export const DECISION_MESSAGE: Record<DecisionOutcome, string> = {
  approved: "Claim approved.",
  rejected: "Claim rejected.",
  first_approved:
    "First approval recorded. Another approver must approve this claim too.",
};

/** Plain-English approval progress for a pending claim that needs two approvals, or null. */
export function approvalProgress(claim: {
  status: string;
  needs_second_approval?: boolean | null;
  first_approved_by?: string | null;
}): string | null {
  if (claim.status !== "pending" || !claim.needs_second_approval) return null;
  return claim.first_approved_by
    ? "1 of 2 approvals given"
    : "Needs 2 approvals";
}

// ------------------------------------------------------------------ possible duplicates
export type DuplicateCandidate = {
  id: string;
  employee_id: string;
  amount: number | string;
  expense_date: string;
  category_id?: string | null;
  bill_number?: string | null;
  status: string;
  created_at: string;
};

/** Withdrawn and rejected claims are not counted: refiling after either is normal. */
const DUPLICATE_IGNORED_STATUSES = new Set(["withdrawn", "rejected"]);

function sameClaim(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  if (a.employee_id !== b.employee_id) return false;
  const billA = normaliseBillNumber(a.bill_number).toLowerCase();
  const billB = normaliseBillNumber(b.bill_number).toLowerCase();
  if (billA && billA === billB) return true;
  return (
    round2(Number(a.amount)) === round2(Number(b.amount)) &&
    a.expense_date === b.expense_date &&
    !!a.category_id &&
    a.category_id === b.category_id
  );
}

function filedBefore(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  return a.created_at === b.created_at
    ? a.id < b.id
    : a.created_at < b.created_at;
}

/**
 * Possible Duplicate Claims: for each claim, the earliest earlier claim by the same employee that
 * matches on amount, date and category, or on bill number. Flagged to the approver, never blocked.
 * Returns claim id -> id of the earlier claim it repeats.
 */
export function possibleDuplicates(
  claims: DuplicateCandidate[],
): Map<string, string> {
  const result = new Map<string, string>();
  const live = claims.filter((c) => !DUPLICATE_IGNORED_STATUSES.has(c.status));
  for (const claim of live) {
    let match: DuplicateCandidate | null = null;
    for (const other of live) {
      if (other.id === claim.id || !filedBefore(other, claim)) continue;
      if (!sameClaim(claim, other)) continue;
      if (!match || filedBefore(other, match)) match = other;
    }
    if (match) result.set(claim.id, match.id);
  }
  return result;
}

/** Whether a new claim repeats one of the employee's earlier claims. */
export function isPossibleDuplicate(
  candidate: Omit<DuplicateCandidate, "id" | "status" | "created_at">,
  earlierClaims: DuplicateCandidate[],
): boolean {
  const probe: DuplicateCandidate = {
    ...candidate,
    id: "￿",
    status: "pending",
    created_at: "9999-12-31T23:59:59Z",
  };
  return possibleDuplicates([...earlierClaims, probe]).has(probe.id);
}

// ------------------------------------------------------------------ "not migrated yet"
type PgLike = { code?: string | null; message?: string | null } | null;

/**
 * True only when a read or write failed because migration 0136 has not been applied yet: a missing
 * column, table or function. Permission and other errors are not hidden by this.
 */
export function isMissingSchemaError(error: PgLike | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  if (
    ["42703", "42P01", "42883", "PGRST204", "PGRST202", "PGRST205"].includes(
      code,
    )
  )
    return true;
  const message = String(error.message ?? "");
  return (
    /column .* does not exist/i.test(message) ||
    /relation .* does not exist/i.test(message) ||
    /could not find the .* column/i.test(message) ||
    /could not find the table/i.test(message)
  );
}

export const CLAIM_RULES_NOT_READY =
  "Claim rules can be set once the pending database update (0136 claim rules) is applied. Ask your admin to apply it.";
export const CLAIM_EXTRAS_NOT_READY =
  "Bill number and vendor GSTIN can be saved once a pending system update is applied. Leave them empty and submit again.";

// ------------------------------------------------------------------ payroll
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
  /** Set from the Claim Category when the claim was filed (0136). Absent before that migration. */
  taxable?: boolean | null;
};

/** One itemised line stored on the payslip. */
export type ReimbursementItem = {
  claim_id: string;
  amount: number;
  expense_date: string;
  category: string;
  description: string;
  /** True when the claim's category is taxable: the amount is taxable pay and TDS applies. */
  taxable: boolean;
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

/**
 * Itemises the claims a run pays. `total` is every claim (what the payslip pays on top of net salary
 * and what finalize_payroll_run checks); `taxableTotal` is the part from taxable categories, which
 * payroll must add to taxable pay for TDS.
 */
export function buildReimbursementItems(claims: PayableClaim[]): {
  items: ReimbursementItem[];
  total: number;
  taxableTotal: number;
} {
  const items = claims.map((c) => ({
    claim_id: c.id,
    amount: round2(Number(c.amount)),
    expense_date: c.expense_date,
    category: c.category_label ?? "Other",
    description: String(c.description ?? "").trim(),
    taxable: c.taxable === true,
  }));
  return {
    items,
    total: round2(items.reduce((s, i) => s + i.amount, 0)),
    taxableTotal: round2(
      items.reduce((s, i) => s + (i.taxable ? i.amount : 0), 0),
    ),
  };
}

/**
 * Net pay including reimbursements. Gross pay and the deductions are never changed by a claim here;
 * a taxable claim's TDS is worked out by payroll from `taxableTotal` and lands in the deductions.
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
