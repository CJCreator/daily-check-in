import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  hasOrgPermission,
  hasPermission,
  requirePermission,
} from "@/lib/authz.server";
import { MAX_DOCUMENT_BYTES } from "@/lib/documents";
import { validateFileMagicBytes } from "@/lib/documents.functions";
import { claimInputError } from "@/lib/reimbursements";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type ReimbursementCategoryRow = {
  id: string;
  key: string;
  label: string;
};

export type ClaimRow = {
  id: string;
  employee_id: string;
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
};

const CLAIM_COLUMNS =
  "id, employee_id, amount, expense_date, description, status, decided_at, decision_comment, forced, payroll_run_id, paid_on, created_at, category:reimbursement_categories(key, label)";
const CLAIM_COLUMNS_WITH_EMPLOYEE = `${CLAIM_COLUMNS}, employee:employees!reimbursement_claims_employee_id_fkey(id, name, employee_code)`;

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function mapClaims(rows: unknown): ClaimRow[] {
  return ((rows ?? []) as any[]).map((r) => ({
    ...r,
    amount: Number(r.amount),
  })) as ClaimRow[];
}

async function myEmployeeId(
  supabase: { from: (t: "employees") => any },
  userId: string,
): Promise<string> {
  const { data } = await supabase
    .from("employees")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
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

export const listReimbursementCategories = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReimbursementCategoryRow[]> => {
    const { data, error } = await (context.supabase as any)
      .from("reimbursement_categories")
      .select("id, key, label")
      .eq("active", true)
      .order("sort_order");
    if (error) throw dbError(error, "Could not load reimbursement categories.");
    return (data ?? []) as ReimbursementCategoryRow[];
  });

/** The signed-in employee's own claims, newest first. */
export const listMyClaims = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimRow[]> => {
    const me = await myEmployeeId(context.supabase as any, context.userId);
    const { data, error } = await (context.supabase as any)
      .from("reimbursement_claims")
      .select(CLAIM_COLUMNS)
      .eq("employee_id", me)
      .order("created_at", { ascending: false });
    if (error) throw dbError(error, "Could not load reimbursement claims.");
    return mapClaims(data);
  });

/** Pending claims the caller may decide (request.approve over the claimant), never their own. */
export const listClaimsToApprove = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimRow[]> => {
    const { data: me } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    const { data, error } = await (context.supabase as any)
      .from("reimbursement_claims")
      .select(CLAIM_COLUMNS_WITH_EMPLOYEE)
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (error) throw dbError(error, "Could not load reimbursement claims.");
    const rows = mapClaims(data).filter((r) => r.employee_id !== me?.id);
    // Row-level security also lets payroll and HR-report readers see claims, so confirm the approval right.
    const ids = [...new Set(rows.map((r) => r.employee_id))];
    const allowed = new Set<string>();
    await Promise.all(
      ids.map(async (id) => {
        if (await hasPermission(context.supabase, "request.approve", id))
          allowed.add(id);
      }),
    );
    return rows.filter((r) => allowed.has(r.employee_id));
  });

/** HR view: every claim, optionally by status and employee. */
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
    let query = (context.supabase as any)
      .from("reimbursement_claims")
      .select(CLAIM_COLUMNS_WITH_EMPLOYEE)
      .order("created_at", { ascending: false })
      .limit(500);
    if (data.status) query = query.eq("status", data.status);
    if (data.employeeId) query = query.eq("employee_id", data.employeeId);
    const { data: rows, error } = await query;
    if (error) throw dbError(error, "Could not load reimbursement claims.");
    return mapClaims(rows);
  });

type SubmitInput = {
  categoryId: string;
  amount: number;
  expenseDate: string;
  description: string;
  fileName: string;
  contentType: string;
  base64: string;
};

