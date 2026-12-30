/**
 * Privacy and retention for HR (migration 0137): the Data Request log, the retention_years setting,
 * and anonymising former employees whose Statutory Retention Period has ended.
 *
 * HR only: every function needs people.edit at company scope, which only the HR role holds.
 * Every change writes an audit row. Before 0137 is applied, reads say the feature is not switched
 * on yet and writes refuse with a plain message.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";
import {
  ANONYMISE_CONFIRMATION_WORD,
  DATA_REQUEST_STATUSES,
  DEFAULT_RETENTION_YEARS,
  isNotSwitchedOnError,
  parseNewDataRequest,
  validateRetentionYears,
  type AnonymisationCandidate,
  type DataRequest,
  type DataRequestStatus,
  type KeptProofCandidate,
} from "@/features/retention/pii-retention";

const DENIED = "Only HR can manage data requests and personal-data retention.";
const NOT_SWITCHED_ON =
  "Data requests and retention aren't switched on yet. Ask the admin to apply the database update (0137).";
const DOCUMENTS_BUCKET = "employee-documents";
const PAYSLIPS_BUCKET = "payslips";
const PAYSLIP_UPDATE_NEEDED =
  "Their stored payslips can't be removed until the admin applies the database update (0142). Nothing was changed.";

const PROOF_UPDATE_NEEDED =
  "Their tax proofs and audit details can't be cleared until the admin applies the database update (0165). Nothing was changed.";

function isMissingProofFilesFunction(error: unknown): boolean {
  const e = error as { code?: unknown } | null;
  return e?.code === "PGRST202" || e?.code === "42883";
}

/** True when an error says pii_payslip_files_to_remove (migration 0142) does not exist yet. */
function isMissingPayslipFilesFunction(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "PGRST202" || e.code === "42883") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes("pii_payslip_files_to_remove") &&
    /does not exist|could not find/i.test(message)
  );
}

type AdminClient = SupabaseClient;

/** How many stored payslip PDFs each listed person has (shown before HR confirms). */
async function countPayslipPdfs(
  db: AdminClient,
  employeeIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  await Promise.all(
    employeeIds.map(async (id) => {
      const { count, error } = await db
        .from("payslips")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", id)
        .not("pdf_url", "is", null)
        .neq("pdf_url", "");
      if (error) throw dbError(error, "Could not count stored payslips.");
      counts.set(id, count ?? 0);
    }),
  );
  return counts;
}

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function audit(
  db: AdminClient,
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    { actorUserId, action, entityType, entityId, metadata },
    { critical: true },
  );
}

export type DataRequestsOverview =
  | { available: false }
  | {
      available: true;
      retentionYears: number;
      requests: DataRequest[];
      candidates: AnonymisationCandidate[];
      keptProofs: KeptProofCandidate[];
      employees: { id: string; name: string; employee_code: string | null }[];
    };

export const getDataRequestsOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DataRequestsOverview> => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const [settings, requests, candidates, employees] = await Promise.all([
      db.from("pii_retention_settings").select("retention_years").maybeSingle(),
      db
        .from("data_requests")
        .select("*")
        .order("received_on", { ascending: false })
        .limit(500),
      db.rpc("pii_retention_candidates"),
      db
        .from("employees")
        .select("id, name, employee_code")
        .order("name")
        .limit(2000),
    ]);
    for (const r of [settings, requests, candidates]) {
      if (r.error && isNotSwitchedOnError(r.error)) return { available: false };
    }
    if (settings.error)
      throw dbError(settings.error, "Could not load the retention setting.");
    if (requests.error)
      throw dbError(requests.error, "Could not load data requests.");
    if (candidates.error)
      throw dbError(
        candidates.error,
        "Could not load who is due for anonymisation.",
      );
    if (employees.error)
      throw dbError(employees.error, "Could not load employees.");
    // Before 0165 nothing has been kept back, so there is nothing to list.
    const past = await db.rpc("pii_kept_proof_candidates");
    if (past.error && !isMissingProofFilesFunction(past.error))
      throw dbError(past.error, "Could not load the kept tax proofs.");
    const listed = (candidates.data ?? []) as AnonymisationCandidate[];
    const pdfCounts = await countPayslipPdfs(
      db,
      listed.map((c) => c.employee_id),
    );
    return {
      available: true,
      retentionYears:
        (settings.data?.retention_years as number | undefined) ??
        DEFAULT_RETENTION_YEARS,
      requests: (requests.data ?? []) as DataRequest[],
      candidates: listed.map((c) => ({
        ...c,
        payslip_pdfs: pdfCounts.get(c.employee_id) ?? 0,
      })),
      keptProofs: (past.data ?? []) as KeptProofCandidate[],
      employees: (employees.data ?? []) as {
        id: string;
        name: string;
        employee_code: string | null;
      }[],
    };
  });

