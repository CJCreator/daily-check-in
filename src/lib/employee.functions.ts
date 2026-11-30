import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

import { hasPermission, requirePermission } from "@/lib/authz.server";
import { roleGrantsAtLeast } from "@/lib/permissions";
import { dbError } from "@/lib/user-message";
import { isArchivedStatus } from "@/lib/fnf";

/* ---------------------------------------------------------- save guards */

// Same PAN shape tax-declarations.ts checks for a landlord PAN (it is written inline there and
// not exported, so it is repeated here).
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ACCOUNT_NUMBER_PATTERN = /^[0-9]{9,18}$/;

export const PAN_MESSAGE = "PAN must look like ABCDE1234F.";
export const IFSC_MESSAGE =
  "IFSC must be 11 characters: 4 letters, a zero, then 6 letters or digits (for example HDFC0001234).";
export const ACCOUNT_NUMBER_MESSAGE =
  "Account number must be 9 to 18 digits, with no spaces or letters.";
export const ARCHIVED_EMPLOYEE_MESSAGE =
  "This employee is archived (alumni), so their details can't be edited.";

export type StatutoryErrors = Partial<
  Record<"pan" | "bank_ifsc" | "bank_account_number", string>
>;

/** Checks PAN, IFSC and account number. A blank value is allowed; a filled one must be well formed. */
export function validateStatutoryFields(v: {
  pan?: string | null | undefined;
  bank_ifsc?: string | null | undefined;
  bank_account_number?: string | null | undefined;
}): StatutoryErrors {
  const errors: StatutoryErrors = {};
  const pan = (v.pan ?? "").trim().toUpperCase();
  const ifsc = (v.bank_ifsc ?? "").trim().toUpperCase();
  const account = (v.bank_account_number ?? "").trim();
  if (pan && !PAN_PATTERN.test(pan)) errors.pan = PAN_MESSAGE;
  if (ifsc && !IFSC_PATTERN.test(ifsc)) errors.bank_ifsc = IFSC_MESSAGE;
  if (account && !ACCOUNT_NUMBER_PATTERN.test(account))
    errors.bank_account_number = ACCOUNT_NUMBER_MESSAGE;
  return errors;
}

/** True for an archived, deleted or settled (alumni) employee row. */
export function isEmployeeArchived(
  row:
    | {
        is_archived?: boolean | null;
        deleted_at?: string | null;
        offboarding_status?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!row) return false;
  return (
    row.is_archived === true ||
    !!row.deleted_at ||
    isArchivedStatus(row.offboarding_status)
  );
}

/**
 * On an edit, a blank PAN or bank value is never written over a stored one: the form can't tell
 * "never loaded" from "cleared", so blank means "leave it". Returns the payload without them.
 */
export function withoutBlankStatutory<P extends Record<string, unknown>>(
  payload: P,
): P {
  const out: Record<string, unknown> = { ...payload };
  for (const key of [
    "pan",
    "bank_name",
    "bank_account_number",
    "bank_ifsc",
    "bank_account_holder_name",
  ]) {
    if (
      key in out &&
      (out[key] === null || out[key] === undefined || out[key] === "")
    )
      delete out[key];
  }
  return out as P;
}

/* ------------------------------------------------------------- save employee */

