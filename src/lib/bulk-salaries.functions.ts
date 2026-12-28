/**
 * Bulk base-salary updates. Same parse / validate / review / commit pattern as
 * bulk onboarding. Each changed amount is saved as a dated salary revision through
 * the same path as the Employees screen, so payroll sees it: base salary is HR / Admin
 * only, enforced here and at the database.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SALARY_BULK_SPEC } from "@/lib/bulk-salaries";
import type { BulkRowResult } from "@/lib/bulk-upload";
import { fetchAll } from "@/lib/fetch-all";
import { getTodayInIst } from "@/lib/timezone";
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

/** Reason stored on every revision a bulk upload writes. */
const BULK_REASON = "Bulk salary upload";

export type Person = {
  id: string;
  name: string;
  email: string;
  code: string | null;
  active: boolean;
  teamId: string | null;
  joinDate: string | null;
  /** employees.base_salary. */
  baseSalary: number | null;
  /** The latest dated salary revision, if there is one. */
  latestRevision: { effectiveFrom: string; baseSalary: number } | null;
};
export type People = {
  byEmail: Map<string, Person>;
  byCode: Map<string, Person>;
};

export async function loadPeople(
  admin: SupabaseClient<Database>,
): Promise<People> {
  const employees = await fetchAll((from, to) =>
    admin
      .from("employees")
      .select(
        "id, name, email, employee_code, active, team_id, join_date, base_salary",
      )
      .order("id")
      .range(from, to),
  );
  const revisions = await fetchAll((from, to) =>
    admin
      .from("employee_salary_history")
      .select("id, employee_id, effective_from, base_salary")
      .order("id")
      .range(from, to),
  );

  const latest = new Map<
    string,
    { effectiveFrom: string; baseSalary: number }
  >();
  for (const r of revisions) {
    const effectiveFrom = String(r.effective_from);
    const seenLatest = latest.get(r.employee_id);
    if (!seenLatest || effectiveFrom > seenLatest.effectiveFrom)
      latest.set(r.employee_id, {
        effectiveFrom,
        baseSalary: Number(r.base_salary),
      });
  }

  const byEmail = new Map<string, Person>();
  const byCode = new Map<string, Person>();
  for (const e of employees) {
    const person: Person = {
      id: e.id,
      name: e.name,
      email: String(e.email).toLowerCase(),
      code: e.employee_code ? String(e.employee_code).toLowerCase() : null,
      active: !!e.active,
      teamId: e.team_id ?? null,
      joinDate: e.join_date ? String(e.join_date) : null,
      baseSalary: e.base_salary == null ? null : Number(e.base_salary),
      latestRevision: latest.get(e.id) ?? null,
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
  const { data: isHr, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "hr_admin",
  });
  if (error) throw dbError(error, "Could not check your access.");
  if (isHr) return { all: true, teamIds: [] };
  throw new Error("Only HR / Admin can upload or adjust base salaries.");
}

export type Resolved = {
  employeeId: string;
  name: string;
  baseSalary: number;
  /** Salary on file when the row was checked: latest revision, else employees.base_salary. */
  currentSalary: number | null;
  /** employees.base_salary when the row was checked. */
  storedBaseSalary: number | null;
  /** The date the new amount takes effect (YYYY-MM-DD). */
  effectiveFrom: string;
};
type BulkRow = Pick<
  Tables<"bulk_upload_rows">,
  "id" | "row_number" | "raw_data"
>;

function isRealDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function checkRow(
  row: Record<string, string>,
  people: People,
  seen: Set<string>,
  scope: Scope,
  today: string,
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

  const currentSalary = person
    ? (person.latestRevision?.baseSalary ?? person.baseSalary)
    : null;
  const sameAmount =
    currentSalary !== null &&
    !errors["base_salary"] &&
    baseSalary === currentSalary;

  // A blank date means today, or the joining date if that is later. Someone with no salary
  // on file starts from the joining date, since days before the first revision are priced
  // at the current salary.
  let effectiveFrom = "";
  const rawDate = (row["effective_from"] ?? "").trim();
  if (!rawDate) {
    const noSalaryOnFile =
      !!person &&
      !person.latestRevision &&
      !(person.baseSalary && person.baseSalary > 0);
    effectiveFrom =
      person?.joinDate && (noSalaryOnFile || person.joinDate > today)
        ? person.joinDate
        : today;
  } else if (!isRealDate(rawDate)) {
    errors["effective_from"] = "Use the format YYYY-MM-DD";
  } else {
    effectiveFrom = rawDate;
  }
  if (person && effectiveFrom && !errors["effective_from"]) {
    const latestDate = person.latestRevision?.effectiveFrom;
    // The same amount is only a no-op when it is dated on or after the latest revision.
    if (person.joinDate && effectiveFrom < person.joinDate)
      errors["effective_from"] =
        `Can't be before the joining date (${person.joinDate})`;
    else if (
      latestDate &&
      (sameAmount ? effectiveFrom < latestDate : effectiveFrom <= latestDate)
    )
      errors["effective_from"] =
        `Must be after the last salary revision (${latestDate})`;
  }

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
      storedBaseSalary: person.baseSalary,
      effectiveFrom,
    },
  };
}

