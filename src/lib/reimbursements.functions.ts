import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  hasOrgPermission,
  hasPermission,
  requireOrgPermission,
  requirePermission,
} from "@/lib/authz.server";
import { validateFileMagicBytes } from "@/lib/documents.functions";
import {
  base64Length,
  CLAIM_EXTRAS_NOT_READY,
  CLAIM_RULES_NOT_READY,
  claimFieldErrors,
  decisionOutcome,
  firstClaimError,
  isMissingSchemaError,
  isPossibleDuplicate,
  MAX_CLAIM_AMOUNT,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPT_LABEL,
  needsSecondApproval,
  normaliseBillNumber,
  normaliseGstin,
  possibleDuplicates,
  type CategoryRules,
  type DecisionOutcome,
  type DuplicateCandidate,
} from "@/lib/reimbursements";
import { round2 } from "@/lib/fnf";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type ReimbursementCategoryRow = {
  id: string;
  key: string;
  label: string;
  /** Per-claim cap in INR; null = no cap (always null before migration 0136). */
  cap_amount: number | null;
  /** Approved amounts are taxable pay (always false before migration 0136). */
  taxable: boolean;
};

export type ClaimRow = {
  id: string;
  employee_id: string;
  category_id: string | null;
  amount: number;
  expense_date: string;
  description: string;
  status: string;
  decided_at: string | null;
  decision_comment: string | null;
  forced: boolean;
  payroll_run_id: string | null;
  paid_on: string | null;
  created_at: string;
  category: { key: string; label: string } | null;
  employee?: { id: string; name: string; employee_code: string | null } | null;
  // Claim rules (0136). Before that migration these read as empty / false.
  bill_number: string | null;
  vendor_gstin: string | null;
  taxable: boolean;
  needs_second_approval: boolean;
  first_approved_by: string | null;
  first_approved_at: string | null;
  /** Id of an earlier claim this one may repeat (Possible Duplicate Claim); filled for approver and HR lists. */
  possible_duplicate_of: string | null;
};

const LEGACY_CLAIM_COLUMNS =
  "id, employee_id, category_id, amount, expense_date, description, status, decided_at, decision_comment, forced, payroll_run_id, paid_on, created_at, category:reimbursement_categories(key, label)";
const RULE_CLAIM_COLUMNS =
  "bill_number, vendor_gstin, taxable, needs_second_approval, first_approved_by, first_approved_at";
const EMPLOYEE_JOIN =
  "employee:employees!reimbursement_claims_employee_id_fkey(id, name, employee_code)";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

/**
 * The generated Database types lack the reimbursement settings table and the claim-rule columns
 * (migration 0136 may not be applied yet), so these queries use the untyped client and typed rows.
 */
type UntypedDb = SupabaseClient;
type ClaimQuery = ReturnType<ReturnType<UntypedDb["from"]>["select"]>;

type CategoryDbRow = {
  id: string;
  key?: string;
  label: string;
  active?: boolean;
  sort_order?: number;
  cap_amount?: number | string | null;
  taxable?: boolean | null;
};

/** Row boundary for results read through the untyped client (its select types are not generated). */
function rowsAs<T>(data: unknown): T[] {
  return (data ?? []) as T[];
}

function rowAs<T>(data: unknown): T | null {
  return (data ?? null) as T | null;
}

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function mapClaims(rows: unknown): ClaimRow[] {
  return rowsAs<Partial<ClaimRow>>(rows).map((r) => ({
    ...r,
    category_id: r.category_id ?? null,
    amount: Number(r.amount),
    bill_number: r.bill_number ?? null,
    vendor_gstin: r.vendor_gstin ?? null,
    taxable: r.taxable === true,
    needs_second_approval: r.needs_second_approval === true,
    first_approved_by: r.first_approved_by ?? null,
    first_approved_at: r.first_approved_at ?? null,
    possible_duplicate_of: null,
  })) as ClaimRow[];
}

/**
 * Reads claims with the claim-rule columns when migration 0136 is applied, and without them before.
 * Only a missing column falls back; any other error is reported.
 */