export const saveEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id?: string;
      name: string;
      email: string;
      team_id?: string | null;
      join_date: string;
      phone_number?: string | null;
      employee_code?: string | null;
      reporting_manager_id?: string | null;
      skip_level_manager_id?: string | null;
      hr_contact_id?: string | null;
      location_id?: string | null;
      pan?: string | null | undefined;
      uan?: string | null;
      esi_number?: string | null;
      is_pf_eligible?: boolean;
      pf_capped?: boolean;
      is_esi_eligible?: boolean;
      monthly_tds?: number;
      bank_name?: string | null;
      bank_account_number?: string | null;
      bank_ifsc?: string | null;
      bank_account_holder_name?: string | null;
      dob?: string | null;
      gender?: string | null;
      emergency_contact_name?: string | null;
      emergency_contact_phone?: string | null;
      current_address?: string | null;
      permanent_address?: string | null;
      classification?: string;
      pay_frequency?: string;
      tax_regime?: string;
    }) => {
      const name = String(input?.name ?? "").trim();
      const email = String(input?.email ?? "")
        .trim()
        .toLowerCase();
      if (!name || name.length > 100) throw new Error("A name is required.");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        throw new Error("A valid email is required.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.join_date ?? "")))
        throw new Error("Valid join date required.");
      if (input?.dob && !/^\d{4}-\d{2}-\d{2}$/.test(String(input.dob)))
        throw new Error("Valid date of birth required (YYYY-MM-DD).");

      const statutoryErrors = validateStatutoryFields({
        pan: input?.pan,
        bank_ifsc: input?.bank_ifsc,
        bank_account_number: input?.bank_account_number,
      });
      const firstStatutoryError = Object.values(statutoryErrors)[0];
      if (firstStatutoryError) throw new Error(firstStatutoryError);

      const allowedClassifications = [
        "full_time",
        "part_time",
        "contractor",
        "intern",
        "hourly",
      ];
      const classification = input?.classification
        ? String(input.classification).trim().toLowerCase()
        : "full_time";
      if (!allowedClassifications.includes(classification)) {
        throw new Error(
          `Invalid classification. Must be one of: ${allowedClassifications.join(", ")}`,
        );
      }

      const taxRegime = input?.tax_regime
        ? String(input.tax_regime).trim().toLowerCase()
        : "new";
      if (!["new", "old"].includes(taxRegime)) {
        throw new Error("Tax regime must be either 'new' or 'old'.");
      }

      return {
        id: input.id ? String(input.id) : undefined,
        name,
        email,
        team_id: input.team_id ? String(input.team_id) : null,
        join_date: input.join_date,
        phone_number: input.phone_number
          ? String(input.phone_number).trim()
          : null,
        employee_code: input.employee_code
          ? String(input.employee_code).trim()
          : null,
        reporting_manager_id: input.reporting_manager_id
          ? String(input.reporting_manager_id)
          : null,
        skip_level_manager_id: input.skip_level_manager_id
          ? String(input.skip_level_manager_id)
          : null,
        hr_contact_id: input.hr_contact_id ? String(input.hr_contact_id) : null,
        // Omitted (or blank) keeps the current location on edit and uses the default office on create.
        location_id: input.location_id ? String(input.location_id) : null,
        pan: input.pan ? String(input.pan).trim().toUpperCase() : null,
        uan: input.uan ? String(input.uan).trim() : null,
        esi_number: input.esi_number ? String(input.esi_number).trim() : null,
        is_pf_eligible: input.is_pf_eligible ?? true,
        pf_capped: input.pf_capped ?? true,
        is_esi_eligible: input.is_esi_eligible ?? true,
        // Left undefined when not sent, so an edit keeps the stored value.
        monthly_tds:
          input.monthly_tds === undefined || input.monthly_tds === null
            ? undefined
            : Math.max(0, Number(input.monthly_tds)),
        bank_name: input.bank_name ? String(input.bank_name).trim() : null,
        bank_account_number: input.bank_account_number
          ? String(input.bank_account_number).trim()
          : null,
        bank_ifsc: input.bank_ifsc
          ? String(input.bank_ifsc).trim().toUpperCase()
          : null,
        bank_account_holder_name: input.bank_account_holder_name
          ? String(input.bank_account_holder_name).trim()
          : null,
        dob: input.dob ? String(input.dob).trim() : null,
        gender: input.gender ? String(input.gender).trim() : null,
        emergency_contact_name: input.emergency_contact_name
          ? String(input.emergency_contact_name).trim()
          : null,
        emergency_contact_phone: input.emergency_contact_phone
          ? String(input.emergency_contact_phone).trim()
          : null,
        current_address: input.current_address
          ? String(input.current_address).trim()
          : null,
        permanent_address: input.permanent_address
          ? String(input.permanent_address).trim()
          : null,
        classification,
        pay_frequency: input.pay_frequency
          ? String(input.pay_frequency).trim().toLowerCase()
          : "monthly",
        tax_regime: taxRegime,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "people.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    // WP 6.8: only an HR edit changes an employee's location, and only to an active one.
    if (data.location_id) {
      const { data: loc } = await db
        .from("locations")
        .select("id, active")
        .eq("id", data.location_id)
        .maybeSingle();
      if (!loc) throw new Error("Location not found.");
      if (!loc.active) throw new Error("That location is inactive.");
    }

    const fullPayloadRaw = {
      name: data.name,
      email: data.email,
      team_id: data.team_id,
      ...(data.location_id ? { location_id: data.location_id } : {}),
      join_date: data.join_date,
      phone_number: data.phone_number,
      employee_code: data.employee_code,
      reporting_manager_id: data.reporting_manager_id,
      skip_level_manager_id: data.skip_level_manager_id,
      hr_contact_id: data.hr_contact_id,
      pan: data.pan,
      uan: data.uan,
      esi_number: data.esi_number,
      is_pf_eligible: data.is_pf_eligible,
      pf_capped: data.pf_capped,
      is_esi_eligible: data.is_esi_eligible,
      monthly_tds: data.monthly_tds ?? 0,
      bank_name: data.bank_name,
      bank_account_number: data.bank_account_number,
      bank_ifsc: data.bank_ifsc,
      bank_account_holder_name: data.bank_account_holder_name,
      dob: data.dob,
      gender: data.gender,
      emergency_contact_name: data.emergency_contact_name,
      emergency_contact_phone: data.emergency_contact_phone,
      current_address: data.current_address,
      permanent_address: data.permanent_address,
      classification: data.classification,
      pay_frequency: data.pay_frequency,
      tax_regime: data.tax_regime,
    };
    // Only fields actually sent are written; a blank PAN or bank value never overwrites a stored one.
    const fullPayload = Object.fromEntries(
      Object.entries(
        data.id ? withoutBlankStatutory(fullPayloadRaw) : fullPayloadRaw,
      ).filter(
        ([key, value]) =>
          value !== undefined &&
          !(key === "monthly_tds" && data.id && data.monthly_tds === undefined),
      ),
    ) as typeof fullPayloadRaw;

    // Bank Detail Change (CONTEXT.md): PAN, monthly TDS and bank fields need salary.edit. Without
    // it they are dropped and the stored values stay. With it, PAN and TDS are written, and a new
    // bank account is held as pending until a second authorised person approves it.
    const canEditSalary = await hasPermission(supabase, "salary.edit");
    const bank = await import("@/lib/bank-detail-change.server");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    let bankChange: "none" | "pending" | "unavailable" = "none";
    let ignoredFields: string[] = [];

    if (data.id) {
      // Which fields changed is recorded by name only: the master record holds bank, PAN and pay
      // details that must not be copied into the audit trail.
      const { data: before, error: beforeError } = await db
        .from("employees")
        .select(
          [
            ...Object.keys(fullPayload),
            "is_archived",
            "deleted_at",
            "offboarding_status",
          ].join(", "),
        )
        .eq("id", data.id)
        .maybeSingle();
      if (beforeError)
        throw dbError(beforeError, "Could not load employee details.");
      if (!before) throw new Error("Employee not found.");
      const previous = before as unknown as Record<string, unknown>;
      if (isEmployeeArchived(previous as never))
        throw new Error(ARCHIVED_EMPLOYEE_MESSAGE);
      const plan = bank.planSalaryGuardedFields(fullPayload, {
        canEditSalary,
        before: previous,
      });
      ignoredFields = plan.ignoredFields;

      // Checked before anything is written, so a refusal leaves the employee as it was.
      if (plan.bankChange) {
        const lookup = await bank.loadPendingBankDetailChange(db, data.id);
        if (!lookup.available) bankChange = "unavailable";
        else if (lookup.pending)
          throw new Error(bank.BANK_CHANGE_ALREADY_PENDING_MESSAGE);
        else bankChange = "pending";
      }

      const payload = plan.payload;
      const { error } = await db
        .from("employees")
        .update(payload)
        .eq("id", data.id);
      if (error) throw dbError(error, "Could not update employee details.");
      const changedFields = Object.entries(payload)
        .filter(([key, value]) => (previous[key] ?? null) !== (value ?? null))
        .map(([key]) => key);
      await recordCriticalAudit(db, {
        actorUserId: userId,
        action: "employee_updated",
        entityType: "employees",
        entityId: data.id,
        metadata: {
          employeeId: data.id,
          changedFields,
          ...(ignoredFields.length > 0 ? { ignoredFields } : {}),
          ...(bankChange !== "none" ? { bankChange } : {}),
        },
      });

      if (plan.bankChange && bankChange === "pending") {
        await bank.requestBankDetailChange(db, {
          employeeId: data.id,
          values: plan.bankChange,
          requestedBy: userId,
        });
      }
    } else {
      const plan = bank.planSalaryGuardedFields(fullPayload, {
        canEditSalary,
        before: null,
      });
      ignoredFields = plan.ignoredFields;
      const payload = plan.payload;
      const { data: created, error } = await db
        .from("employees")
        .insert(payload)
        .select("id")
        .single();
      if (error) throw dbError(error, "Could not load employee details.");
      await recordCriticalAudit(db, {
        actorUserId: userId,
        action: "employee_created",
        entityType: "employees",
        entityId: created.id,
        metadata: {
          employeeId: created.id,
          name: data.name,
          ...(ignoredFields.length > 0 ? { ignoredFields } : {}),
        },
      });
    }

    return { ok: true as const, bankChange, ignoredFields };
  });

/* ------------------------------------------------ bank detail change (approval) */

/** Pending bank detail changes for one employee. Empty for a viewer without salary permission. */
export const listBankDetailChanges = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ employeeId: fields.id("Employee ID") })))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await hasPermission(supabase, "salary.edit"))) {
      return { canReview: false, available: true, changes: [] };
    }
    const db = await admin();
    const bank = await import("@/lib/bank-detail-change.server");
    const result = await bank.listPendingBankDetailChanges(
      db,
      data.employeeId,
      userId,
    );
    return { canReview: true, ...result };
  });

