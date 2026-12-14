/**
 * Bulk base-salary updates. Same parse / validate / review / commit pattern as
 * bulk onboarding, and the same single write path as the Employees screen:
 * base salary is HR / Admin only, enforced here and at the database.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SALARY_BULK_SPEC } from "@/lib/bulk-salaries";
import type { BulkRowResult } from "@/lib/bulk-upload";
import { dbError, toUserMessage } from "@/lib/user-message";
import type { Database, Tables } from "@/integrations/supabase/types";

type ValidateInput = {
  filename: string;
  batchId: string | null;
  rows: Record<string, string>[];
};

function cleanRows(input: ValidateInput): ValidateInput {
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  if (!rows.length) throw new Error("There are no rows to check.");
  if (rows.length > 500)
    throw new Error("Please upload at most 500 rows at a time.");
  const clean = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const column of SALARY_BULK_SPEC.columns) {
      out[column.key] = String(row?.[column.key] ?? "")
        .trim()
        .slice(0, 255);
    }
    return out;
  });
  return {
    filename: String(input?.filename ?? "upload.xlsx").slice(0, 200),
    batchId: input?.batchId ? String(input.batchId) : null,
    rows: clean,
  };
}

type Person = {
  id: string;
  name: string;
  email: string;
  code: string | null;
  active: boolean;
  teamId: string | null;
  baseSalary: number | null;
};
type People = { byEmail: Map<string, Person>; byCode: Map<string, Person> };

async function loadPeople(admin: SupabaseClient<Database>): Promise<People> {
  const { data } = await admin
    .from("employees")
    .select("id, name, email, employee_code, active, team_id, base_salary");
  const byEmail = new Map<string, Person>();
  const byCode = new Map<string, Person>();
  for (const e of (data ?? []) as Tables<"employees">[]) {
    const person: Person = {
      id: e.id,
      name: e.name,
      email: String(e.email).toLowerCase(),
      code: e.employee_code ? String(e.employee_code).toLowerCase() : null,
      active: !!e.active,
      teamId: e.team_id ?? null,
      baseSalary: e.base_salary == null ? null : Number(e.base_salary),
    };
    byEmail.set(person.email, person);
    if (person.code) byCode.set(person.code, person);
  }
  return { byEmail, byCode };
}

/**
 * Who this person may change base salary for: restricted strictly to HR / Admin.
 */
type Scope = { all: boolean; teamIds: string[] };

async function salaryScope(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Scope> {
  const { data: isHr } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "hr_admin",
  });
  if (isHr) return { all: true, teamIds: [] };
  throw new Error("Only HR / Admin can upload or adjust base salaries.");
}

type Resolved = {
  employeeId: string;
  name: string;
  baseSalary: number;
  /** Salary on file when the row was checked (null if none was set). */
  currentSalary: number | null;
};
type BulkRow = Pick<
  Tables<"bulk_upload_rows">,
  "id" | "row_number" | "raw_data"
>;

function checkRow(
  row: Record<string, string>,
  people: People,
  seen: Set<string>,
  scope: Scope,
): {
  errors: Record<string, string>;
  resolved: Resolved | null;
  currentSalary: number | null;
} {
  const errors: Record<string, string> = {};

  const email = (row["email"] ?? "").toLowerCase();
  const code = (row["employee_code"] ?? "").toLowerCase();
  let person: Person | undefined;

  if (!email && !code) {
    errors["employee_code"] = "Give an Employee ID or an email";
  } else {
    if (code) {
      person = people.byCode.get(code);
      if (!person) errors["employee_code"] = "No employee with this ID";
    }
    if (email) {
      const byEmail = people.byEmail.get(email);
      if (!byEmail) errors["email"] = "Nobody here has this email";
      else if (person && byEmail.id !== person.id)
        errors["email"] = "This email belongs to someone else";
      else person = byEmail;
    }
    if (person && !person.active)
      errors["employee_code"] = "This person is no longer active";
    if (
      person &&
      !scope.all &&
      !(person.teamId && scope.teamIds.includes(person.teamId))
    )
      errors["employee_code"] = "This person is not in your team";
    if (person && seen.has(person.id))
      errors["employee_code"] = "This person appears twice in the file";
    if (person) seen.add(person.id);
  }

  let baseSalary = 0;
  const raw = (row["base_salary"] ?? "").replace(/[, ]/g, "");
  if (!raw) errors["base_salary"] = "Base salary is required";
  else if (!/^\d+(\.\d{1,2})?$/.test(raw))
    errors["base_salary"] = "Use a number like 60000";
  else if (Number(raw) <= 0) errors["base_salary"] = "Must be more than zero";
  else baseSalary = Number(raw);

  const currentSalary = person ? person.baseSalary : null;
  if (Object.keys(errors).length || !person)
    return { errors, resolved: null, currentSalary };
  return {
    errors,
    currentSalary,
    resolved: {
      employeeId: person.id,
      name: person.name,
      baseSalary,
      currentSalary,
    },
  };
}

