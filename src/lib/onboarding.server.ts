/**
 * Shared account-creation core. Both the one-by-one Onboard Users form and the
 * bulk upload go through these helpers so the rules never drift apart.
 */

import type { ChecklistResult } from "@/lib/onboarding-checklist.server";
import type { Role } from "@/lib/roles";
import { hasOrgPermission, hasPermission } from "@/lib/authz.server";
import { roleGrantsAtLeast } from "@/lib/permissions";
import { dbError } from "@/lib/server-utils.server";

export const ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];

export type OnboardScope = {
  isHr: boolean;
  /** Holds roles.assign at org scope: needed to onboard someone straight into the HR role. */
  canAssignRoles: boolean;
  isManager: boolean;
  employeeId: string | null;
  managedTeamIds: string[];
};

export type NewAccount = {
  name: string;
  email: string;
  role: Role;
  teamId: string | null;
  redirectTo: string;
  phoneNumber?: string | null;
  employeeCode?: string | null;
  baseSalary?: number | null;
  salaryEffectiveDate?: string | null;
  taxRegime?: "new" | "old" | null;
  /** Employment start date (L10). Never derived from salaryEffectiveDate. */
  joinDate: string;
  reportingManagerId?: string | null;
  skipLevelManagerId?: string | null;
  hrContactId?: string | null;
  /** Office (WP 6.8); blank uses the default office. */
  locationId?: string | null;
  /** The HR user performing the onboarding; recorded on the compensation audit row. */
  actorUserId: string;
};

/** Reads the caller's roles and managed teams with their own (RLS-scoped) client. */
export async function loadScope(
  supabase: any,
  userId: string,
): Promise<OnboardScope> {
  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw dbError(error, "Could not load user roles.");

  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  // people.edit is org-scoped (HR only). people.onboard is also held by managers
  // at "managed" scope, so a no-target hasPermission check would make managers HR.
  const isHr = await hasPermission(supabase, "people.edit");
  const isManager = roleGrantsAtLeast(
    roles,
    "manager",
    "people.onboard",
    "managed",
  );
  if (!isHr && !isManager)
    throw new Error("You are not allowed to onboard people.");

  let employeeId: string | null = null;
  let managedTeamIds: string[] = [];

  if (!isHr) {
    const { data: self } = await supabase
      .from("employees")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();
    if (!self) throw new Error("Your own employee record is missing.");
    employeeId = self.id as string;

    const { data: links } = await supabase
      .from("manager_teams")
      .select("team_id")
      .eq("manager_employee_id", employeeId);
    managedTeamIds = ((links ?? []) as { team_id: string }[]).map(
      (l) => l.team_id,
    );
  }

  const canAssignRoles = isHr
    ? await hasOrgPermission(supabase, "roles.assign")
    : false;

  return { isHr, canAssignRoles, isManager, employeeId, managedTeamIds };
}

/** Throws a user-facing message when a row falls outside the caller's scope. */
export function assertAllowed(
  scope: OnboardScope,
  role: Role,
  teamId: string | null,
) {
  // The same rule as grantRole (role-grants.ts): the HR role is given only by someone who can assign roles.
  if (role === "hr_admin" && !scope.canAssignRoles) {
    throw new Error(
      "Only people who can assign roles may onboard someone as HR.",
    );
  }
  if (scope.isHr) return;
  if (role !== "employee" && role !== "team_lead") {
    throw new Error("Managers can onboard employees and team leads only.");
  }
  if (!teamId) throw new Error("Pick one of your teams.");
  if (!scope.managedTeamIds.includes(teamId)) {
    throw new Error("You can only onboard into teams you manage.");
  }
}

/**
 * F18 (decision D4): reporting chain and HR contact are HR/Admin-only
 * fields. A manager onboarding into their own team may set themselves as
 * the new hire's reporting manager; they must never be able to set an
 * arbitrary skip-level manager or HR contact — onboardUser previously
 * passed these straight through from client input for any caller.
 */