export const submitClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SubmitInput) => {
    const base64 = String(input?.base64 ?? "");
    if (!base64) throw new Error("Attach the receipt.");
    if (base64.length > Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 8)
      throw new Error("The file is larger than 10 MB.");
    return {
      categoryId: text(input?.categoryId, "Category", 60),
      amount: Number(input?.amount),
      expenseDate: text(input?.expenseDate, "Expense date", 10),
      description: text(input?.description, "Description"),
      fileName: text(input?.fileName, "File name", 255),
      contentType: String(input?.contentType ?? ""),
      base64,
    };
  })
  .handler(async ({ data, context }) => {
    const employeeId = await myEmployeeId(
      context.supabase as any,
      context.userId,
    );
    await requirePermission(
      context.supabase,
      "reimbursement.claim",
      "You can't file reimbursement claims.",
      employeeId,
    );
    const problem = claimInputError(
      {
        categoryId: data.categoryId,
        amount: data.amount,
        expenseDate: data.expenseDate,
        description: data.description,
      },
      getTodayInIst(),
    );
    if (problem) throw new Error(problem);

    const db = await admin();
    const { data: category } = await (db as any)
      .from("reimbursement_categories")
      .select("id, label, active")
      .eq("id", data.categoryId)
      .maybeSingle();
    if (!category || !category.active) throw new Error("Pick a category.");

    const bytes = Uint8Array.from(Buffer.from(data.base64, "base64"));
    validateFileMagicBytes(bytes);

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

    const { data: claim, error } = await (db as any)
      .from("reimbursement_claims")
      .insert({
        employee_id: employeeId,
        category_id: category.id,
        amount: data.amount,
        expense_date: data.expenseDate,
        description: data.description,
        receipt_document_id: receipt.id,
      })
      .select("id")
      .single();
    if (error || !claim) {
      // The claim was not filed, so the receipt must not stay behind as an orphan document.
      const { archiveEmployeeDocument } =
        await import("@/lib/documents.server");
      await archiveEmployeeDocument(db, {
        documentId: receipt.id,
        archivedBy: context.userId,
        reason: "Claim could not be filed",
      }).catch(() => undefined);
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
      },
    });

    try {
      const { data: me } = await db
        .from("employees")
        .select("name")
        .eq("id", employeeId)
        .maybeSingle();
      const { notifyClaimSubmitted } =
        await import("@/lib/reimbursements.server");
      await notifyClaimSubmitted(
        db,
        { id: claim.id, employee_id: employeeId, amount: data.amount },
        me?.name ?? "An employee",
      );
    } catch (e) {
      console.error("Could not notify approvers of a claim:", e);
    }
    return { ok: true as const, claimId: claim.id as string };
  });

const DECISIONS = ["approve", "reject", "force_approve", "force_reject"];

/**
 * Approve or reject a pending claim. The database function checks who may act, locks the row and
 * records the history; it runs as the signed-in user so it reads their identity from the session.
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
    const { data: result, error } = await (context.supabase as any).rpc(
      "transition_reimbursement",
      {
        _claim_id: data.claimId,
        _action: data.action,
        _comment: data.comment,
      },
    );
    if (error) throw dbError(error, "Could not checks.");
    const outcome = result as {
      status: "approved" | "rejected";
      employee_id: string;
      amount: number | string;
      forced: boolean;
    };

    const db = await admin();
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action:
          outcome.status === "approved"
            ? "reimbursement_approved"
            : "reimbursement_rejected",
        entityType: "reimbursement_claims",
        entityId: data.claimId,
        metadata: {
          employeeId: outcome.employee_id,
          amount: Number(outcome.amount),
          forced: outcome.forced,
          comment: data.comment,
        },
      },
      { critical: true },
    );
    try {
      const { notifyClaimDecided } =
        await import("@/lib/reimbursements.server");
      await notifyClaimDecided(
        db,
        {
          id: data.claimId,
          employee_id: outcome.employee_id,
          amount: Number(outcome.amount),
        },
        outcome.status,
        data.comment,
      );
    } catch (e) {
      console.error("Could not notify the claimant:", e);
    }
    return { ok: true as const, status: outcome.status };
  });

export const withdrawClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { claimId: string }) => ({
    claimId: text(input?.claimId, "Claim", 60),
  }))
  .handler(async ({ data, context }) => {
    const { data: result, error } = await (context.supabase as any).rpc(
      "transition_reimbursement",
      { _claim_id: data.claimId, _action: "withdraw", _comment: null },
    );
    if (error) throw dbError(error, "Could not process data.");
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
    const { data: claim } = await (context.supabase as any)
      .from("reimbursement_claims")
      .select("id, employee_id, receipt_document_id")
      .eq("id", data.claimId)
      .maybeSingle();
    if (!claim) throw new Error("You can't open this receipt.");

    const { data: me } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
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
    const { data: doc } = await db
      .from("employee_documents")
      .select("id, storage_path, file_name")
      .eq("id", claim.receipt_document_id)
      .maybeSingle();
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