async function readClaims(
  client: UntypedDb,
  withEmployee: boolean,
  refine: (query: ClaimQuery) => ClaimQuery,
): Promise<ClaimRow[]> {
  const base = withEmployee
    ? `${LEGACY_CLAIM_COLUMNS}, ${EMPLOYEE_JOIN}`
    : LEGACY_CLAIM_COLUMNS;
  const run = (columns: string) =>
    refine(client.from("reimbursement_claims").select(columns));
  let { data, error } = await run(`${base}, ${RULE_CLAIM_COLUMNS}`);
  if (error && isMissingSchemaError(error)) ({ data, error } = await run(base));
  if (error) throw dbError(error, "Could not load reimbursement claims.");
  return mapClaims(data);
}

/**
 * Marks each claim that repeats an earlier claim by the same employee (Possible Duplicate Claim).
 * Compares with the employees' claims from the last 13 months. A failure here never hides the list.
 */
async function markPossibleDuplicates(
  client: UntypedDb,
  rows: ClaimRow[],
): Promise<ClaimRow[]> {
  if (rows.length === 0) return rows;
  const ids = [...new Set(rows.map((r) => r.employee_id))];
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const run = (columns: string) =>
    client
      .from("reimbursement_claims")
      .select(columns)
      .in("employee_id", ids)
      .gte("created_at", since)
      .limit(5000);
  const base =
    "id, employee_id, amount, expense_date, category_id, status, created_at";
  let { data, error } = await run(`${base}, bill_number`);
  if (error && isMissingSchemaError(error)) ({ data, error } = await run(base));
  if (error) {
    console.error("Could not check claims for possible duplicates:", error);
    return rows;
  }
  const byId = new Map<string, DuplicateCandidate>();
  for (const c of rowsAs<DuplicateCandidate>(data)) byId.set(c.id, c);
  for (const r of rows) if (!byId.has(r.id)) byId.set(r.id, r);
  const dupes = possibleDuplicates([...byId.values()]);
  return rows.map((r) => ({
    ...r,
    possible_duplicate_of: dupes.get(r.id) ?? null,
  }));
}

/** Whether migration 0136 (claim rules) has been applied. */
async function claimRulesReady(db: UntypedDb): Promise<boolean> {
  const { error } = await db
    .from("reimbursement_settings")
    .select("id, second_approval_above")
    .limit(1);
  if (!error) return true;
  if (isMissingSchemaError(error)) return false;
  throw dbError(error, "Could not load the claim rules.");
}

async function secondApprovalThreshold(db: UntypedDb): Promise<number | null> {
  const { data, error } = await db
    .from("reimbursement_settings")
    .select("second_approval_above")
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw dbError(error, "Could not load the claim rules.");
  }
  const row = rowAs<{ second_approval_above: number | string | null }>(data);
  return row?.second_approval_above == null
    ? null
    : Number(row.second_approval_above);
}

async function myEmployeeId(
  supabase: UntypedDb,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("employees")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load your employee record.");
  if (!data?.id)
    throw new Error("Your account isn't linked to an employee record.");
  return data.id as string;
}

function text(value: unknown, label: string, max = 500): string {
  const s = String(value ?? "").trim();
  if (!s) throw new Error(`${label} is required.`);
  if (s.length > max) throw new Error(`${label} is too long.`);
  return s;
}

const HR_VIEW_DENIED = "Only HR / Admin can see all reimbursement claims.";
const RULES_DENIED =
  "Only HR / Admin with payroll access can change claim rules.";

export const listReimbursementCategories = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReimbursementCategoryRow[]> => {
    const run = (columns: string) =>
      (context.supabase as UntypedDb)
        .from("reimbursement_categories")
        .select(columns)
        .eq("active", true)
        .order("sort_order");
    let { data, error } = await run("id, key, label, cap_amount, taxable");
    if (error && isMissingSchemaError(error))
      ({ data, error } = await run("id, key, label"));
    if (error) throw dbError(error, "Could not load reimbursement categories.");
    return rowsAs<CategoryDbRow & { key: string }>(data).map((c) => ({
      id: c.id,
      key: c.key,
      label: c.label,
      cap_amount: c.cap_amount == null ? null : Number(c.cap_amount),
      taxable: c.taxable === true,
    }));
  });

