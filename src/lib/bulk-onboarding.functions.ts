import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { EMPLOYEE_BULK_SPEC } from "@/lib/bulk-employees";
import type { BulkRowResult } from "@/lib/bulk-upload";
import type { Role } from "@/lib/roles";
import { sanitizeRedirectUrl } from "@/lib/security";
import { resolveLocationByCode, type Location } from "@/lib/locations";
import { dbError, toUserMessage } from "@/lib/user-message";
import type { Database, Tables } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ROLE_VALUES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];

type ValidateInput = {
  filename: string;
  batchId: string | null;
  rows: Record<string, string>[];
};

function validateInput(input: ValidateInput): ValidateInput {
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  if (!rows.length) throw new Error("There are no rows to check.");
  if (rows.length > 500)
    throw new Error("Please upload at most 500 rows at a time.");
  const clean = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const column of EMPLOYEE_BULK_SPEC.columns) {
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

type Existing = {
  byEmail: Map<string, { id: string; name: string }>;
  byCode: Set<string>;
  teamsByName: Map<string, string>;
  hrEmails: Set<string>;
  hrEmployeeIds: string[];
  locations: Location[];
};

async function loadExisting(
  admin: SupabaseClient<Database>,
): Promise<Existing> {
  const [
    { data: employees, error: employeesErr },
    { data: teams, error: teamsErr },
    { data: roles, error: rolesErr },
    { data: locationRows, error: locationsErr },
  ] = await Promise.all([
    admin.from("employees").select("id, name, email, employee_code, user_id"),
    admin.from("teams").select("id, name"),
    admin.from("user_roles").select("user_id, role").eq("role", "hr_admin"),
    admin.from("locations").select("id, name, code, city, state, active"),
  ]);
  for (const err of [employeesErr, teamsErr, rolesErr, locationsErr])
    if (err) throw dbError(err, "Could not load the existing people.");

  const hrUserIds = new Set(
    ((roles ?? []) as { user_id: string }[]).map((r) => r.user_id),
  );
  const byEmail = new Map<string, { id: string; name: string }>();
  const byCode = new Set<string>();
  const hrEmails = new Set<string>();
  const hrEmployeeIds: string[] = [];

  for (const e of (employees ?? []) as Tables<"employees">[]) {
    byEmail.set(String(e.email).toLowerCase(), { id: e.id, name: e.name });
    if (e.employee_code) byCode.add(String(e.employee_code).toLowerCase());
    if (e.user_id && hrUserIds.has(e.user_id)) {
      hrEmails.add(String(e.email).toLowerCase());
      hrEmployeeIds.push(e.id);
    }
  }

  const teamsByName = new Map<string, string>();
  for (const t of (teams ?? []) as Tables<"teams">[])
    teamsByName.set(String(t.name).toLowerCase(), t.id);

  return {
    byEmail,
    byCode,
    teamsByName,
    hrEmails,
    hrEmployeeIds,
    locations: (locationRows ?? []) as Location[],
  };
}

type ResolvedRow = {
  name: string;
  email: string;
  role: Role;
  teamId: string | null;
  phoneNumber: string | null;
  employeeCode: string | null;
  baseSalary: number | null;
  joinDate: string;
  reportingManagerId: string | null;
  skipLevelManagerId: string | null;
  hrContactId: string | null;
  /** Null: the default office. */
  locationId: string | null;
};

function checkRow(
  row: Record<string, string>,
  existing: Existing,
  scope: { isHr: boolean; managedTeamIds: string[] },
  seen: { emails: Set<string>; codes: Set<string> },
): { errors: Record<string, string>; resolved: ResolvedRow | null } {
  const errors: Record<string, string> = {};

  const name = row["name"] ?? "";
  if (!name) errors["name"] = "Name is required";

  const email = (row["email"] ?? "").toLowerCase();
  if (!email) errors["email"] = "Email is required";
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    errors["email"] = "Not a valid email";
  else if (existing.byEmail.has(email))
    errors["email"] = "Someone already has this email";
  else if (seen.emails.has(email)) errors["email"] = "Duplicated in this file";
  seen.emails.add(email);

  const code = (row["employee_code"] ?? "").toLowerCase();
  if (!code) errors["employee_code"] = "Employee ID is required";
  else if (existing.byCode.has(code))
    errors["employee_code"] = "Employee ID already used";
  else if (seen.codes.has(code))
    errors["employee_code"] = "Duplicated in this file";
  seen.codes.add(code);

  const roleRaw =
    (row["role"] ?? "").toLowerCase().replace(/[\s-]/g, "_") || "employee";
  const role = ROLE_VALUES.includes(roleRaw as Role) ? (roleRaw as Role) : null;
  if (!role) errors["role"] = "Use employee, team_lead, manager or hr_admin";
  else if (!scope.isHr && role !== "employee" && role !== "team_lead") {
    errors["role"] = "You can only add employees and team leads";
  }

  const teamName = (row["team"] ?? "").toLowerCase();
  let teamId: string | null = null;
  if (teamName) {
    teamId = existing.teamsByName.get(teamName) ?? null;
    if (!teamId) errors["team"] = "No team with this name yet";
    else if (!scope.isHr && !scope.managedTeamIds.includes(teamId)) {
      errors["team"] = "Not a team you manage";
    }
  } else if (!scope.isHr) {
    errors["team"] = "Team is required";
  }

  let baseSalary: number | null = null;
  const salaryRaw = (row["base_salary"] ?? "").replace(/[, ]/g, "");
  if (salaryRaw) {
    if (!scope.isHr)
      errors["base_salary"] = "Only HR / Admin can set base salary";
    else if (!/^\d+(\.\d{1,2})?$/.test(salaryRaw))
      errors["base_salary"] = "Use a number like 60000";
    else baseSalary = Number(salaryRaw);
  }

  function resolvePerson(key: string, label: string): string | null {
    const value = (row[key] ?? "").toLowerCase();
    if (!value) return null;
    const match = existing.byEmail.get(value);
    if (!match) {
      errors[key] = `${label} has no account yet`;
      return null;
    }
    return match.id;
  }

  const reportingManagerId = resolvePerson(
    "reporting_manager_email",
    "This manager",
  );
  const skipLevelManagerId = resolvePerson(
    "skip_level_manager_email",
    "This person",
  );

  let hrContactId: string | null = null;
  const hrEmail = (row["hr_contact_email"] ?? "").toLowerCase();
  if (hrEmail) {
    if (!existing.hrEmails.has(hrEmail))
      errors["hr_contact_email"] = "Not an HR / Admin account";
    else hrContactId = existing.byEmail.get(hrEmail)!.id;
  } else if (existing.hrEmployeeIds.length === 1) {
    hrContactId = existing.hrEmployeeIds[0]!;
  }

  // WP 6.8: optional Location Code column; blank means the default office.
  let locationId: string | null = null;
  const locationCode = (row["location_code"] ?? "").trim();
  if (locationCode) {
    if (!scope.isHr) {
      errors["location_code"] = "Only HR / Admin can set location";
    } else {
      const resolved = resolveLocationByCode(
        locationCode,
        existing.locations,
        "",
      );
      if ("error" in resolved) errors["location_code"] = resolved.error;
      else locationId = resolved.locationId;
    }
  }

  // L10: join date is required and stored as join_date on its own.
  let joinDate: string | null = null;
  const joinRaw = row["join_date"] ?? "";
  if (!joinRaw) {
    errors["join_date"] = "Join date is required";
  } else {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(joinRaw)
      ? joinRaw
      : toIsoDate(joinRaw);
    if (!parsed) errors["join_date"] = "Use the format YYYY-MM-DD";
    else joinDate = parsed;
  }

  if (Object.keys(errors).length) return { errors, resolved: null };

  return {
    errors,
    resolved: {
      name,
      email,
      role: role!,
      teamId,
      phoneNumber: row["phone_number"] || null,
      employeeCode: row["employee_code"] || null,
      baseSalary,
      joinDate: joinDate!,
      reportingManagerId,
      skipLevelManagerId,
      hrContactId,
      locationId,
    },
  };
}

function toIsoDate(value: string): string | null {
  const trimmed = value.trim();
  // Already ISO — no parsing/timezone round-trip needed.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  // F67: a non-ISO string (e.g. "05/01/2024") is parsed as local time by
  // `new Date()`; reading it back with .toISOString() (UTC) can shift the
  // date by one day depending on server timezone. Use the local calendar
  // fields the parser assigned instead.
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

async function runValidation(
  admin: SupabaseClient<Database>,
  scope: { isHr: boolean; managedTeamIds: string[] },
  rows: Record<string, string>[],
) {
  const existing = await loadExisting(admin);
  const seen = { emails: new Set<string>(), codes: new Set<string>() };
  return rows.map((row, index) => {
    const { errors } = checkRow(row, existing, scope, seen);
    const result: BulkRowResult = {
      row_number: index + 1,
      data: row,
      status: Object.keys(errors).length ? "invalid" : "valid",
      errors,
    };
    return result;
  });
}

export const validateEmployeeBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(validateInput)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { loadScope } = await import("@/lib/onboarding.server");
    const scope = await loadScope(supabase, userId);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const results = await runValidation(supabaseAdmin, scope, data.rows);

    let batchId = data.batchId;
    if (batchId) {
      const { data: batch, error: batchErr } = await supabaseAdmin
        .from("bulk_upload_batches")
        .select("id, uploaded_by, status")
        .eq("id", batchId)
        .maybeSingle();
      if (batchErr)
        throw dbError(batchErr, "Could not load bulk upload batches.");
      if (!batch || (batch.uploaded_by !== userId && !scope.isHr))
        batchId = null;
      else {
        const { error: clearErr } = await supabaseAdmin
          .from("bulk_upload_rows")
          .delete()
          .eq("batch_id", batchId)
          .is("committed_employee_id", null);
        if (clearErr)
          throw dbError(clearErr, "Could not replace the earlier upload rows.");
      }
    }

    if (!batchId) {
      const { data: created, error } = await supabaseAdmin
        .from("bulk_upload_batches")
        .insert({
          uploaded_by: userId,
          filename: data.filename,
          kind: "employees",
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

type CommitInput = {
  batchId: string;
  rowNumbers: number[];
  redirectTo: string;
};

export const commitEmployeeBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: CommitInput): CommitInput => {
    if (!input?.batchId) throw new Error("Upload a file first.");
    const sanitizedRedirect = sanitizeRedirectUrl(
      String(input?.redirectTo ?? ""),
    );
    return {
      batchId: String(input.batchId),
      rowNumbers: Array.isArray(input.rowNumbers)
        ? input.rowNumbers.map(Number)
        : [],
      redirectTo: sanitizedRedirect,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const {
      loadScope,
      assertAllowed,
      sanitizeChainForScope,
      createPendingAccountWithChecklist,
    } = await import("@/lib/onboarding.server");
    const scope = await loadScope(supabase, userId);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");

    const { data: batch, error: batchErr } = await supabaseAdmin
      .from("bulk_upload_batches")
      .select("id, uploaded_by")
      .eq("id", data.batchId)
      .maybeSingle();
    if (batchErr)
      throw dbError(batchErr, "Could not load bulk upload batches.");
    if (!batch) throw new Error("That upload no longer exists.");
    if (batch.uploaded_by !== userId && !scope.isHr)
      throw new Error("That upload isn't yours.");

    let query = supabaseAdmin
      .from("bulk_upload_rows")
      .select("id, row_number, raw_data")
      .eq("batch_id", data.batchId)
      .eq("validation_status", "valid")
      .is("committed_employee_id", null);
    if (data.rowNumbers.length) query = query.in("row_number", data.rowNumbers);

    const { data: rows, error } = await query.order("row_number");
    if (error) throw dbError(error, "Could not load bulk upload rows.");
    if (!rows?.length) throw new Error("There is nothing left to add.");

    // Re-check against the live database right before creating anything.
    const existing = await loadExisting(supabaseAdmin);
    const seen = { emails: new Set<string>(), codes: new Set<string>() };

    const created: {
      row_number: number;
      employeeId: string;
      name: string;
      checklistWarning: string | null;
    }[] = [];
    const failed: { row_number: number; error: string }[] = [];

    for (const row of rows) {
      const raw = row.raw_data as Record<string, string>;
      const { errors, resolved } = checkRow(raw, existing, scope, seen);
      if (!resolved) {
        failed.push({
          row_number: row.row_number,
          error: Object.values(errors).join("; "),
        });
        continue;
      }
      try {
        assertAllowed(scope, resolved.role, resolved.teamId);
        // F18 (D4): same reporting-chain restriction as the one-by-one form
        // — a manager's bulk upload cannot set a skip-level manager or HR
        // contact from spreadsheet data, only themselves as the manager.
        const chain = sanitizeChainForScope(scope, resolved);
        const { employeeId, checklist } =
          await createPendingAccountWithChecklist(supabaseAdmin, {
            ...resolved,
            ...chain,
            redirectTo: data.redirectTo,
            actorUserId: userId,
          });
        const { error: markErr } = await supabaseAdmin
          .from("bulk_upload_rows")
          .update({ committed_employee_id: employeeId })
          .eq("id", row.id);
        // The person exists and is invited, so this is not a failed row.
        if (markErr)
          console.error(
            `Could not mark bulk row ${row.row_number} as added:`,
            markErr,
          );
        existing.byEmail.set(resolved.email, {
          id: employeeId,
          name: resolved.name,
        });
        if (resolved.employeeCode)
          existing.byCode.add(resolved.employeeCode.toLowerCase());
        created.push({
          row_number: row.row_number,
          employeeId,
          name: resolved.name,
          checklistWarning: checklist.warning ?? null,
        });
      } catch (e) {
        failed.push({
          row_number: row.row_number,
          error: toUserMessage(e, "Could not add this person. Try again."),
        });
      }
    }

    const { count: remaining, error: remainingErr } = await supabaseAdmin
      .from("bulk_upload_rows")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", data.batchId)
      .is("committed_employee_id", null);

    // The people are already created, so a failed count leaves the batch status as it was.
    if (remainingErr) {
      console.error(
        "Could not count the rows left in the upload batch",
        remainingErr,
      );
    } else {
      const { error: statusErr } = await supabaseAdmin
        .from("bulk_upload_batches")
        .update({
          status:
            remaining && remaining > 0 ? "partially_committed" : "committed",
        })
        .eq("id", data.batchId);
      if (statusErr)
        console.error("Could not update the upload batch status", statusErr);
    }

    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(supabaseAdmin, {
      actorUserId: userId,
      action: "commit_employee_batch",
      entityType: "bulk_upload_batches",
      entityId: data.batchId,
      metadata: {
        batchId: data.batchId,
        createdCount: created.length,
        failedCount: failed.length,
        employeeIds: created.map((c) => c.employeeId),
      },
    });

    return { created, failed };
  });