export const approveBankDetailChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ changeId: fields.id("Change ID") })))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only someone with salary permission can approve a bank detail change.",
    );
    const db = await admin();
    const bank = await import("@/lib/bank-detail-change.server");
    await bank.approveBankDetailChange(db, {
      changeId: data.changeId,
      approverUserId: userId,
    });
    return { ok: true as const };
  });

export const rejectBankDetailChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        changeId: fields.id("Change ID"),
        note: z.string().max(500, "The note is too long.").optional(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only someone with salary permission can reject a bank detail change.",
    );
    const db = await admin();
    const bank = await import("@/lib/bank-detail-change.server");
    await bank.rejectBankDetailChange(db, {
      changeId: data.changeId,
      deciderUserId: userId,
      note: data.note ?? null,
    });
    return { ok: true as const };
  });

/* ----------------------------------------------------------- set employee role */

/**
 * Role changes from the People screen and onboarding follow-ups. Every one goes through the audited
 * core in role-grants.server.ts (`grantRole`, `revokeRole`), the same code the Roles & access screen
 * uses, so the rules are the same everywhere: changing HR or Admin needs `roles.assign` and a written
 * reason, nobody revokes their own Admin role, the last active Admin stays, and each change writes a
 * critical `role_granted` / `role_revoked` audit row. HR (holding `teams.manage`) can still grant and
 * revoke Team Lead and Manager.
 */