/** The signed-in employee's own claims, newest first. */
export const listMyClaims = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimRow[]> => {
    const me = await myEmployeeId(context.supabase, context.userId);
    return readClaims(context.supabase, false, (q) =>
      q.eq("employee_id", me).order("created_at", { ascending: false }),
    );
  });

/**
 * Pending claims the caller may decide (request.approve over the claimant), never their own, and
 * never one where they already gave the first of two approvals. Possible duplicates are marked.
 */
export const listClaimsToApprove = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimRow[]> => {
    const { data: me, error: meErr } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not load your employee record.");
    const all = await readClaims(context.supabase, true, (q) =>
      q.eq("status", "pending").order("created_at", { ascending: true }),
    );
    const rows = all.filter(
      (r) =>
        r.employee_id !== me?.id && (!me?.id || r.first_approved_by !== me.id),
    );
    // Row-level security also lets payroll and HR-report readers see claims, so confirm the approval right.
    const ids = [...new Set(rows.map((r) => r.employee_id))];
    const allowed = new Set<string>();
    await Promise.all(
      ids.map(async (id) => {
        if (await hasPermission(context.supabase, "request.approve", id))
          allowed.add(id);
      }),
    );
    return markPossibleDuplicates(
      context.supabase,
      rows.filter((r) => allowed.has(r.employee_id)),
    );
  });

/** HR view: every claim, optionally by status and employee. Possible duplicates are marked. */
export const listAllClaims = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { status?: string | null; employeeId?: string | null }) => ({
      status: input?.status ? String(input.status) : null,
      employeeId: input?.employeeId ? String(input.employeeId) : null,
    }),
  )
  .handler(async ({ data, context }): Promise<ClaimRow[]> => {
    const allowed =
      (await hasOrgPermission(context.supabase, "payroll.run")) ||
      (await hasOrgPermission(context.supabase, "reports.hr"));
    if (!allowed) throw new Error(HR_VIEW_DENIED);
    const rows = await readClaims(context.supabase, true, (q) => {
      let query = q.order("created_at", { ascending: false }).limit(500);
      if (data.status) query = query.eq("status", data.status);
      if (data.employeeId) query = query.eq("employee_id", data.employeeId);
      return query;
    });
    return markPossibleDuplicates(context.supabase, rows);
  });

type SubmitInput = {
  categoryId: string;
  amount: number;
  expenseDate: string;
  description: string;
  billNumber?: string | null;
  vendorGstin?: string | null;
  fileName: string;
  contentType: string;
  base64: string;
};

