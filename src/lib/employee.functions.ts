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

import { requirePermission } from "@/lib/authz.server";

async function countActiveHrAdmins(db: AdminClient): Promise<number> {
  const { data: hrRoles } = await db
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");

  const hrUserIds = Array.from(
    new Set(((hrRoles ?? []) as { user_id: string }[]).map((r) => r.user_id)),
  );
  if (hrUserIds.length === 0) return 0;

  const { data: activeEmployees } = await db
    .from("employees")
    .select("id")
    .in("user_id", hrUserIds)
    .eq("active", true);

  return (activeEmployees ?? []).length;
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
      pan?: string | null;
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
        pan: input.pan ? String(input.pan).trim().toUpperCase() : null,
        uan: input.uan ? String(input.uan).trim() : null,
        esi_number: input.esi_number ? String(input.esi_number).trim() : null,
        is_pf_eligible: input.is_pf_eligible ?? true,
        pf_capped: input.pf_capped ?? true,
        is_esi_eligible: input.is_esi_eligible ?? true,
        monthly_tds: Math.max(0, Number(input.monthly_tds ?? 0)),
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

    const payload = {
      name: data.name,
      email: data.email,
      team_id: data.team_id,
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
      monthly_tds: data.monthly_tds,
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

    if (data.id) {
      const { error } = await db
        .from("employees")
        .update(payload)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("employees").insert(payload);
      if (error) throw new Error(error.message);
    }

    return { ok: true as const };
  });

/* ----------------------------------------------------------- set employee role */

export const setEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        userId: fields.id("User ID"),
        role: z.enum(["employee", "team_lead", "manager", "hr_admin"], {
          errorMap: () => ({ message: "Invalid role." }),
        }),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await requirePermission(
      supabase,
      "roles.assign",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    // Check zero-admin guardrail if changing role away from hr_admin
    if (data.role !== "hr_admin") {
      const { data: targetRoles } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", data.userId);
      const isTargetHr = ((targetRoles ?? []) as { role: Role }[]).some(
        (r) => r.role === "hr_admin",
      );

      if (isTargetHr) {
        const activeHrCount = await countActiveHrAdmins(db);
        if (activeHrCount <= 1) {
          throw new Error(
            "Cannot remove the last active HR Admin. At least one active HR Admin is required to manage the organization.",
          );
        }
      }
    }

    const { error: delError } = await db
      .from("user_roles")
      .delete()
      .eq("user_id", data.userId);
    if (delError) throw new Error(delError.message);

    const { error: insError } = await db
      .from("user_roles")
      .insert({ user_id: data.userId, role: data.role });
    if (insError) throw new Error(insError.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: callerId,
      action: "set_employee_role",
      entityType: "user_roles",
      entityId: data.userId,
      metadata: { targetUserId: data.userId, role: data.role },
    });

    return { ok: true as const };
  });

/**
 * D6/F93: a person may hold several roles at once (`CONTEXT.md`'s
 * highest-rank-wins navigation, plus the persona switcher). `setEmployeeRole`
 * above replaces the whole role set with exactly one — it can't be used to
 * build a checkbox-style "Manager + Team Lead" assignment control, and
 * `setTeamLead` already grants `team_lead` additively rather than through
 * it. These two give the People screen a proper multi-role add/remove path.
 */
/**
 * D6: the two guardrails a role removal must pass, factored out as pure
 * logic so they're unit-testable without a database. `activeHrAdminCount`
 * is only meaningful (and only needs to be fetched by the caller) when
 * `role === "hr_admin"`.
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
        role: z.enum(["employee", "team_lead", "manager", "hr_admin"], {
          errorMap: () => ({ message: "Invalid role." }),
        }),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await requirePermission(
      supabase,
      "roles.assign",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: existing } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", data.userId)
      .eq("role", data.role)
      .maybeSingle();
    if (existing) return { ok: true as const }; // idempotent — already held

    const { error } = await db
      .from("user_roles")
      .insert({ user_id: data.userId, role: data.role });
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: callerId,
      action: "add_employee_role",
      entityType: "user_roles",
      entityId: data.userId,
      metadata: { targetUserId: data.userId, role: data.role },
    });

    return { ok: true as const };
  });

export const removeEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        userId: fields.id("User ID"),
        role: z.enum(["employee", "team_lead", "manager", "hr_admin"], {
          errorMap: () => ({ message: "Invalid role." }),
        }),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await requirePermission(
      supabase,
      "roles.assign",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: currentRoles } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", data.userId);
    const roles = ((currentRoles ?? []) as { role: Role }[]).map((r) => r.role);
    if (!roles.includes(data.role)) return { ok: true as const }; // idempotent

    const activeHrCount =
      data.role === "hr_admin" ? await countActiveHrAdmins(db) : Infinity;
    assertRoleRemovable(roles, data.role, activeHrCount);

    const { error } = await db
      .from("user_roles")
      .delete()
      .eq("user_id", data.userId)
      .eq("role", data.role);
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: callerId,
      action: "remove_employee_role",
      entityType: "user_roles",
      entityId: data.userId,
      metadata: { targetUserId: data.userId, role: data.role },
    });

    // Removing team_lead must also end any team lead assignment: otherwise
    // teams.lead_employee_id still names this person as lead.
    if (data.role === "team_lead") {
      const { data: leadEmployee } = await db
        .from("employees")
        .select("id")
        .eq("user_id", data.userId)
        .maybeSingle();
      if (leadEmployee) {
        const { data: clearedTeams, error: clearError } = await db
          .from("teams")
          .update({ lead_employee_id: null })
          .eq("lead_employee_id", leadEmployee.id)
          .select("id");
        if (clearError) throw new Error(clearError.message);
        if (clearedTeams && clearedTeams.length > 0) {
          await recordAuditLog(db, {
            actorUserId: callerId,
            action: "clear_team_lead_on_role_removal",
            entityType: "teams",
            entityId: null,
            metadata: {
              targetUserId: data.userId,
              employeeId: leadEmployee.id,
              teamIds: clearedTeams.map((t: { id: string }) => t.id),
            },
          });
        }
      }
    }

    return { ok: true as const };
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
      if (error) throw new Error(error.message);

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
    if (error) throw new Error(error.message);

    // Grant the team_lead role if they don't already hold it — additive
    // (D6: a person may hold several roles), never removing an existing
    // role the way the single-role setEmployeeRole path does. A pending
    // employee with no user_id yet has no user_roles row to grant.
    if (candidate.user_id) {
      const { data: existingRoles } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", candidate.user_id);
      const alreadyHasRole = ((existingRoles ?? []) as { role: Role }[]).some(
        (r) => r.role === "team_lead",
      );
      if (!alreadyHasRole) {
        await db
          .from("user_roles")
          .insert({ user_id: candidate.user_id, role: "team_lead" });
      }
    }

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
    if (error) throw new Error(error.message);

    // If moved off a team they led, they can no longer lead it.
    if (employeeRow.team_id && employeeRow.team_id !== data.teamId) {
      await db
        .from("teams")
        .update({ lead_employee_id: null })
        .eq("id", employeeRow.team_id)
        .eq("lead_employee_id", data.employeeId);
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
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

    if (error) throw new Error(error.message);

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

    if (error) throw new Error(error.message);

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

/* --------------------------------------------------------- offboard employee */