const ROLE_INPUT = z.enum(
  ["employee", "team_lead", "manager", "hr_admin", "admin"],
  { errorMap: () => ({ message: "Invalid role." }) },
);
const REASON_INPUT = z.string().max(500, "The reason is too long.").optional();

export const setEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        userId: fields.id("User ID"),
        role: ROLE_INPUT,
        reason: REASON_INPUT,
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    const core = await import("@/lib/role-grants.server");
    const actor = await core.loadRoleActor(supabase, callerId);
    const db = await admin();
    const target = await core.resolveRoleTarget(db, data.userId);

    // "Set" means this is the person's role: grant it, then end the others (Employee stays).
    const { data: held, error } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", data.userId);
    if (error) throw dbError(error, "Could not load user roles.");
    const others = ((held ?? []) as { role: Role }[])
      .map((r) => r.role)
      .filter((r) => r !== data.role && r !== "employee");

    const granted = await core.grantRole(
      db,
      actor,
      target,
      data.role,
      data.reason,
    );
    const warnings = new Set<string>(granted.warnings);
    for (const role of others) {
      const result = await core.revokeRole(
        db,
        actor,
        target,
        role,
        data.reason,
      );
      for (const w of result.warnings) warnings.add(w);
    }
    return { ok: true as const, warnings: [...warnings] };
  });

/**
 * D6/F93: a person may hold several roles at once (`CONTEXT.md`'s
 * highest-rank-wins navigation, plus the persona switcher). `setEmployeeRole`
 * above replaces the role set with exactly one, so it can't build a
 * checkbox-style "Manager + Team Lead" control. These two give the People
 * screen a proper multi-role add/remove path.
 */