export const submitClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SubmitInput) => {
    const base64 = String(input?.base64 ?? "");
    if (!base64) throw new Error("Attach the receipt.");
    if (base64.length > base64Length(MAX_RECEIPT_BYTES) + 8)
      throw new Error(`The receipt is larger than ${MAX_RECEIPT_LABEL}.`);
    return {
      categoryId: text(input?.categoryId, "Category", 60),
      amount: Number(input?.amount),
      expenseDate: text(input?.expenseDate, "Expense date", 10),
      description: text(input?.description, "Description"),
      billNumber: normaliseBillNumber(input?.billNumber),
      vendorGstin: normaliseGstin(input?.vendorGstin),
      fileName: text(input?.fileName, "File name", 255),
      contentType: String(input?.contentType ?? ""),
      base64,
    };
  })
  .handler(async ({ data, context }) => {
    const employeeId = await myEmployeeId(context.supabase, context.userId);
    await requirePermission(
      context.supabase,
      "reimbursement.claim",
      "You can't file reimbursement claims.",
      employeeId,
    );

    const db = await admin();
    const readCategory = (columns: string) =>
      (db as UntypedDb)
        .from("reimbursement_categories")
        .select(columns)
        .eq("id", data.categoryId)
        .maybeSingle();
    let rulesReady = true;
    let { data: categoryData, error: categoryError } = await readCategory(
      "id, label, active, cap_amount, taxable",
    );
    if (categoryError && isMissingSchemaError(categoryError)) {
      rulesReady = false;
      ({ data: categoryData, error: categoryError } =
        await readCategory("id, label, active"));
    }
    if (categoryError)
      throw dbError(categoryError, "Could not load the category.");
    const category = rowAs<CategoryDbRow>(categoryData);
    const rules: CategoryRules | null = category
      ? {
          label: category.label,
          capAmount:
            category.cap_amount == null ? null : Number(category.cap_amount),
          taxable: category.taxable === true,
        }
      : null;

    // Every check, the category cap included, runs before the receipt is stored, so a refused claim
    // never leaves an orphaned receipt behind.
    const problem = firstClaimError(
      claimFieldErrors(
        {
          categoryId: data.categoryId,
          amount: data.amount,
          expenseDate: data.expenseDate,
          description: data.description,
          billNumber: data.billNumber,
          vendorGstin: data.vendorGstin,
        },
        getTodayInIst(),
        rules,
      ),
    );
    if (problem) throw new Error(problem);
    if (!category || !category.active) throw new Error("Pick a category.");
    if (!rulesReady && (data.billNumber || data.vendorGstin))
      throw new Error(CLAIM_EXTRAS_NOT_READY);

    const bytes = Uint8Array.from(Buffer.from(data.base64, "base64"));
    if (bytes.length > MAX_RECEIPT_BYTES)
      throw new Error(`The receipt is larger than ${MAX_RECEIPT_LABEL}.`);
    validateFileMagicBytes(bytes);

    // Flags for the approver; worked out before filing so the new claim is not compared with itself.
    let possibleDuplicate = false;
    try {
      const run = (columns: string) =>
        (db as UntypedDb)
          .from("reimbursement_claims")
          .select(columns)
          .eq("employee_id", employeeId)
          .in("status", ["pending", "approved", "paid"])
          .limit(5000);
      const base =
        "id, employee_id, amount, expense_date, category_id, status, created_at";
      let { data: earlier, error } = await run(
        rulesReady ? `${base}, bill_number` : base,
      );
      if (error && isMissingSchemaError(error))
        ({ data: earlier, error } = await run(base));
      if (error)
        throw dbError(error, "Could not check the claim for duplicates.");
      possibleDuplicate = isPossibleDuplicate(
        {
          employee_id: employeeId,
          amount: data.amount,
          expense_date: data.expenseDate,
          category_id: category.id,
          bill_number: data.billNumber || null,
        },
        rowsAs<DuplicateCandidate>(earlier),
      );
    } catch (e) {
      console.error("Could not check a new claim for duplicates:", e);
    }
    const twoApprovals = rulesReady
      ? needsSecondApproval(data.amount, await secondApprovalThreshold(db))
      : false;

    const { storeEmployeeDocument } = await import("@/lib/documents.server");
    const receipt = await storeEmployeeDocument({
      employeeId,
      typeKey: "receipt",
      title: `Receipt: ${category.label} ${data.expenseDate}`,
      fileName: data.fileName,
      bytes,
      contentType: data.contentType,
      issuedOn: data.expenseDate,
      uploadedBy: context.userId,
      db,
    });

    // taxable and needs_second_approval are set by the database (0136 trigger), not by the caller.
    // Before 0136 the bill number and GSTIN columns don't exist, so they are left out.
    const row = {
      employee_id: employeeId,
      category_id: category.id,
      amount: data.amount,
      expense_date: data.expenseDate,
      description: data.description,
      receipt_document_id: receipt.id,
      ...(rulesReady
        ? {
            bill_number: data.billNumber || null,
            vendor_gstin: data.vendorGstin || null,
          }
        : {}),
    };
    const { data: claim, error } = await (db as UntypedDb)
      .from("reimbursement_claims")
      .insert(row)
      .select("id")
      .single();
    if (error || !claim) {
      // The claim was not filed, so the receipt must not stay behind as an orphan document.
      try {
        const { archiveEmployeeDocument } =
          await import("@/lib/documents.server");
        await archiveEmployeeDocument(db, {
          documentId: receipt.id,
          archivedBy: context.userId,
          reason: "Claim could not be filed",
        });
      } catch (cleanupError) {
        console.error(
          `[reimbursements] Orphaned receipt ${receipt.id} for employee ${employeeId} could not be archived after a failed claim:`,
          cleanupError,
        );
        const { recordAuditLog } = await import("@/lib/security");
        await recordAuditLog(db, {
          actorUserId: context.userId,
          action: "reimbursement_receipt_orphaned",
          entityType: "employee_documents",
          entityId: receipt.id,
          metadata: {
            employeeId,
            reason:
              "Claim could not be filed and the receipt could not be archived.",
            error:
              cleanupError instanceof Error
                ? cleanupError.message
                : String(cleanupError),
          },
        }).catch(() => undefined);
      }
      throw new Error(error?.message ?? "Could not file the claim.");
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: context.userId,
      action: "reimbursement_submitted",
      entityType: "reimbursement_claims",
      entityId: claim.id,
      metadata: {
        employeeId,
        amount: data.amount,
        category: category.label,
        expenseDate: data.expenseDate,
        receiptDocumentId: receipt.id,
        billNumber: data.billNumber || null,
        vendorGstin: data.vendorGstin || null,
        possibleDuplicate,
        needsSecondApproval: twoApprovals,
      },
    });

    try {
      const { data: me, error: meErr } = await db
        .from("employees")
        .select("name")
        .eq("id", employeeId)
        .maybeSingle();
      // The claim is saved; a missing name only changes the notice text.
      if (meErr) console.error("Could not load the claimant's name:", meErr);
      const { notifyClaimSubmitted } =
        await import("@/lib/reimbursements.server");
      await notifyClaimSubmitted(
        db,
        { id: claim.id, employee_id: employeeId, amount: data.amount },
        me?.name ?? "An employee",
        { possibleDuplicate, needsSecondApproval: twoApprovals },
      );
    } catch (e) {
      console.error("Could not notify approvers of a claim:", e);
    }
    return {
      ok: true as const,
      claimId: claim.id as string,
      possibleDuplicate,
      needsSecondApproval: twoApprovals,
    };
  });

