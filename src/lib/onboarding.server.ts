/**
 * Shared account-creation core. Both the one-by-one Onboard Users form and the
 * bulk upload go through these helpers so the rules never drift apart.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import type { ChecklistResult } from "@/lib/onboarding-checklist.server";
import type { Role } from "@/lib/roles";
import { hasOrgPermission, hasPermission } from "@/lib/authz.server";
import { escapeLike } from "@/lib/audit-log";
import { isArchivedStatus } from "@/lib/fnf";
import { isPrivilegedRole } from "@/lib/role-grants";
import { hasRole } from "@/lib/roles";
import { roleGrantsAtLeast } from "@/lib/permissions";
import { authErrorMessage, dbError } from "@/lib/user-message";

type Db = SupabaseClient<Database>;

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
  gender?: string | null;
  /** Employment start date. Never derived from salaryEffectiveDate. */
  joinDate: string;
  reportingManagerId?: string | null;
  skipLevelManagerId?: string | null;
  hrContactId?: string | null;
  /** Office; blank uses the default office. */
  locationId?: string | null;
  /** The HR user performing the onboarding; recorded on the compensation audit row. */
  actorUserId: string;
};

/** Reads the caller's roles and managed teams with their own (RLS-scoped) client. */
export async function loadScope(
  supabase: Db,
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
    const { data: self, error: selfErr } = await supabase
      .from("employees")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();
    if (selfErr) throw dbError(selfErr, "Could not load employee details.");
    if (!self) throw new Error("Your own employee record is missing.");
    employeeId = self.id as string;

    const { data: links, error: linksErr } = await supabase
      .from("manager_teams")
      .select("team_id")
      .eq("manager_employee_id", employeeId);
    if (linksErr)
      throw dbError(linksErr, "Could not load the manager's teams.");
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
 * Reporting chain and HR contact are HR/Admin-only fields. A manager onboarding into their own
 * team may set themselves as the new hire's reporting manager, never an arbitrary skip-level
 * manager or HR contact.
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
  admin: Db,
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

  const { data: existing, error: existingErr } = await admin
    .from("employees")
    .select("id, offboarding_status")
    .ilike("email", escapeLike(input.email))
    .maybeSingle();
  if (existingErr)
    throw dbError(existingErr, "Could not check for an existing employee.");
  if (existing && isArchivedStatus(existing.offboarding_status))
    throw new Error(
      "This person is a former employee. Use Rehire on their existing record instead of onboarding them again.",
    );
  if (existing) throw new Error("Someone with that email already exists.");

  if (input.employeeCode) {
    const { data: dupCode, error: dupErr } = await admin
      .from("employees")
      .select("id")
      .ilike("employee_code", escapeLike(input.employeeCode))
      .maybeSingle();
    if (dupErr) throw dbError(dupErr, "Could not check the employee ID.");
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
  if (input.gender) row["gender"] = input.gender;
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
      const { error: cleanupErr } = await admin
        .from("employees")
        .delete()
        .eq("id", created.id);
      if (cleanupErr)
        console.error("Rollback: could not delete employee row", cleanupErr);
      throw err;
    }
  }

  const invite = await admin.auth.admin.inviteUserByEmail(input.email, {
    data: { name: input.name },
    redirectTo: input.redirectTo,
  });

  if (invite.error || !invite.data?.user) {
    const { error: cleanupErr } = await admin
      .from("employees")
      .delete()
      .eq("id", created.id);
    if (cleanupErr)
      console.error("Rollback: could not delete employee row", cleanupErr);
    const msg = invite.error
      ? authErrorMessage(
          invite.error.message,
          (invite.error as { code?: string | null }).code,
        )
      : undefined;
    throw new Error(msg ?? "Could not send the invitation.");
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
 * createPendingAccount plus the new hire's onboarding checklist and probation dates.
 * The hire is already complete when the checklist step runs, so a failure there never rolls the
 * hire back: it is audited and returned as `checklist.warning` for the caller to show.
 */
export async function createPendingAccountWithChecklist(
  admin: Db,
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

/** Migration 0130 adds employees.service_start_date. Before it, rehire is refused with this. */
export const REHIRE_NEEDS_MIGRATION =
  "Rehire cannot be saved until the database update for it (migration 0130) is applied. Ask your administrator to apply it.";
export const REHIRE_NOT_FORMER =
  "Only a former employee whose Full & Final Settlement is finalised can be rehired.";
export const REHIRE_ANONYMISED =
  "This former employee's record has been anonymised, so it can't be rehired. Onboard them as a new employee instead.";
const REHIRE_DELETED =
  "This employee record has been deleted, so it can't be rehired.";

/** Long auth ban used when a former employee's sign-in is closed (matches expireAlumniAccess). */
const SIGN_IN_BAN = "876000h";

function formatDisplayDate(iso: string): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)} ${months[Number(m) - 1] ?? m} ${y}`;
}

/**
 * The date the current period of service started: the Rehire date when there is one, otherwise
 * the original join date. Gratuity and tenure for the current stint should count from here, while
 * join_date keeps the first day the person ever joined.
 */
export function currentServiceStartDate(employee: {
  join_date?: string | null;
  service_start_date?: string | null;
}): string | null {
  return employee.service_start_date || employee.join_date || null;
}

type RehireInput = {
  employeeId: string;
  /** First day of the new period of service, YYYY-MM-DD (IST calendar date). */
  serviceStartDate: string;
  reason?: string | null;
  /** The HR user doing the rehire, from the session. */
  actorUserId: string;
};

type CriticalAudit = (
  db: Db,
  entry: {
    actorUserId: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata: Record<string, unknown>;
  },
) => Promise<void>;

async function defaultRehireAudit(
  db: Db,
  entry: Parameters<CriticalAudit>[1],
): Promise<void> {
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, entry);
}

type SeedRehireBalances = (
  db: Db,
  employeeId: string,
  serviceStartDate: string,
) => Promise<unknown>;

async function defaultSeedRehireBalances(
  db: Db,
  employeeId: string,
  serviceStartDate: string,
): Promise<unknown> {
  const { resetLeaveBalancesForRehire } =
    await import("@/lib/leave-balance.server");
  return resetLeaveBalancesForRehire(db, employeeId, serviceStartDate);
}

/**
 * Rehire: brings a former employee back on their original record. All history
 * (payslips, settlement, attendance, letters) stays on the same employee id, so the unique email
 * index is never in the way. join_date keeps the first joining date; the new period of service
 * starts at service_start_date (migration 0130).
 *
 * Steps: restore sign-in (lifting the ban is safe to repeat), then move the row back to active
 * only if it is still archived, then write the critical audit row. If the row update or the audit
 * fails, the row is put back and the ban restored, so nothing is left half done.
 */
export async function rehireFormerEmployee(
  db: any,
  input: RehireInput,
  audit: CriticalAudit = defaultRehireAudit,
  seedBalances: SeedRehireBalances = defaultSeedRehireBalances,
): Promise<{ ok: true; serviceStartDate: string; needsInvite: boolean }> {
  if (!input.actorUserId) throw new Error("Sign in to rehire someone.");
  const trimmed = String(input.serviceStartDate ?? "").trim();
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ||
    Number.isNaN(Date.parse(trimmed))
  ) {
    throw new Error("A new service start date is required (YYYY-MM-DD).");
  }
  const serviceStartDate = trimmed;
  const reason = input.reason ? String(input.reason).trim() || null : null;

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", input.employeeId)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  if (!employee) throw new Error("Employee not found.");

  // Wave 6 privacy may add anonymised_at; the check is skipped when the column does not exist.
  if (employee.anonymised_at || employee.anonymized_at)
    throw new Error(REHIRE_ANONYMISED);
  if (employee.deleted_at) throw new Error(REHIRE_DELETED);
  if (!isArchivedStatus(employee.offboarding_status))
    throw new Error(REHIRE_NOT_FORMER);
  // select("*") returns every column, so a missing key means migration 0130 is not applied.
  if (!("service_start_date" in employee))
    throw new Error(REHIRE_NEEDS_MIGRATION);

  const previousExit: string | null =
    employee.exit_date ?? employee.last_working_day ?? null;
  if (previousExit && serviceStartDate <= previousExit) {
    throw new Error(
      `The new service start date must be after their last working day (${formatDisplayDate(previousExit)}).`,
    );
  }

  const previousRow: Record<string, unknown> = {
    offboarding_status: employee.offboarding_status,
    active: employee.active,
    exit_date: employee.exit_date ?? null,
    last_working_day: employee.last_working_day ?? null,
    resignation_date: employee.resignation_date ?? null,
    exit_reason: employee.exit_reason ?? null,
    alumni_access_until: employee.alumni_access_until ?? null,
    service_start_date: employee.service_start_date ?? null,
  };
  const update: Record<string, unknown> = {
    offboarding_status: "active",
    active: true,
    exit_date: null,
    last_working_day: null,
    resignation_date: null,
    exit_reason: null,
    alumni_access_until: null,
    service_start_date: serviceStartDate,
  };
  if ("rehired_at" in employee) {
    previousRow["rehired_at"] = employee.rehired_at ?? null;
    update["rehired_at"] = new Date().toISOString();
  }
  if ("is_archived" in employee && employee.is_archived) {
    previousRow["is_archived"] = employee.is_archived;
    update["is_archived"] = false;
  }

  const userId: string | null = employee.user_id ?? null;
  // An alumni login is still open; only settled_and_archived rows were banned by the sweep.
  const wasBanned = employee.offboarding_status === "settled_and_archived";
  const rebanIfNeeded = async () => {
    if (!userId || !wasBanned) return;
    const { error } = await db.auth.admin.updateUserById(userId, {
      ban_duration: SIGN_IN_BAN,
    });
    if (error) console.error("Rehire rollback: could not restore ban", error);
  };

  if (userId) {
    const { error: unbanErr } = await db.auth.admin.updateUserById(userId, {
      ban_duration: "none",
    });
    if (unbanErr)
      throw new Error(
        "Could not restore this person's sign-in, so nothing was changed. Try again.",
      );
  }

  const { data: moved, error: updErr } = await db
    .from("employees")
    .update(update)
    .eq("id", input.employeeId)
    .eq("offboarding_status", employee.offboarding_status)
    .select("id");
  if (updErr || !moved || moved.length === 0) {
    await rebanIfNeeded();
    if (updErr) throw dbError(updErr, "Could not update employee details.");
    throw new Error(
      "This record changed while you were rehiring. Refresh the page and try again.",
    );
  }

  try {
    await audit(db, {
      actorUserId: input.actorUserId,
      action: "employee_rehired",
      entityType: "employees",
      entityId: input.employeeId,
      metadata: {
        employeeId: input.employeeId,
        employeeName: employee.name ?? null,
        serviceStartDate,
        originalJoinDate: employee.join_date ?? null,
        previousServiceStartDate: employee.service_start_date ?? null,
        previousExitDate: previousExit,
        previousResignationDate: employee.resignation_date ?? null,
        previousExitReason: employee.exit_reason ?? null,
        previousOffboardingStatus: employee.offboarding_status,
        signInRestored: Boolean(userId),
        reason,
      },
    });
  } catch (err) {
    const { error: revertErr } = await db
      .from("employees")
      .update(previousRow)
      .eq("id", input.employeeId);
    if (revertErr)
      console.error("Rehire rollback: could not revert", revertErr);
    await rebanIfNeeded();
    throw err;
  }

  // Leave balances start fresh for the current year, pro-rated from the new service start like a
  // new joiner. Not fatal: the rehire is already done and audited; HR can adjust balances by hand.
  try {
    await seedBalances(db, input.employeeId, serviceStartDate);
  } catch (err) {
    console.error("Rehire: could not reset leave balances", err);
  }

  return {
    ok: true,
    serviceStartDate,
    needsInvite: !userId || employee.status === "pending",
  };
}

export const EMAIL_IN_USE_MESSAGE = "Someone else already uses this email.";
export const ADMIN_EMAIL_MESSAGE =
  "Only an Admin can change an Admin's sign-in email.";

/** What happened to sign-in after the address changed, so HR can be told. */
export type SignInResult = {
  link: "invite" | "reset" | "failed" | "none";
  signedOut: boolean;
};

const alreadyRegistered = (error: { message: string; code?: string }) =>
  error.code === "email_exists" || /already.*registered/i.test(error.message);

/** The address a person really signs in with, which can differ from their record. */
export async function signInEmailOf(
  db: any,
  userId: string,
): Promise<string | null> {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error) throw dbError(error, "Could not check the sign-in email.");
  return data?.user?.email ?? null;
}

/**
 * Ends every session by setting a password nobody knows, then mails a way back in: the invitation
 * for someone yet to sign in, otherwise a link to set a new password.
 */
export async function endSessionsAndSendLink(
  db: any,
  person: {
    userId: string;
    email: string;
    name: string;
    pending: boolean;
    redirectTo?: string | undefined;
  },
): Promise<SignInResult> {
  const { error: passwordError } = await db.auth.admin.updateUserById(
    person.userId,
    { password: `${crypto.randomUUID()}Aa1!` },
  );
  if (passwordError)
    console.error("Could not end the old sign-in", passwordError.message);
  const signedOut = !passwordError;
  const redirect = person.redirectTo ? { redirectTo: person.redirectTo } : {};

  if (person.pending) {
    const { error } = await db.auth.admin.inviteUserByEmail(person.email, {
      data: { name: person.name },
      ...redirect,
    });
    if (!error) return { link: "invite", signedOut };
    if (!alreadyRegistered(error)) {
      console.error("Could not resend the invitation", error.message);
      return { link: "failed", signedOut };
    }
  }
  const { error } = await db.auth.resetPasswordForEmail(person.email, redirect);
  if (error) console.error("Could not send the password link", error.message);
  return { link: error ? "failed" : "reset", signedOut };
}

/**
 * Whether another sign-in already has this address. The service answers a clash with a plain
 * failure, and offers no lookup by email, so the accounts are read a page at a time.
 */
async function signInHasEmail(db: any, email: string): Promise<boolean> {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error || !data?.users?.length) return false;
    if (data.users.some((u: any) => u.email?.toLowerCase() === email))
      return true;
  }
}

/**
 * Changes a person's sign-in email and their record together. Sign-in goes first; if the record
 * then can't be saved, sign-in is put back. Once both are saved the account is signed out
 * everywhere and a link goes to the new address.
 */
export async function changeSignInEmail(
  db: any,
  input: {
    employee: {
      id: string;
      name: string;
      email: string;
      user_id: string | null;
      status: string | null;
    };
    newEmail: string;
    redirectTo?: string | undefined;
  },
  checks: {
    /** Throws unless the caller may change roles. Asked only for an HR target. */
    requireRoleChangePermission: () => Promise<void>;
    /** Throws unless the caller is an Admin. Asked only for an Admin target. */
    requireAdmin: () => Promise<void>;
    requireTwoStep: () => Promise<unknown>;
  },
  writeRecord: () => Promise<void>,
): Promise<SignInResult> {
  const { employee, newEmail } = input;
  const { data: taken, error: takenErr } = await db
    .from("employees")
    .select("id")
    .ilike("email", escapeLike(newEmail))
    .neq("id", employee.id)
    .limit(1);
  if (takenErr)
    throw dbError(takenErr, "Could not check for an existing employee.");
  if (taken?.length) throw new Error(EMAIL_IN_USE_MESSAGE);

  const userId = employee.user_id;
  if (userId) {
    const { data: rows, error: rolesErr } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    if (rolesErr) throw dbError(rolesErr, "Could not load user roles.");
    const roles = ((rows ?? []) as { role: Role }[]).map((r) => r.role);
    if (hasRole(roles, "admin")) await checks.requireAdmin();
    else if (roles.some(isPrivilegedRole))
      await checks.requireRoleChangePermission();
  }
  await checks.requireTwoStep();

  const previous = userId
    ? ((await signInEmailOf(db, userId)) ?? employee.email)
    : employee.email;
  const pending = employee.status === "pending";
  const setSignIn = async (email: string) => {
    if (!userId) return null;
    const { error } = await db.auth.admin.updateUserById(userId, {
      email,
      ...(pending ? {} : { email_confirm: true }),
    });
    return error;
  };

  const refused = await setSignIn(newEmail);
  if (refused)
    throw new Error(
      alreadyRegistered(refused) || (await signInHasEmail(db, newEmail))
        ? EMAIL_IN_USE_MESSAGE
        : (authErrorMessage(refused.message, refused.code) ??
            "Could not change the sign-in email, so nothing was saved."),
    );
  try {
    await writeRecord();
  } catch (err) {
    const undoFailed = await setSignIn(previous);
    if (undoFailed) {
      console.error("Could not restore the sign-in email", undoFailed.message);
      throw new Error(
        `The record was not saved, and sign-in now uses ${newEmail} instead of ${previous}. Save again to finish the change.`,
      );
    }
    const why = err instanceof Error ? ` ${err.message}` : "";
    throw new Error(
      `Nothing was changed; the sign-in email is still ${previous}.${why}`,
    );
  }

  if (!userId) return { link: "none", signedOut: true };
  return endSessionsAndSendLink(db, {
    userId,
    email: newEmail,
    name: employee.name,
    pending,
    redirectTo: input.redirectTo,
  });
}