/**
 * D6: the guardrail a role removal must pass before the core's own rules, factored out as pure
 * logic so it is unit-testable without a database. A person's only role cannot be removed.
 * `activeHrAdminCount` is the old last-HR floor; the core now treats the last active HR holder as a
 * warning rather than a block (role-grants.ts), so callers pass Infinity.
 */
export function assertRoleRemovable(
  currentRoles: Role[],
  role: Role,
  activeHrAdminCount: number,
): void {
  if (!currentRoles.includes(role)) return; // idempotent — caller no-ops
  if (currentRoles.length <= 1) {
    throw new Error(
      "Cannot remove this person's only role. Assign another role first.",
    );
  }
  if (role === "hr_admin" && activeHrAdminCount <= 1) {
    throw new Error(
      "Cannot remove the last active HR Admin. At least one active HR Admin is required to manage the organization.",
    );
  }
}

export const addEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        userId: fields.id("User ID"),
        role: ROLE_INPUT,
        reason: REASON_INPUT,
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    const core = await import("@/lib/role-grants.server");
    const actor = await core.loadRoleActor(supabase, callerId);
    const db = await admin();
    const target = await core.resolveRoleTarget(db, data.userId);
    const result = await core.grantRole(
      db,
      actor,
      target,
      data.role,
      data.reason,
    );
    return { ok: true as const, warnings: result.warnings };
  });

export const removeEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        userId: fields.id("User ID"),
        role: ROLE_INPUT,
        reason: REASON_INPUT,
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    const core = await import("@/lib/role-grants.server");
    const actor = await core.loadRoleActor(supabase, callerId);
    const db = await admin();
    const target = await core.resolveRoleTarget(db, data.userId);

    const { data: currentRoles, error } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", data.userId);
    if (error) throw dbError(error, "Could not load user roles.");
    const roles = ((currentRoles ?? []) as { role: Role }[]).map((r) => r.role);
    assertRoleRemovable(roles, data.role, Infinity);

    const result = await core.revokeRole(
      db,
      actor,
      target,
      data.role,
      data.reason,
    );
    return { ok: true as const, warnings: result.warnings };
  });

/* ----------------------------------------------------- team lead / team assignment */

/**
 * F93/F18 (decisions D4, D6): appointing a team's lead used to be a raw
 * `teams.update({ lead_employee_id })` from the browser with no
 * validation, audit row or notification — HR could name any employee
 * (even one with role `employee`, or a member of a different team) as a
 * lead, and RLS view/edit rights follow `teams.lead_employee_id` alone, so
 * that person silently gained attendance-edit rights over the team.
 */
export const setTeamLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { teamId: string; employeeId: string | null }) => {
    if (!input?.teamId) throw new Error("Missing team.");
    return {
      teamId: String(input.teamId),
      employeeId: input.employeeId ? String(input.employeeId) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "teams.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: team } = await db
      .from("teams")
      .select("id, name, lead_employee_id")
      .eq("id", data.teamId)
      .maybeSingle();
    if (!team) throw new Error("Team not found.");

    if (data.employeeId === null) {
      const { error } = await db
        .from("teams")
        .update({ lead_employee_id: null })
        .eq("id", data.teamId);
      if (error) throw dbError(error, "Could not update teams.");

      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(db, {
        actorUserId: userId,
        action: "set_team_lead",
        entityType: "teams",
        entityId: data.teamId,
        metadata: { teamId: data.teamId, employeeId: null },
      });
      return { ok: true as const };
    }

    const { data: candidate } = await db
      .from("employees")
      .select("id, user_id, name, team_id, active")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (!candidate) throw new Error("Employee not found.");
    if (!candidate.active) {
      throw new Error("Cannot appoint an inactive employee as team lead.");
    }
    // F93/D4: a Team Lead must be a member of the team they lead.
    if (candidate.team_id !== data.teamId) {
      throw new Error(
        `${candidate.name} is not a member of ${team.name}. Add them to the team first.`,
      );
    }

    // Grant the team_lead role through the audited core (additive: D6, a person may hold several
    // roles). Done before the team rows change, so a refusal leaves the team as it was. A pending
    // employee with no user_id yet has no user_roles row to grant.
    if (candidate.user_id) {
      const core = await import("@/lib/role-grants.server");
      const actor = await core.loadRoleActor(supabase, userId);
      await core.grantRole(
        db,
        actor,
        { userId: candidate.user_id, employeeId: candidate.id },
        "team_lead",
      );
    }

    // One team per lead: clear this person as lead of any other team.
    const { data: otherLeadTeams } = await db
      .from("teams")
      .select("id")
      .eq("lead_employee_id", data.employeeId)
      .neq("id", data.teamId);
    if (otherLeadTeams && otherLeadTeams.length > 0) {
      await db
        .from("teams")
        .update({ lead_employee_id: null })
        .in(
          "id",
          otherLeadTeams.map((t: any) => t.id),
        );
    }

    const { error } = await db
      .from("teams")
      .update({ lead_employee_id: data.employeeId })
      .eq("id", data.teamId);
    if (error) throw dbError(error, "Could not update teams.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "set_team_lead",
      entityType: "teams",
      entityId: data.teamId,
      metadata: {
        teamId: data.teamId,
        employeeId: data.employeeId,
        clearedFromTeams: (otherLeadTeams ?? []).map((t: any) => t.id),
      },
    });

    if (candidate.user_id) {
      const { notify } = await import("@/lib/notify.server");
      await notify(db, [
        {
          userId: candidate.user_id,
          type: "team_lead_appointed",
          entityType: "teams",
          entityId: data.teamId,
          message: `You were appointed Team Lead of ${team.name}.`,
        },
      ]);
    }

    return { ok: true as const };
  });