const DECISIONS = ["approve", "reject", "force_approve", "force_reject"];

const DECISION_AUDIT_ACTION: Record<DecisionOutcome, string> = {
  approved: "reimbursement_approved",
  rejected: "reimbursement_rejected",
  first_approved: "reimbursement_first_approved",
};

/**
 * Approve or reject a pending claim. The database function checks who may act, locks the row and
 * records the history; it runs as the signed-in user so it reads their identity from the session.
 * A claim that needs two approvals stays pending after the first ("first_approved").
 */
export const decideClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { claimId: string; action: string; comment?: string | null }) => {
      const action = String(input?.action ?? "");
      if (!DECISIONS.includes(action)) throw new Error("Unknown action.");
      const comment = input?.comment ? String(input.comment).trim() : "";
      if (action.endsWith("reject") && !comment)
        throw new Error("A reason is required to reject a claim.");
      return {
        claimId: text(input?.claimId, "Claim", 60),
        action,
        comment: comment ? comment.slice(0, 500) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: result, error } = await (context.supabase as UntypedDb).rpc(
      "transition_reimbursement",
      {
        _claim_id: data.claimId,
        _action: data.action,
        _comment: data.comment,
      },
    );
    if (error) throw dbError(error, "Could not record the decision.");
    const raw = result as {
      status: string;
      awaiting_second_approval?: boolean;
      employee_id: string;
      amount: number | string;
      forced: boolean;
    };
    const outcome = decisionOutcome(raw);

    const db = await admin();
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: DECISION_AUDIT_ACTION[outcome],
        entityType: "reimbursement_claims",
        entityId: data.claimId,
        metadata: {
          employeeId: raw.employee_id,
          amount: Number(raw.amount),
          forced: raw.forced,
          comment: data.comment,
        },
      },
      { critical: true },
    );
    try {
      const claim = {
        id: data.claimId,
        employee_id: raw.employee_id,
        amount: Number(raw.amount),
      };
      const { notifyClaimDecided, notifyClaimFirstApproved } =
        await import("@/lib/reimbursements.server");
      if (outcome === "first_approved")
        await notifyClaimFirstApproved(db, claim, context.userId);
      else await notifyClaimDecided(db, claim, outcome, data.comment);
    } catch (e) {
      console.error("Could not notify about a claim decision:", e);
    }
    return { ok: true as const, status: outcome };
  });