export const createDataRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => parseNewDataRequest(input))
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const { data: row, error } = await db
      .from("data_requests")
      .insert({
        employee_id: data.employeeId,
        requester_name: data.requesterName,
        requester_contact: data.requesterContact,
        request_type: data.requestType,
        details: data.details,
        received_on: data.receivedOn,
        due_on: data.dueOn,
        created_by: context.userId,
        updated_by: context.userId,
      })
      .select("id")
      .single();
    if (error) {
      if (isNotSwitchedOnError(error)) throw new Error(NOT_SWITCHED_ON);
      throw dbError(error, "Could not log the data request.");
    }
    // Ids, type and dates only: the request text itself stays in its own row.
    await audit(
      db,
      context.userId,
      "data_request_logged",
      "data_requests",
      row.id,
      {
        requestType: data.requestType,
        employeeId: data.employeeId,
        receivedOn: data.receivedOn,
        dueOn: data.dueOn,
      },
    );
    return { id: row.id as string };
  });

export const updateDataRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id: string;
      status: DataRequestStatus;
      dueOn: string;
      outcome?: string | null;
    }) => {
      if (!input?.id) throw new Error("Missing data request.");
      if (!DATA_REQUEST_STATUSES.includes(input.status)) {
        throw new Error("Unknown status.");
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.dueOn ?? ""))) {
        throw new Error("Enter a due date.");
      }
      const outcome = String(input.outcome ?? "").trim() || null;
      if (
        (input.status === "completed" || input.status === "refused") &&
        !outcome
      ) {
        throw new Error(
          "Say what was done (or why it was refused) before closing.",
        );
      }
      if (outcome && outcome.length > 4000) {
        throw new Error("The outcome is too long.");
      }
      return {
        id: String(input.id),
        status: input.status,
        dueOn: String(input.dueOn),
        outcome,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const { data: before, error: readError } = await db
      .from("data_requests")
      .select("status, due_on")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) {
      if (isNotSwitchedOnError(readError)) throw new Error(NOT_SWITCHED_ON);
      throw dbError(readError, "Could not load the data request.");
    }
    if (!before) throw new Error("Data request not found.");
    if (before.status === "completed" || before.status === "refused") {
      throw new Error(
        "This request is already closed. Log a new request instead.",
      );
    }
    const closing = data.status === "completed" || data.status === "refused";
    const { error } = await db
      .from("data_requests")
      .update({
        status: data.status,
        due_on: data.dueOn,
        outcome: data.outcome,
        closed_at: closing ? new Date().toISOString() : null,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id);
    if (error) {
      if (error.message?.includes("data_requests_due_after_received")) {
        throw new Error(
          "The due date can't be before the date it was received.",
        );
      }
      throw dbError(error, "Could not update the data request.");
    }
    await audit(
      db,
      context.userId,
      "data_request_updated",
      "data_requests",
      data.id,
      {
        before,
        after: { status: data.status, due_on: data.dueOn },
      },
    );
    return { ok: true as const };
  });

export const updateRetentionYears = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { years: number }) => {
    const years = Number(input?.years);
    const problem = validateRetentionYears(years);
    if (problem) throw new Error(problem);
    return { years };
  })
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const { data: before, error: readError } = await db
      .from("pii_retention_settings")
      .select("retention_years")
      .maybeSingle();
    if (readError) {
      if (isNotSwitchedOnError(readError)) throw new Error(NOT_SWITCHED_ON);
      throw dbError(readError, "Could not load the retention setting.");
    }
    const { error } = await db
      .from("pii_retention_settings")
      .update({
        retention_years: data.years,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", true);
    if (error) throw dbError(error, "Could not save the retention period.");
    await audit(
      db,
      context.userId,
      "update_pii_retention_years",
      "pii_retention_settings",
      "retention_years",
      { before: before?.retention_years ?? null, after: data.years },
    );
    return { ok: true as const };
  });

type AnonymiseResult = {
  done: string[];
  failed: { employeeId: string; reason: string }[];
};

/** The people HR ticked, once HR has typed the confirmation word. */
function confirmedPeople(input: {
  employeeIds: string[];
  confirmation: string;
}) {
  const ids = Array.isArray(input?.employeeIds)
    ? [...new Set(input.employeeIds.map(String).filter(Boolean))]
    : [];
  if (ids.length === 0) throw new Error("Choose at least one person.");
  if (ids.length > 200)
    throw new Error("Anonymise at most 200 people at a time.");
  if (String(input?.confirmation ?? "") !== ANONYMISE_CONFIRMATION_WORD) {
    throw new Error(`Type ${ANONYMISE_CONFIRMATION_WORD} to confirm.`);
  }
  return { employeeIds: ids };
}

/**
 * Anonymises the former employees HR saw on the list and ticked. Each person is re-checked by the
 * database. Their stored files are removed first; if that fails, their database record is left
 * untouched so the run can simply be repeated.
 */