/**
 * F18 (decision D4): team assignment is HR/Admin only. The People screen's
 * team dropdown used to write `employees.team_id` straight from the
 * browser with no check at all.
 */
export const assignTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; teamId: string | null }) => {
    if (!input?.employeeId) throw new Error("Missing employee.");
    return {
      employeeId: String(input.employeeId),
      teamId: input.teamId ? String(input.teamId) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "people.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: employeeRow } = await db
      .from("employees")
      .select("id, team_id")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (!employeeRow) throw new Error("Employee not found.");

    if (data.teamId) {
      const { data: team } = await db
        .from("teams")
        .select("id")
        .eq("id", data.teamId)
        .maybeSingle();
      if (!team) throw new Error("Team not found.");
    }

    const { error } = await db
      .from("employees")
      .update({ team_id: data.teamId })
      .eq("id", data.employeeId);
    if (error) throw dbError(error, "Could not update employee details.");

    // If moved off a team they led, they can no longer lead it.
    if (employeeRow.team_id && employeeRow.team_id !== data.teamId) {
      await db
        .from("teams")
        .update({ lead_employee_id: null })
        .eq("id", employeeRow.team_id)
        .eq("lead_employee_id", data.employeeId);
    }

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "assign_team",
      entityType: "employee",
      entityId: data.employeeId,
      metadata: {
        employeeId: data.employeeId,
        fromTeamId: employeeRow.team_id,
        toTeamId: data.teamId,
      },
    });

    return { ok: true as const };
  });

/**
 * F49: Server-side validation and audit trail for creating teams.
 */
export const createTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        name: z.string().min(1, "Team name is required").max(100),
        department: z.string().max(100).optional().nullable(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "teams.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const trimmedName = data.name.trim();
    if (!trimmedName) throw new Error("Team name is required.");

    const { data: existing } = await db
      .from("teams")
      .select("id")
      .ilike("name", trimmedName)
      .maybeSingle();

    if (existing) {
      throw new Error(`A team named "${trimmedName}" already exists.`);
    }

    const { data: newTeam, error } = await (db.from("teams") as any)
      .insert({
        name: trimmedName,
        department: data.department?.trim() || null,
      })
      .select("id, name")
      .single();

    if (error) throw dbError(error, "Could not load teams.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "create_team",
      entityType: "teams",
      entityId: newTeam?.id,
      metadata: {
        name: trimmedName,
        department: data.department?.trim() || null,
      },
    });

    return { ok: true as const, team: newTeam };
  });

/**
 * F49: Server-side validation and audit trail for updating team department.
 */
export const updateTeamDepartment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        teamId: z.string().uuid("Invalid team ID"),
        department: z.string().max(100).optional().nullable(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "teams.manage",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: team } = await (db.from("teams") as any)
      .select("id, name, department")
      .eq("id", data.teamId)
      .maybeSingle();

    if (!team) throw new Error("Team not found.");

    const newDept = data.department?.trim() || null;
    const { error } = await (db.from("teams") as any)
      .update({ department: newDept })
      .eq("id", data.teamId);

    if (error) throw dbError(error, "Could not update teams.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "update_team_department",
      entityType: "teams",
      entityId: data.teamId,
      metadata: {
        teamId: data.teamId,
        previousDepartment: team?.department ?? null,
        newDepartment: newDept,
      },
    });

    return { ok: true as const };
  });