export const withdrawClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { claimId: string }) => ({
    claimId: text(input?.claimId, "Claim", 60),
  }))
  .handler(async ({ data, context }) => {
    const { data: result, error } = await (context.supabase as UntypedDb).rpc(
      "transition_reimbursement",
      { _claim_id: data.claimId, _action: "withdraw", _comment: null },
    );
    if (error) throw dbError(error, "Could not withdraw the claim.");
    const outcome = result as { employee_id: string; amount: number | string };
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(await admin(), {
      actorUserId: context.userId,
      action: "reimbursement_withdrawn",
      entityType: "reimbursement_claims",
      entityId: data.claimId,
      metadata: {
        employeeId: outcome.employee_id,
        amount: Number(outcome.amount),
      },
    });
    return { ok: true as const };
  });

// ------------------------------------------------------------------ claim rules (HR)
type ClaimRulesCategory = {
  id: string;
  label: string;
  active: boolean;
  cap_amount: number | null;
  taxable: boolean;
};

export type ClaimRules = {
  /** False until migration 0136 is applied; the rules can't be saved before then. */
  ready: boolean;
  secondApprovalAbove: number | null;
  categories: ClaimRulesCategory[];
};

/** A money setting: empty means off; otherwise above zero, at most two decimals. */
function optionalAmount(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0)
    throw new Error(`${label} must be above zero, or left empty.`);
  if (n > MAX_CLAIM_AMOUNT) throw new Error(`${label} is too large.`);
  if (round2(n) !== n)
    throw new Error(`${label} can have at most two decimal places.`);
  return n;
}

export const getClaimRules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimRules> => {
    await requireOrgPermission(context.supabase, "payroll.run", RULES_DENIED);
    const db = (await admin()) as UntypedDb;
    const ready = await claimRulesReady(db);
    const { data, error } = await db
      .from("reimbursement_categories")
      .select(
        ready
          ? "id, label, active, sort_order, cap_amount, taxable"
          : "id, label, active, sort_order",
      )
      .order("sort_order");
    if (error) throw dbError(error, "Could not load the claim rules.");
    return {
      ready,
      secondApprovalAbove: ready ? await secondApprovalThreshold(db) : null,
      categories: rowsAs<CategoryDbRow>(data).map((c) => ({
        id: c.id,
        label: c.label,
        active: c.active !== false,
        cap_amount: c.cap_amount == null ? null : Number(c.cap_amount),
        taxable: c.taxable === true,
      })),
    };
  });

type SaveRulesInput = {
  secondApprovalAbove: number | string | null;
  categories: {
    id: string;
    capAmount: number | string | null;
    taxable: boolean;
  }[];
};