export function sanitizeChainForScope(
  scope: OnboardScope,
  input: {
    reportingManagerId?: string | null;
    skipLevelManagerId?: string | null;
    hrContactId?: string | null;
  },
): {
  reportingManagerId: string | null;
  skipLevelManagerId: string | null;
  hrContactId: string | null;
} {
  if (scope.isHr) {
    return {
      reportingManagerId: input.reportingManagerId ?? null,
      skipLevelManagerId: input.skipLevelManagerId ?? null,
      hrContactId: input.hrContactId ?? null,
    };
  }
  // A manager may only name themselves as the reporting manager; skip-level
  // manager and HR contact are never settable by a manager.
  const requestedReportingManager = input.reportingManagerId ?? null;
  return {
    reportingManagerId:
      requestedReportingManager &&
      requestedReportingManager === scope.employeeId
        ? requestedReportingManager
        : (scope.employeeId ?? null),
    skipLevelManagerId: null,
    hrContactId: null,
  };
}

/**
 * HR-only compensation fields during onboarding. A manager cannot set
 * salary, salary effective date, or custom tax regime.
 */
export function sanitizeCompensationForScope(
  scope: OnboardScope,
  input: {
    baseSalary?: number | null;
    salaryEffectiveDate?: string | null;
    taxRegime?: "new" | "old" | null;
  },
): {
  baseSalary: number | null;
  salaryEffectiveDate: string | null;
  taxRegime: "new" | "old";
} {
  if (scope.isHr) {
    return {
      baseSalary:
        input.baseSalary !== undefined && input.baseSalary !== null
          ? Number(input.baseSalary)
          : null,
      salaryEffectiveDate: input.salaryEffectiveDate ?? null,
      taxRegime: input.taxRegime ?? "new",
    };
  }
  return {
    baseSalary: null,
    salaryEffectiveDate: null,
    taxRegime: "new",
  };
}

/** Accepts only a real YYYY-MM-DD calendar date for join_date. */
export function normalizeJoinDate(value: unknown): string {
  const trimmed = String(value ?? "").trim();
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ||
    Number.isNaN(Date.parse(trimmed))
  ) {
    throw new Error("A join date is required (YYYY-MM-DD).");
  }
  return trimmed;
}

/**
 * Removes the just-created auth user and employee row after a later step
 * fails. Best effort: the original error is what the caller sees.
 */
export async function rollbackPendingAccount(
  admin: any,
  employeeId: string,
  authUserId: string,
): Promise<void> {
  const { error: authError } = await admin.auth.admin.deleteUser(authUserId);
  if (authError)
    console.error("Rollback: could not delete auth user", authError);
  const { error: rowError } = await admin
    .from("employees")
    .delete()
    .eq("id", employeeId);
  if (rowError)
    console.error("Rollback: could not delete employee row", rowError);
}

/**
 * Creates the pending employee row, sends the first-login invitation and
 * assigns the role. Rolls the employee row back if the invite fails, and
 * rolls back both the auth user and the employee row if the role grant fails.
 */