/* ------------------------------------------- statutory identifiers (HR only) */

/**
 * PAN / UAN / ESI / monthly TDS are revoked from the `authenticated` role at the
 * column level, so they can only be read here. Every read is persisted to
 * public.audit_logs (NFR-4.1).
 */
export const listStatutoryDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data, error } = await db
      .from("employees")
      .select(
        "id, pan, uan, esi_number, monthly_tds, bank_name, bank_account_number, bank_ifsc, bank_account_holder_name",
      )
      .order("name");
    if (error) throw dbError(error, "Could not load employee details.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "read_statutory_identifiers",
      entityType: "employee",
      entityId: null,
      metadata: {
        fields: [
          "pan",
          "uan",
          "esi_number",
          "monthly_tds",
          "bank_name",
          "bank_account_number",
          "bank_ifsc",
          "bank_account_holder_name",
        ],
        count: (data ?? []).length,
      },
    });

    return (data ?? []) as {
      id: string;
      pan: string | null;
      uan: string | null;
      esi_number: string | null;
      monthly_tds: number | null;
      bank_name: string | null;
      bank_account_number: string | null;
      bank_ifsc: string | null;
      bank_account_holder_name: string | null;
    }[];
  });

/* -------------------------------------------------------- resend invitation */

export const resendInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        redirectTo: z
          .string()
          .optional()
          .transform((v) => (v ? v : undefined)),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const db = await admin();

    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = await hasPermission(supabase, "people.edit");
    const isManager = roleGrantsAtLeast(
      roles,
      "manager",
      "people.onboard",
      "managed",
    );
    if (!isHr && !isManager) {
      throw new Error("Only HR Admins or Managers can resend invitations.");
    }

    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, name, email, status, team_id")
      .eq("id", data.employeeId)
      .maybeSingle();

    if (empErr || !emp) throw new Error("Employee not found.");
    if (emp.status !== "pending") {
      throw new Error("Employee has already completed their first login.");
    }

    if (isManager && !isHr) {
      const { data: myEmp } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();

      const { data: mgrTeams } = await db
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", myEmp?.id ?? "");
      const managedIds = (mgrTeams ?? []).map((t: any) => t.team_id);
      if (!emp.team_id || !managedIds.includes(emp.team_id)) {
        throw new Error(
          "You can only resend invitations for employees in teams you manage.",
        );
      }
    }

    const { sanitizeRedirectUrl } = await import("@/lib/security");
    let redirectTo = data.redirectTo;
    if (redirectTo) {
      redirectTo = sanitizeRedirectUrl(redirectTo);
    }

    const invite = await db.auth.admin.inviteUserByEmail(emp.email, {
      data: { name: emp.name },
      ...(redirectTo ? { redirectTo } : {}),
    });

    if (invite.error) {
      throw new Error(invite.error.message || "Failed to resend invitation.");
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "resend_invitation",
      entityType: "employee",
      entityId: emp.id,
      metadata: { email: emp.email },
    });

    return { ok: true as const };
  });

/* ---------------------------------------------------- send reset link (F27) */

/**
 * F27: resendInvitation refuses any employee whose status isn't "pending",
 * so a locked-out *active* employee had no recovery path at all besides
 * self-service (the new "Forgot password" flow on the sign-in page).
 * Sending a recovery email is itself a public Supabase Auth call
 * (resetPasswordForEmail) — this server function's job is only to check
 * the caller is HR/the employee's manager and record an audit row; the
 * actual email dispatch happens client-side right after this returns.
 */