export const validateSalaryBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(cleanRows)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const scope = await salaryScope(supabase, userId);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const people = await loadPeople(supabaseAdmin);
    const seen = new Set<string>();
    const results: (BulkRowResult & { currentSalary: number | null })[] =
      data.rows.map((row, index) => {
        const { errors, currentSalary } = checkRow(row, people, seen, scope);
        return {
          row_number: index + 1,
          data: row,
          status: Object.keys(errors).length ? "invalid" : "valid",
          errors,
          // Only HR / Admin reach this point (salaryScope), so showing the
          // current salary here exposes nothing the Employees screen does not.
          currentSalary,
        };
      });

    let batchId = data.batchId;
    if (batchId) {
      const { data: batch } = await supabaseAdmin
        .from("bulk_upload_batches")
        .select("id")
        .eq("id", batchId)
        .eq("kind", "salaries")
        .maybeSingle();
      if (!batch) batchId = null;
      else
        await supabaseAdmin
          .from("bulk_upload_rows")
          .delete()
          .eq("batch_id", batchId)
          .is("committed_employee_id", null);
    }

    if (!batchId) {
      const { data: created, error } = await supabaseAdmin
        .from("bulk_upload_batches")
        .insert({
          uploaded_by: userId,
          filename: data.filename,
          kind: "salaries",
          status: "validated",
        })
        .select("id")
        .single();
      if (error) throw dbError(error, "Could not load bulk upload batches.");
      batchId = created.id as string;
    }

    const { error: rowError } = await supabaseAdmin
      .from("bulk_upload_rows")
      .insert(
        results.map((r) => ({
          batch_id: batchId,
          row_number: r.row_number,
          raw_data: r.data,
          validation_status: r.status,
          validation_errors: Object.keys(r.errors).length
            ? Object.entries(r.errors)
                .map(([field, message]) => `${field}: ${message}`)
                .join("; ")
            : null,
        })),
      );
    if (rowError) throw dbError(rowError, "Could not save bulk upload rows.");

    return { batchId: batchId!, rows: results };
  });

type CommitInput = { batchId: string; rowNumbers: number[] };

export const commitSalaryBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: CommitInput): CommitInput => {
    if (!input?.batchId) throw new Error("Upload a file first.");
    return {
      batchId: String(input.batchId),
      rowNumbers: Array.isArray(input.rowNumbers)
        ? input.rowNumbers.map(Number)
        : [],
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const scope = await salaryScope(supabase, userId);
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");

    const { data: batch } = await supabaseAdmin
      .from("bulk_upload_batches")
      .select("id, uploaded_by")
      .eq("id", data.batchId)
      .eq("kind", "salaries")
      .maybeSingle();
    if (!batch) throw new Error("That upload no longer exists.");
    if (!scope.all && batch.uploaded_by !== userId)
      throw new Error("That upload belongs to someone else.");

    let query = supabaseAdmin
      .from("bulk_upload_rows")
      .select("id, row_number, raw_data")
      .eq("batch_id", data.batchId)
      .eq("validation_status", "valid")
      .is("committed_employee_id", null);
    if (data.rowNumbers.length) query = query.in("row_number", data.rowNumbers);

    const { data: rows, error } = await query.order("row_number");
    if (error) throw dbError(error, "Could not load bulk upload rows.");
    if (!rows?.length) throw new Error("There is nothing left to update.");

    // Re-check against the live records right before writing anything.
    const people = await loadPeople(supabaseAdmin);
    const seen = new Set<string>();
    const created: {
      row_number: number;
      employeeId: string;
      name: string;
      oldSalary: number | null;
      newSalary: number;
    }[] = [];
    const failed: { row_number: number; error: string }[] = [];

    const validRows: { row: BulkRow; resolved: Resolved }[] = [];
    for (const row of rows) {
      const { errors, resolved } = checkRow(
        row.raw_data as Record<string, string>,
        people,
        seen,
        scope,
      );
      if (!resolved) {
        failed.push({
          row_number: row.row_number,
          error: Object.values(errors).join("; "),
        });
      } else {
        validRows.push({ row, resolved });
      }
    }

    const CHUNK_SIZE = 15;
    for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
      const chunk = validRows.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(async ({ row, resolved }) => {
          try {
            const { error: updateError } = await supabaseAdmin
              .from("employees")
              .update({ base_salary: resolved.baseSalary })
              .eq("id", resolved.employeeId);
            if (updateError) {
              failed.push({
                row_number: row.row_number,
                error: dbError(updateError, "Could not update this salary.")
                  .message,
              });
              return;
            }
            await supabaseAdmin
              .from("bulk_upload_rows")
              .update({ committed_employee_id: resolved.employeeId })
              .eq("id", row.id);
            created.push({
              row_number: row.row_number,
              employeeId: resolved.employeeId,
              name: resolved.name,
              oldSalary: resolved.currentSalary,
              newSalary: resolved.baseSalary,
            });
          } catch (err) {
            failed.push({
              row_number: row.row_number,
              error: toUserMessage(err, "Could not update this salary."),
            });
          }
        }),
      );
    }

    const { count: remaining } = await supabaseAdmin
      .from("bulk_upload_rows")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", data.batchId)
      .is("committed_employee_id", null);

    await supabaseAdmin
      .from("bulk_upload_batches")
      .update({
        status:
          remaining && remaining > 0 ? "partially_committed" : "committed",
      })
      .eq("id", data.batchId);

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(supabaseAdmin, {
      actorUserId: context.userId,
      action: "commit_salary_batch",
      entityType: "bulk_upload_batches",
      entityId: data.batchId,
      metadata: {
        batchId: data.batchId,
        createdCount: created.length,
        failedCount: failed.length,
        employeeIds: created.map((c) => c.employeeId),
        // Old and new monthly base salary (rupees) per person, so the audit
        // trail shows what actually changed.
        changes: created.map((c) => ({
          employeeId: c.employeeId,
          oldSalary: c.oldSalary,
          newSalary: c.newSalary,
        })),
      },
    });

    return { created, failed };
  });