export const offboardEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        exitDate: fields.isoDate("Exit date"),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId: callerId } = context;
    await requirePermission(
      supabase,
      "people.offboard",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    const { data: targetEmployee } = await db
      .from("employees")
      .select("id, user_id, active, name")
      .eq("id", data.employeeId)
      .maybeSingle();

    if (!targetEmployee) throw new Error("Employee not found.");

    // Zero-admin guardrail: cannot offboard the last active HR admin
    if (targetEmployee.user_id && targetEmployee.active) {
      const { data: targetRoles } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", targetEmployee.user_id);
      const isTargetHr = ((targetRoles ?? []) as { role: Role }[]).some(
        (r) => r.role === "hr_admin",
      );

      if (isTargetHr) {
        const activeHrCount = await countActiveHrAdmins(db);
        if (activeHrCount <= 1) {
          throw new Error(
            "Cannot offboard the last active HR Admin. Promote another user to HR Admin before offboarding.",
          );
        }
      }
    }

    // Mark inactive and set exit_date
    const { error: empError } = await db
      .from("employees")
      .update({ active: false, exit_date: data.exitDate })
      .eq("id", data.employeeId);
    if (empError) throw new Error(empError.message);

    // F57/F94: the dialog promises sessions and passwords are immediately
    // terminated. `has_role()` (migration 0042) now treats this employee as
    // having no roles the instant `active=false` lands above, but that
    // doesn't stop them signing back in — Supabase Auth never consults
    // `employees`. Ban the auth user outright so a fresh sign-in is refused.
    // Best-effort: a ban failure shouldn't undo the offboarding state above,
    // but it does surface to the caller so HR knows to re-run it.
    if (targetEmployee.user_id) {
      const { error: banError } = await db.auth.admin.updateUserById(
        targetEmployee.user_id,
        { ban_duration: "876000h" },
      );
      if (banError) {
        throw new Error(
          `Employee marked inactive, but sign-in could not be revoked: ${banError.message}`,
        );
      }
    }

    const { syncRequest } = await import("@/lib/chain-flow.server");

    // Clean up leave requests:
    // 1. Pending requests
    const { data: pendingRequests } = await db
      .from("leave_requests")
      .select("id, date")
      .eq("employee_id", data.employeeId)
      .eq("status", "pending");

    for (const req of pendingRequests ?? []) {
      if (req.date > data.exitDate) {
        await db.from("leave_request_events").insert({
          request_id: req.id,
          action: "withdrawn",
          comment: "Auto-withdrawn due to employee offboarding",
        });
        await syncRequest(db, req.id, "withdrawn");
      } else {
        await db.from("leave_request_events").insert({
          request_id: req.id,
          action: "rejected",
          comment: "Auto-rejected due to employee offboarding",
        });
        await syncRequest(db, req.id, "rejected");
      }
    }

    // 2. Approved future requests after exit_date
    const { data: futureApprovedRequests } = await db
      .from("leave_requests")
      .select("id, date")
      .eq("employee_id", data.employeeId)
      .eq("status", "approved")
      .gt("date", data.exitDate);

    for (const req of futureApprovedRequests ?? []) {
      await db.from("leave_request_events").insert({
        request_id: req.id,
        action: "withdrawn",
        comment: "Auto-withdrawn due to employee offboarding",
      });
      await syncRequest(db, req.id, "withdrawn");
    }

    // 3. Clear direct attendance entries strictly after exit_date
    await db
      .from("attendance_entries")
      .delete()
      .eq("employee_id", data.employeeId)
      .gt("date", data.exitDate)
      .is("leave_request_id", null);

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
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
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
    const isHr = roles.includes("hr_admin");
    const isManager = roles.includes("manager");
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
    const isHr = roles.includes("hr_admin");
    const isManager = roles.includes("manager");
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
    if (updateErr) throw new Error(updateErr.message);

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
    if (histErr) throw new Error(histErr.message);

    // 4. Record audit log
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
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
      },
      { critical: true },
    );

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
    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = roles.includes("hr_admin");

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

    if (error) throw new Error(error.message);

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