export const logPasswordResetSent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ employeeId: fields.id("Employee ID") })))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const db = await admin();

    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = await hasPermission(supabase, "people.edit");
    const isManager = roleGrantsAtLeast(
      roles,
      "manager",
      "people.view",
      "managed",
    );
    if (!isHr && !isManager) {
      throw new Error("Only HR Admins or Managers can send a reset link.");
    }

    const { data: emp } = await db
      .from("employees")
      .select("id, email, team_id, active")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (!emp) throw new Error("Employee not found.");
    if (!emp.active) throw new Error("This employee is not active.");

    if (isManager && !isHr) {
      const { data: myEmp } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      const { data: mgrTeams } = await db
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", myEmp?.id ?? "");
      const managedIds = (mgrTeams ?? []).map((t: any) => t.team_id);
      if (!emp.team_id || !managedIds.includes(emp.team_id)) {
        throw new Error(
          "You can only send reset links for employees in teams you manage.",
        );
      }
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "send_password_reset_link",
      entityType: "employee",
      entityId: emp.id,
      metadata: { email: emp.email },
    });

    return { ok: true as const, email: emp.email as string };
  });

/* ----------------------------------------------- salary history APIs (Phase 1) */

export const recordSalaryRevision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        newBaseSalary: z.number().positive("Base salary must be positive"),
        effectiveFrom: fields.isoDate("Effective from date"),
        reason: z.string().trim().min(1, "Reason is required").max(200),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, name, base_salary")
      .eq("id", data.employeeId)
      .maybeSingle();

    if (empErr || !emp) throw new Error("Employee not found.");

    const previousSalary = emp.base_salary;

    // 1. Update current base salary on employees table
    const { error: updateErr } = await db
      .from("employees")
      .update({ base_salary: data.newBaseSalary })
      .eq("id", data.employeeId);
    if (updateErr)
      throw dbError(updateErr, "Could not update employee details.");

    // 2. Close any prior open salary record
    await db
      .from("employee_salary_history")
      .update({ effective_to: data.effectiveFrom })
      .eq("employee_id", data.employeeId)
      .is("effective_to", null);

    // 3. Insert new salary record into employee_salary_history
    const { error: histErr } = await db.from("employee_salary_history").insert({
      employee_id: data.employeeId,
      effective_from: data.effectiveFrom,
      effective_to: null,
      base_salary: data.newBaseSalary,
      reason: data.reason,
      revised_by: userId,
    });
    if (histErr)
      throw dbError(histErr, "Could not save employee salary history.");

    // 4. Record audit log
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "record_salary_revision",
      entityType: "employee_salary_history",
      entityId: data.employeeId,
      metadata: {
        previousSalary,
        newBaseSalary: data.newBaseSalary,
        effectiveFrom: data.effectiveFrom,
        reason: data.reason,
      },
    });

    return { ok: true as const };
  });

export const getEmployeeSalaryHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string }) => {
    if (!input?.employeeId) throw new Error("Employee ID is required.");
    return { employeeId: String(input.employeeId) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const db = await admin();

    // Verify permission: HR Admin or employee viewing self
    const isHr = await hasPermission(supabase, "salary.view");

    if (!isHr) {
      const { data: myEmp } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (!myEmp || myEmp.id !== data.employeeId) {
        throw new Error(
          "You do not have permission to view this salary history.",
        );
      }
    }

    const { data: history, error } = await db
      .from("employee_salary_history")
      .select("*")
      .eq("employee_id", data.employeeId)
      .order("effective_from", { ascending: false });

    if (error) throw dbError(error, "Could not load employee salary history.");

    return { history: history ?? [] };
  });

export const getSalaryAsOf = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; asOfDate: string }) => {
    if (!input?.employeeId) throw new Error("Employee ID is required.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.asOfDate ?? ""))) {
      throw new Error("Valid asOfDate (YYYY-MM-DD) is required.");
    }
    return {
      employeeId: String(input.employeeId),
      asOfDate: String(input.asOfDate),
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    // A salary read by HR leaves a critical row, like the statutory and base-salary list reads.
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "read_salary_as_of",
      entityType: "employee",
      entityId: data.employeeId,
      metadata: { employeeId: data.employeeId, asOfDate: data.asOfDate },
    });

    // Query salary history valid on asOfDate
    const { data: record } = await db
      .from("employee_salary_history")
      .select("base_salary, effective_from, effective_to")
      .eq("employee_id", data.employeeId)
      .lte("effective_from", data.asOfDate)
      .or(`effective_to.is.null,effective_to.gte.${data.asOfDate}`)
      .order("effective_from", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (record) {
      return { baseSalary: Number(record.base_salary) };
    }

    // Fall back to current employee base_salary
    const { data: emp } = await db
      .from("employees")
      .select("base_salary")
      .eq("id", data.employeeId)
      .maybeSingle();

    return { baseSalary: Number(emp?.base_salary ?? 0) };
  });