export async function createPendingAccount(
  admin: any,
  input: NewAccount,
): Promise<string> {
  const joinDate = normalizeJoinDate(input.joinDate);

  const { data: existing } = await admin
    .from("employees")
    .select("id")
    .ilike("email", input.email)
    .maybeSingle();
  if (existing) throw new Error("Someone with that email already exists.");

  if (input.employeeCode) {
    const { data: dupCode } = await admin
      .from("employees")
      .select("id")
      .ilike("employee_code", input.employeeCode)
      .maybeSingle();
    if (dupCode) throw new Error("That employee ID is already used.");
  }

  const row: Record<string, unknown> = {
    name: input.name,
    email: input.email,
    team_id: input.teamId,
    status: "pending",
    phone_number: input.phoneNumber ?? null,
    employee_code: input.employeeCode ?? null,
    reporting_manager_id: input.reportingManagerId ?? null,
    skip_level_manager_id: input.skipLevelManagerId ?? null,
    hr_contact_id: input.hrContactId ?? null,
  };
  row["join_date"] = joinDate;
  if (input.locationId) row["location_id"] = input.locationId;
  if (input.baseSalary !== null && input.baseSalary !== undefined)
    row["base_salary"] = input.baseSalary;
  if (input.taxRegime) {
    row["tax_regime"] = input.taxRegime;
    row["tax_regime_declared_at"] = new Date().toISOString();
  }

  const { data: created, error: insertError } = await admin
    .from("employees")
    .insert(row)
    .select("id")
    .single();
  if (insertError)
    throw dbError(insertError, "Could not load employee details.");

  if (input.baseSalary !== null && input.baseSalary !== undefined) {
    const { recordAuditLog } = await import("@/lib/security");
    try {
      await recordAuditLog(
        admin,
        {
          actorUserId: input.actorUserId,
          action: "set_employee_compensation",
          entityType: "employees",
          entityId: created.id,
          metadata: {
            baseSalary: input.baseSalary,
            taxRegime: input.taxRegime ?? "new",
            effectiveDate: input.salaryEffectiveDate ?? null,
            joinDate,
          },
        },
        { critical: true },
      );
    } catch (err) {
      await admin.from("employees").delete().eq("id", created.id);
      throw err;
    }
  }

  const invite = await admin.auth.admin.inviteUserByEmail(input.email, {
    data: { name: input.name },
    redirectTo: input.redirectTo,
  });

  if (invite.error || !invite.data?.user) {
    await admin.from("employees").delete().eq("id", created.id);
    throw new Error(invite.error?.message ?? "Could not send the invitation.");
  }

  const { error: roleInsertError } = await admin
    .from("user_roles")
    .insert({ user_id: invite.data.user.id, role: input.role });
  if (roleInsertError) {
    await rollbackPendingAccount(
      admin,
      created.id as string,
      invite.data.user.id,
    );
    throw dbError(roleInsertError, "Could not save user roles.");
  }

  // The role grant and the new hire must leave an audit row; without one, undo both.
  try {
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      admin,
      {
        actorUserId: input.actorUserId,
        action: "role_granted",
        entityType: "user_roles",
        entityId: invite.data.user.id,
        // The same fields grantRole writes, so the Roles & access history can name the person.
        metadata: {
          targetUserId: invite.data.user.id,
          targetEmployeeId: created.id,
          role: input.role,
          previousRoles: [],
          roles: [input.role],
          reason: "Granted at onboarding",
          employeeId: created.id,
          userId: invite.data.user.id,
          via: "onboarding",
        },
      },
      { critical: true },
    );
    await recordAuditLog(
      admin,
      {
        actorUserId: input.actorUserId,
        action: "employee_onboarded",
        entityType: "employees",
        entityId: created.id,
        metadata: {
          name: input.name,
          teamId: input.teamId,
          role: input.role,
          joinDate,
        },
      },
      { critical: true },
    );
  } catch (err) {
    await rollbackPendingAccount(
      admin,
      created.id as string,
      invite.data.user.id,
    );
    throw err;
  }

  return created.id as string;
}

/**
 * createPendingAccount plus the new hire's onboarding checklist and probation dates (WP 6.5).
 * The hire is already complete when the checklist step runs, so a failure there never rolls the
 * hire back: it is audited and returned as `checklist.warning` for the caller to show.
 */
export async function createPendingAccountWithChecklist(
  admin: any,
  input: NewAccount,
): Promise<{ employeeId: string; checklist: ChecklistResult }> {
  const employeeId = await createPendingAccount(admin, input);
  const { createOnboardingChecklist } =
    await import("@/lib/onboarding-checklist.server");
  const checklist = await createOnboardingChecklist(admin, {
    employeeId,
    joinDate: normalizeJoinDate(input.joinDate),
    actorUserId: input.actorUserId,
  });
  return { employeeId, checklist };
}