export const anonymiseFormerEmployees = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(confirmedPeople)
  .handler(async ({ data, context }): Promise<AnonymiseResult> => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const { data: candidates, error } = await db.rpc(
      "pii_retention_candidates",
    );
    if (error) {
      if (isNotSwitchedOnError(error)) throw new Error(NOT_SWITCHED_ON);
      throw dbError(error, "Could not load who is due for anonymisation.");
    }
    const due = new Set(
      ((candidates ?? []) as AnonymisationCandidate[]).map(
        (c) => c.employee_id,
      ),
    );
    const result: AnonymiseResult = { done: [], failed: [] };
    for (const employeeId of data.employeeIds) {
      if (!due.has(employeeId)) {
        result.failed.push({
          employeeId,
          reason: "Not due for anonymisation any more. Refresh the list.",
        });
        continue;
      }
      const { data: files, error: filesError } = await db.rpc(
        "pii_documents_to_remove",
        { _employee_id: employeeId },
      );
      if (filesError) {
        console.error(
          "[pii-retention] list files failed",
          employeeId,
          filesError.message,
        );
        result.failed.push({
          employeeId,
          reason: "Could not list their stored files.",
        });
        continue;
      }
      const paths = ((files ?? []) as { storage_path: string }[])
        .map((f) => f.storage_path)
        .filter(Boolean);
      // Stored payslip PDFs (0142). Listed before anything is deleted, so a missing database
      // update stops this person with nothing changed.
      const { data: slipFiles, error: slipFilesError } = await db.rpc(
        "pii_payslip_files_to_remove",
        { _employee_id: employeeId },
      );
      if (slipFilesError) {
        if (isMissingPayslipFilesFunction(slipFilesError)) {
          result.failed.push({ employeeId, reason: PAYSLIP_UPDATE_NEEDED });
          continue;
        }
        console.error(
          "[pii-retention] list payslip files failed",
          employeeId,
          slipFilesError.message,
        );
        result.failed.push({
          employeeId,
          reason: "Could not list their stored payslips.",
        });
        continue;
      }
      const { data: proofFiles, error: proofFilesError } = await db.rpc(
        "pii_proof_files_to_remove",
        { _employee_id: employeeId },
      );
      if (proofFilesError) {
        if (isMissingProofFilesFunction(proofFilesError)) {
          result.failed.push({ employeeId, reason: PROOF_UPDATE_NEEDED });
          continue;
        }
        console.error(
          "[pii-retention] list proof files failed",
          employeeId,
          proofFilesError.message,
        );
        result.failed.push({
          employeeId,
          reason: "Could not list their stored tax proofs.",
        });
        continue;
      }
      paths.push(
        ...((proofFiles ?? []) as { storage_path: string }[]).map(
          (f) => f.storage_path,
        ),
      );
      const slipPaths = [
        ...new Set(
          ((slipFiles ?? []) as { storage_path: string | null }[])
            .map((f) => f.storage_path ?? "")
            .filter(Boolean),
        ),
      ];
      if (paths.length > 0) {
        const { error: removeError } = await db.storage
          .from(DOCUMENTS_BUCKET)
          .remove(paths);
        if (removeError) {
          console.error(
            "[pii-retention] remove files failed",
            employeeId,
            removeError.message,
          );
          result.failed.push({
            employeeId,
            reason:
              "Could not remove their stored files. Nothing was changed; try again.",
          });
          continue;
        }
      }
      if (slipPaths.length > 0) {
        const { error: removeSlipsError } = await db.storage
          .from(PAYSLIPS_BUCKET)
          .remove(slipPaths);
        if (removeSlipsError) {
          console.error(
            "[pii-retention] remove payslip files failed",
            employeeId,
            removeSlipsError.message,
          );
          result.failed.push({
            employeeId,
            reason:
              "Could not remove their stored payslips. Their record was not changed; try again.",
          });
          continue;
        }
      }
      try {
        const { closeSignIn } = await import("@/lib/pii-identity.server");
        await closeSignIn(db, employeeId);
      } catch (signInError) {
        console.error(
          "[pii-retention] close sign-in failed",
          employeeId,
          signInError instanceof Error ? signInError.message : signInError,
        );
        result.failed.push({
          employeeId,
          reason:
            "Their files were removed but the sign-in email could not be. Try again.",
        });
        continue;
      }
      const { error: anonError } = await db.rpc("pii_anonymise_employee", {
        _employee_id: employeeId,
        _actor: context.userId,
      });
      if (anonError) {
        console.error(
          "[pii-retention] anonymise failed",
          employeeId,
          anonError.message,
        );
        result.failed.push({
          employeeId,
          reason:
            "Their files were removed but the record could not be anonymised. Try again.",
        });
        continue;
      }
      // pii_anonymise_employee writes the critical audit row in the same transaction.
      result.done.push(employeeId);
    }
    return result;
  });

/** Removes the kept tax proofs HR ticked. The database re-checks each person's period has ended. */
export const removeKeptTaxProofs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(confirmedPeople)
  .handler(async ({ data, context }): Promise<AnonymiseResult> => {
    await requireOrgPermission(context.supabase, "people.edit", DENIED);
    const db = await admin();
    const { removeKeptProofs } = await import("@/lib/tax-proof-removal.server");
    const result: AnonymiseResult = { done: [], failed: [] };
    for (const employeeId of data.employeeIds) {
      const reason = await removeKeptProofs(db, employeeId, context.userId);
      if (reason) result.failed.push({ employeeId, reason });
      else result.done.push(employeeId);
    }
    return result;
  });