export const saveClaimRules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SaveRulesInput) => {
    const categories = Array.isArray(input?.categories) ? input.categories : [];
    if (categories.length > 200) throw new Error("Too many categories.");
    return {
      secondApprovalAbove: optionalAmount(
        input?.secondApprovalAbove,
        "The extra-approval amount",
      ),
      categories: categories.map((c) => ({
        id: text(c?.id, "Category", 60),
        capAmount: optionalAmount(c?.capAmount, "A per-claim cap"),
        taxable: c?.taxable === true,
      })),
    };
  })
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "payroll.run", RULES_DENIED);
    const db = (await admin()) as UntypedDb;
    if (!(await claimRulesReady(db))) throw new Error(CLAIM_RULES_NOT_READY);

    const { data: before, error: beforeErr } = await db
      .from("reimbursement_categories")
      .select("id, label, cap_amount, taxable");
    if (beforeErr) throw dbError(beforeErr, "Could not load the claim rules.");
    const previous = new Map<string, CategoryDbRow>(
      rowsAs<CategoryDbRow>(before).map((c): [string, CategoryDbRow] => [
        c.id,
        c,
      ]),
    );
    const changes: Record<string, unknown>[] = [];
    for (const c of data.categories) {
      const old = previous.get(c.id);
      if (!old)
        throw new Error("A category no longer exists. Reload the page.");
      const oldCap = old.cap_amount == null ? null : Number(old.cap_amount);
      if (oldCap === c.capAmount && (old.taxable === true) === c.taxable)
        continue;
      const { error } = await db
        .from("reimbursement_categories")
        .update({ cap_amount: c.capAmount, taxable: c.taxable })
        .eq("id", c.id);
      if (error) throw dbError(error, "Could not save the claim rules.");
      changes.push({
        category: old.label,
        capFrom: oldCap,
        capTo: c.capAmount,
        taxableFrom: old.taxable === true,
        taxableTo: c.taxable,
      });
    }

    const previousThreshold = await secondApprovalThreshold(db);
    const { error } = await db.from("reimbursement_settings").upsert({
      id: true,
      second_approval_above: data.secondApprovalAbove,
      updated_by: context.userId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw dbError(error, "Could not save the claim rules.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "reimbursement_rules_changed",
        entityType: "reimbursement_settings",
        entityId: "claim_rules",
        metadata: {
          secondApprovalFrom: previousThreshold,
          secondApprovalTo: data.secondApprovalAbove,
          categories: changes,
        },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

/**
 * A 60-second signed link to a claim's receipt. The claim is read with the caller's own client, so
 * row-level security decides who may see it; the receipt is then opened only for the claimant, an
 * approver of the claimant, or HR with payroll or HR-report access. Document row-level security is
 * not widened for this.
 */
export const claimReceiptUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { claimId: string }) => ({
    claimId: text(input?.claimId, "Claim", 60),
  }))
  .handler(async ({ data, context }) => {
    const { data: claim, error: claimErr } = await (
      context.supabase as UntypedDb
    )
      .from("reimbursement_claims")
      .select("id, employee_id, receipt_document_id")
      .eq("id", data.claimId)
      .maybeSingle();
    if (claimErr) throw dbError(claimErr, "Could not open the receipt.");
    if (!claim) throw new Error("You can't open this receipt.");

    const { data: me, error: meErr } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not open the receipt.");
    const isOwner = me?.id === claim.employee_id;
    if (!isOwner) {
      const allowed =
        (await hasPermission(
          context.supabase,
          "request.approve",
          claim.employee_id,
        )) ||
        (await hasOrgPermission(context.supabase, "payroll.run")) ||
        (await hasOrgPermission(context.supabase, "reports.hr"));
      if (!allowed) throw new Error("You can't open this receipt.");
    }

    const db = await admin();
    const { data: doc, error: docErr } = await db
      .from("employee_documents")
      .select("id, storage_path, file_name")
      .eq("id", claim.receipt_document_id)
      .maybeSingle();
    if (docErr) throw dbError(docErr, "Could not open the receipt.");
    if (!doc) throw new Error("The receipt could not be found.");

    if (!isOwner) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(
        db,
        {
          actorUserId: context.userId,
          action: "reimbursement_receipt_opened",
          entityType: "reimbursement_claims",
          entityId: claim.id,
          metadata: {
            employeeId: claim.employee_id,
            documentId: doc.id,
          },
        },
        { critical: true },
      );
    }

    const { data: signed, error } = await db.storage
      .from("employee-documents")
      .createSignedUrl(doc.storage_path, 60, { download: doc.file_name });
    if (error || !signed) throw new Error("Could not open the receipt.");
    return { url: signed.signedUrl };
  });
