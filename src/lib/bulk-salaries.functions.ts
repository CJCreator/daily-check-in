/**
 * Bulk base-salary updates. Same parse / validate / review / commit pattern as
 * bulk onboarding, and the same single write path as the Employees screen:
 * base salary is HR / Admin only, enforced here and at the database.
 */

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SALARY_BULK_SPEC } from "@/lib/bulk-salaries";
import type { BulkRowResult } from "@/lib/bulk-upload";

type ValidateInput = {
  filename: string;
  batchId: string | null;
  rows: Record<string, string>[];
};

function cleanRows(input: ValidateInput): ValidateInput {
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  if (!rows.length) throw new Error("There are no rows to check.");
  if (rows.length > 500) throw new Error("Please upload at most 500 rows at a time.");
  const clean = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const column of SALARY_BULK_SPEC.columns) {
      out[column.key] = String(row?.[column.key] ?? "").trim().slice(0, 255);
    }
    return out;
  });
  return {
    filename: String(input?.filename ?? "upload.xlsx").slice(0, 200),
    batchId: input?.batchId ? String(input.batchId) : null,
    rows: clean,
  };
}

type Person = { id: string; name: string; code: string | null; active: boolean };

async function loadPeople(admin: any): Promise<Map<string, Person>> {
  const { data } = await admin.from("employees").select("id, name, email, employee_code, active");
  const byEmail = new Map<string, Person>();
  for (const e of (data ?? []) as any[]) {
    byEmail.set(String(e.email).toLowerCase(), {
      id: e.id,
      name: e.name,
      code: e.employee_code ? String(e.employee_code).toLowerCase() : null,
      active: !!e.active,
    });
  }
  return byEmail;
}

type Resolved = { employeeId: string; name: string; baseSalary: number };

function checkRow(
  row: Record<string, string>,
  people: Map<string, Person>,
  seen: Set<string>,
): { errors: Record<string, string>; resolved: Resolved | null } {
  const errors: Record<string, string> = {};

  const email = (row['email'] ?? "").toLowerCase();
  let person: Person | undefined;
  if (!email) errors['email'] = "Email is required";
  else if (seen.has(email)) errors['email'] = "Duplicated in this file";
  else {
    person = people.get(email);
    if (!person) errors['email'] = "Nobody here has this email";
    else if (!person.active) errors['email'] = "This person is no longer active";
  }
  if (email) seen.add(email);

  const code = (row['employee_code'] ?? "").toLowerCase();
  if (code && person && person.code && code !== person.code) {
    errors['employee_code'] = "Employee ID doesn't match this email";
  }

  let baseSalary = 0;
  const raw = (row['base_salary'] ?? "").replace(/[, ]/g, "");
  if (!raw) errors['base_salary'] = "Base salary is required";
  else if (!/^\d+(\.\d{1,2})?$/.test(raw)) errors['base_salary'] = "Use a number like 60000";
  else if (Number(raw) <= 0) errors['base_salary'] = "Must be more than zero";
  else baseSalary = Number(raw);

  if (Object.keys(errors).length || !person) return { errors, resolved: null };
  return { errors, resolved: { employeeId: person.id, name: person.name, baseSalary } };
}

async function assertHr(supabase: any, userId: string) {
  const { data: isHr } = await supabase.rpc("has_role", { _user_id: userId, _role: "hr_admin" });
  if (!isHr) throw new Error("Only HR / Admin can change base salary.");
}

export const validateSalaryBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(cleanRows)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHr(supabase, userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const people = await loadPeople(supabaseAdmin);
    const seen = new Set<string>();
    const results: BulkRowResult[] = data.rows.map((row, index) => {
      const { errors } = checkRow(row, people, seen);
      return {
        row_number: index + 1,
        data: row,
        status: Object.keys(errors).length ? "invalid" : "valid",
        errors,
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
        .insert({ uploaded_by: userId, filename: data.filename, kind: "salaries", status: "validated" })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      batchId = created.id as string;
    }

    const { error: rowError } = await supabaseAdmin.from("bulk_upload_rows").insert(
      results.map((r) => ({
        batch_id: batchId,
        row_number: r.row_number,
        raw_data: r.data,
        validation_status: r.status,
        validation_errors: Object.keys(r.errors).length
          ? Object.entries(r.errors).map(([field, message]) => `${field}: ${message}`).join("; ")
          : null,
      })),
    );
    if (rowError) throw new Error(rowError.message);

    return { batchId: batchId!, rows: results };
  });

type CommitInput = { batchId: string; rowNumbers: number[] };

export const commitSalaryBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: CommitInput): CommitInput => {
    if (!input?.batchId) throw new Error("Upload a file first.");
    return {
      batchId: String(input.batchId),
      rowNumbers: Array.isArray(input.rowNumbers) ? input.rowNumbers.map(Number) : [],
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertHr(supabase, userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: batch } = await supabaseAdmin
      .from("bulk_upload_batches")
      .select("id, uploaded_by")
      .eq("id", data.batchId)
      .eq("kind", "salaries")
      .maybeSingle();
    if (!batch) throw new Error("That upload no longer exists.");

    let query = supabaseAdmin
      .from("bulk_upload_rows")
      .select("id, row_number, raw_data")
      .eq("batch_id", data.batchId)
      .eq("validation_status", "valid")
      .is("committed_employee_id", null);
    if (data.rowNumbers.length) query = query.in("row_number", data.rowNumbers);

    const { data: rows, error } = await query.order("row_number");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("There is nothing left to update.");

    // Re-check against the live records right before writing anything.
    const people = await loadPeople(supabaseAdmin);
    const seen = new Set<string>();
    const created: { row_number: number; employeeId: string; name: string }[] = [];
    const failed: { row_number: number; error: string }[] = [];

    for (const row of rows as any[]) {
      const { errors, resolved } = checkRow(row.raw_data as Record<string, string>, people, seen);
      if (!resolved) {
        failed.push({ row_number: row.row_number, error: Object.values(errors).join("; ") });
        continue;
      }
      const { error: updateError } = await supabaseAdmin
        .from("employees")
        .update({ base_salary: resolved.baseSalary })
        .eq("id", resolved.employeeId);
      if (updateError) {
        failed.push({ row_number: row.row_number, error: updateError.message });
        continue;
      }
      await supabaseAdmin
        .from("bulk_upload_rows")
        .update({ committed_employee_id: resolved.employeeId })
        .eq("id", row.id);
      created.push({ row_number: row.row_number, employeeId: resolved.employeeId, name: resolved.name });
    }

    const { count: remaining } = await supabaseAdmin
      .from("bulk_upload_rows")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", data.batchId)
      .is("committed_employee_id", null);

    await supabaseAdmin
      .from("bulk_upload_batches")
      .update({ status: remaining && remaining > 0 ? "partially_committed" : "committed" })
      .eq("id", data.batchId);

    return { created, failed };
  });