export type SalaryRowDeps = {
  /** Saves a dated revision (checked, one transaction). Throws with a user message on refusal. */
  recordRevision: (args: {
    employeeId: string;
    newBaseSalary: number;
    effectiveFrom: string;
    reason: string;
  }) => Promise<unknown>;
  /** Sets employees.base_salary alone, for a row whose amount did not change. */
  setBaseSalary: (employeeId: string, baseSalary: number) => Promise<void>;
};

/**
 * Commits one row. An unchanged amount writes no revision; it only corrects
 * employees.base_salary when that differs, so a retry after a partial run is safe.
 */
export async function commitSalaryRow(
  row: Resolved,
  deps: SalaryRowDeps,
): Promise<void> {
  if (row.currentSalary !== null && row.currentSalary === row.baseSalary) {
    if (row.storedBaseSalary !== row.baseSalary)
      await deps.setBaseSalary(row.employeeId, row.baseSalary);
    return;
  }
  await deps.recordRevision({
    employeeId: row.employeeId,
    newBaseSalary: row.baseSalary,
    effectiveFrom: row.effectiveFrom,
    reason: BULK_REASON,
  });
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
    const today = getTodayInIst();
    const results: (BulkRowResult & { currentSalary: number | null })[] =
      data.rows.map((row, index) => {
        const { errors, currentSalary } = checkRow(
          row,
          people,
          seen,
          scope,
          today,
        );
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
      const { data: batch, error: batchErr } = await supabaseAdmin
        .from("bulk_upload_batches")
        .select("id")
        .eq("id", batchId)
        .eq("kind", "salaries")
        .maybeSingle();
      if (batchErr)
        throw dbError(batchErr, "Could not load bulk upload batches.");
      if (!batch) {
        batchId = null;
      } else {
        const { error: clearErr } = await supabaseAdmin
          .from("bulk_upload_rows")
          .delete()
          .eq("batch_id", batchId)
          .is("committed_employee_id", null);
        if (clearErr)
          throw dbError(clearErr, "Could not clear the previous rows.");
      }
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

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");

    const { data: batch, error: batchErr } = await supabaseAdmin
      .from("bulk_upload_batches")
      .select("id, uploaded_by")
      .eq("id", data.batchId)
      .eq("kind", "salaries")
      .maybeSingle();
    if (batchErr)
      throw dbError(batchErr, "Could not load bulk upload batches.");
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
    const today = getTodayInIst();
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
        today,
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

    // The same checked path as the Employees screen, so the revision lands in payroll history.
    const { recordSalaryRevisionCore, defaultSalaryRevisionDeps } =
      await import("@/lib/employee.functions");
    const revisionDeps = await defaultSalaryRevisionDeps();
    await revisionDeps.requireSalaryEdit(supabase);
    const rowDeps: SalaryRowDeps = {
      recordRevision: (args) =>
        recordSalaryRevisionCore(
          args,
          { supabase, userId },
          {
            ...revisionDeps,
            requireSalaryEdit: async () => {},
            refuseArrearsWithoutAtomic: true,
          },
        ),
      setBaseSalary: async (employeeId, baseSalary) => {
        const { error: updateError } = await supabaseAdmin
          .from("employees")
          .update({ base_salary: baseSalary })
          .eq("id", employeeId);
        if (updateError)
          throw dbError(updateError, "Could not update this salary.");
      },
    };

    const CHUNK_SIZE = 15;
    for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
      const chunk = validRows.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(async ({ row, resolved }) => {
          try {
            await commitSalaryRow(resolved, rowDeps);
          } catch (err) {
            failed.push({
              row_number: row.row_number,
              error: toUserMessage(err, "Could not update this salary."),
            });
            return;
          }
          // The salary is saved. If marking the row fails, a retry finds the amount
          // unchanged and counts the row as done, so the row still counts as updated here.
          const { error: markErr } = await supabaseAdmin
            .from("bulk_upload_rows")
            .update({ committed_employee_id: resolved.employeeId })
            .eq("id", row.id);
          if (markErr)
            console.error(
              `[bulk-salaries] could not mark row ${row.row_number} as committed (${markErr.code ?? "no code"})`,
            );
          created.push({
            row_number: row.row_number,
            employeeId: resolved.employeeId,
            name: resolved.name,
            oldSalary: resolved.currentSalary,
            newSalary: resolved.baseSalary,
          });
        }),
      );
    }

    const { count: remaining, error: remainingErr } = await supabaseAdmin
      .from("bulk_upload_rows")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", data.batchId)
      .is("committed_employee_id", null);
    if (remainingErr)
      console.error(
        `[bulk-salaries] could not count the remaining rows (${remainingErr.code ?? "no code"})`,
      );
    else {
      const { error: statusErr } = await supabaseAdmin
        .from("bulk_upload_batches")
        .update({
          status:
            remaining && remaining > 0 ? "partially_committed" : "committed",
        })
        .eq("id", data.batchId);
      if (statusErr)
        console.error(
          `[bulk-salaries] could not update the batch status (${statusErr.code ?? "no code"})`,
        );
    }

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
