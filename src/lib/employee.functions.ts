import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import type { Role } from "@/lib/roles";
import type { Database } from "@/integrations/supabase/types";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

import {
  hasPermission,
  requireOrgPermission,
  requirePermission,
} from "@/lib/authz.server";
import { roleGrantsAtLeast } from "@/lib/permissions";
import { authErrorMessage, dbError } from "@/lib/user-message";
import { escapeLike } from "@/lib/audit-log";
import {
  ADMIN_ONLY_REASON,
  canChangeRole,
  isPrivilegedRole,
} from "@/lib/role-grants";
import { GENDERS } from "@/lib/bulk-employees";
import { isArchivedStatus, round2 } from "@/lib/fnf";
import {
  computePayslip,
  dayCount,
  resolveSalarySubPeriods,
} from "@/lib/payroll";

// Same PAN shape tax-declarations.ts checks for a landlord PAN (it is written inline there and
// not exported, so it is repeated here).
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_NUMBER_PATTERN = /^[0-9]{9,18}$/;

export const PAN_MESSAGE = "PAN must look like ABCDE1234F.";
export const IFSC_MESSAGE =
  "IFSC must be 11 characters: 4 letters, a zero, then 6 letters or digits (for example HDFC0001234).";
export const ACCOUNT_NUMBER_MESSAGE =
  "Account number must be 9 to 18 digits, with no spaces or letters.";
export const ARCHIVED_EMPLOYEE_MESSAGE =
  "This is a former employee, so their details can't be edited.";

type StatutoryErrors = Partial<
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

export type SaveEmployeeInput = {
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
  /** Where a re-sent invitation lands. Used only when a pending person's email changes. */
  redirect_to?: string | undefined;
  /** The new address typed again, asked of someone changing their own sign-in email. */
  confirm_email?: string | undefined;
};

/** A typo in your own address, or an Admin's, can leave nobody able to put it right. */
const EMAIL_MISMATCH_MESSAGE = "The two email addresses don't match.";
const typedTwice = (email: string, again: string | undefined) =>
  again?.trim().toLowerCase() === email;

/** Undefined when not sent; a blank or null value is written as null. */
function optionalText(
  value: string | null | undefined,
  transform: (s: string) => string = (s) => s.trim(),
): string | null | undefined {
  if (value === undefined) return undefined;
  return value ? transform(String(value)) : null;
}

/**
 * Checks a save request and normalises it. A field that was not sent stays undefined, so an edit
 * leaves it alone. Blank classification, tax regime and pay frequency count as not sent.
 */
export function parseSaveEmployeeInput(input: SaveEmployeeInput) {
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

  const gender = String(input?.gender ?? "")
    .trim()
    .toLowerCase();
  if (gender && !(GENDERS as readonly string[]).includes(gender))
    throw new Error("Pick a gender from the list, or leave it blank.");

  const allowedClassifications = [
    "full_time",
    "part_time",
    "contractor",
    "intern",
    "hourly",
  ];
  const classification =
    String(input?.classification ?? "")
      .trim()
      .toLowerCase() || undefined;
  if (
    classification !== undefined &&
    !allowedClassifications.includes(classification)
  ) {
    throw new Error(
      `Invalid classification. Must be one of: ${allowedClassifications.join(", ")}`,
    );
  }

  const taxRegime =
    String(input?.tax_regime ?? "")
      .trim()
      .toLowerCase() || undefined;
  if (taxRegime !== undefined && !["new", "old"].includes(taxRegime)) {
    throw new Error("Tax regime must be either 'new' or 'old'.");
  }

  const payFrequency =
    String(input?.pay_frequency ?? "")
      .trim()
      .toLowerCase() || undefined;

  return {
    id: input.id ? String(input.id) : undefined,
    name,
    email,
    team_id: optionalText(input.team_id, (s) => s),
    join_date: input.join_date,
    phone_number: optionalText(input.phone_number),
    employee_code: optionalText(input.employee_code),
    reporting_manager_id: optionalText(input.reporting_manager_id, (s) => s),
    skip_level_manager_id: optionalText(input.skip_level_manager_id, (s) => s),
    hr_contact_id: optionalText(input.hr_contact_id, (s) => s),
    location_id: optionalText(input.location_id, (s) => s),
    pan: optionalText(input.pan, (s) => s.trim().toUpperCase()),
    uan: optionalText(input.uan),
    esi_number: optionalText(input.esi_number),
    is_pf_eligible:
      typeof input.is_pf_eligible === "boolean"
        ? input.is_pf_eligible
        : undefined,
    pf_capped:
      typeof input.pf_capped === "boolean" ? input.pf_capped : undefined,
    is_esi_eligible:
      typeof input.is_esi_eligible === "boolean"
        ? input.is_esi_eligible
        : undefined,
    monthly_tds:
      input.monthly_tds === undefined || input.monthly_tds === null
        ? undefined
        : Math.max(0, Number(input.monthly_tds)),
    bank_name: optionalText(input.bank_name),
    bank_account_number: optionalText(input.bank_account_number),
    bank_ifsc: optionalText(input.bank_ifsc, (s) => s.trim().toUpperCase()),
    bank_account_holder_name: optionalText(input.bank_account_holder_name),
    dob: optionalText(input.dob),
    gender: optionalText(input.gender, (s) => s.trim().toLowerCase()),
    emergency_contact_name: optionalText(input.emergency_contact_name),
    emergency_contact_phone: optionalText(input.emergency_contact_phone),
    current_address: optionalText(input.current_address),
    permanent_address: optionalText(input.permanent_address),
    classification,
    pay_frequency: payFrequency,
    tax_regime: taxRegime,
    redirect_to: input.redirect_to ? String(input.redirect_to) : undefined,
    confirm_email: input.confirm_email
      ? String(input.confirm_email)
      : undefined,
  };
}

export type ParsedSaveEmployee = ReturnType<typeof parseSaveEmployeeInput>;

/** The columns a save can write. Each is undefined when the request did not send it. */
function saveColumns(data: ParsedSaveEmployee) {
  return {
    name: data.name,
    email: data.email,
    team_id: data.team_id,
    join_date: data.join_date,
    phone_number: data.phone_number,
    employee_code: data.employee_code,
    reporting_manager_id: data.reporting_manager_id,
    skip_level_manager_id: data.skip_level_manager_id,
    hr_contact_id: data.hr_contact_id,
    ...(data.location_id ? { location_id: data.location_id } : {}),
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
}

type SaveColumns = ReturnType<typeof saveColumns>;

/** The columns a save writes. Name, email and join date are always there; the rest only when sent. */
type SaveWrite = Pick<SaveColumns, "name" | "email" | "join_date"> & {
  [K in Exclude<keyof SaveColumns, "name" | "email" | "join_date">]?: Exclude<
    SaveColumns[K],
    undefined
  >;
};

/**
 * The columns a save writes. An edit writes only the fields that were sent, and a blank PAN or
 * bank value never overwrites a stored one. A create fills in defaults for what was not sent.
 */
export function employeeSavePayload(data: ParsedSaveEmployee): SaveWrite {
  const sent = saveColumns(data);

  if (data.id) {
    return Object.fromEntries(
      Object.entries(withoutBlankStatutory(sent)).filter(
        ([, value]) => value !== undefined,
      ),
    ) as SaveWrite;
  }

  const created = {
    ...sent,
    is_pf_eligible: data.is_pf_eligible ?? true,
    pf_capped: data.pf_capped ?? true,
    is_esi_eligible: data.is_esi_eligible ?? true,
    monthly_tds: data.monthly_tds ?? 0,
    classification: data.classification ?? "full_time",
    pay_frequency: data.pay_frequency ?? "monthly",
    tax_regime: data.tax_regime ?? "new",
  };
  return Object.fromEntries(
    Object.entries(created).map(([key, value]) => [
      key,
      value === undefined ? null : value,
    ]),
  ) as SaveWrite;
}

export const saveEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SaveEmployeeInput) => parseSaveEmployeeInput(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "people.edit",
      "Only HR Admins can perform this action.",
    );
    const db = await admin();

    // Only an HR edit changes an employee's location, and only to an active one.
    if (data.location_id) {
      const { data: loc, error: locErr } = await db
        .from("locations")
        .select("id, active")
        .eq("id", data.location_id)
        .maybeSingle();
      if (locErr) throw dbError(locErr, "Could not load locations.");
      if (!loc) throw new Error("Location not found.");
      if (!loc.active) throw new Error("That location is inactive.");
    }

    const fullPayload = employeeSavePayload(data);

    // PAN, monthly TDS and bank fields need salary.edit: without it they are dropped;
    // with it, PAN and TDS write immediately and bank changes wait for a second approver.
    const canEditSalary = await hasPermission(supabase, "salary.edit");
    const bank = await import("@/lib/bank-detail-change.server");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    let bankChange: "none" | "pending" | "unavailable" = "none";
    let ignoredFields: string[] = [];
    let signIn: {
      link: "invite" | "reset" | "failed" | "none";
      signedOut: boolean;
    } | null = null;

    if (data.id) {
      // Which fields changed is recorded by name only: the master record holds bank, PAN and pay
      // details that must not be copied into the audit trail.
      const { data: before, error: beforeError } = await db
        .from("employees")
        .select(
          [
            ...Object.keys(fullPayload),
            "user_id",
            "status",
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
      const employeeId = data.id;
      const writeRecord = async () => {
        const { error } = await db
          .from("employees")
          .update(payload)
          .eq("id", employeeId);
        if (error) throw dbError(error, "Could not update employee details.");
      };
      const oldEmail = String(previous["email"] ?? "");
      const targetUserId = (previous["user_id"] as string | null) ?? null;
      const onboarding = await import("@/lib/onboarding.server");
      let emailChanged = oldEmail.toLowerCase() !== data.email;
      let signInEmail = oldEmail;
      if (targetUserId)
        try {
          signInEmail =
            (await onboarding.signInEmailOf(db, targetUserId)) ?? oldEmail;
        } catch (unreadable) {
          // With the address left as it was, the other details can still be saved.
          if (emailChanged) throw unreadable;
        }
      // Sign-in can lag behind a record corrected earlier. Saving repairs it, except that an
      // Admin's sign-in is left for an Admin, so HR can still edit their other details.
      if (!emailChanged && signInEmail.toLowerCase() !== data.email)
        emailChanged =
          (await isAdminAccount(supabase, userId)) ||
          !(await isAdminAccount(supabase, targetUserId!));
      if (
        emailChanged &&
        targetUserId === userId &&
        !typedTwice(data.email, data.confirm_email)
      )
        throw new Error(EMAIL_MISMATCH_MESSAGE);
      if (emailChanged) {
        const { sanitizeRedirectUrl } = await import("@/lib/security");
        signIn = await onboarding.changeSignInEmail(
          db,
          {
            employee: {
              id: employeeId,
              name: data.name,
              email: oldEmail,
              user_id: targetUserId,
              status: (previous["status"] as string | null) ?? null,
            },
            newEmail: data.email,
            redirectTo: data.redirect_to
              ? sanitizeRedirectUrl(data.redirect_to)
              : undefined,
          },
          await signInChecks(context),
          writeRecord,
        );
      } else await writeRecord();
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
          ...(emailChanged
            ? {
                signInEmail: { from: signInEmail, to: data.email, ...signIn },
              }
            : {}),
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

    return { ok: true as const, bankChange, ignoredFields, signIn };
  });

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
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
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

/**
 * Role changes from the People screen and onboarding follow-ups. Every one goes through the audited
 * core in role-grants.server.ts (`grantRole`, `revokeRole`), the same code the Roles & access screen
 * uses, so the rules are the same everywhere: only an Admin gives or removes Admin, changing HR or
 * Admin needs `roles.assign` and a written reason, nobody revokes their own Admin role, the last active Admin stays, and each change writes a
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
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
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

    // Checked before the grant, so a refusal leaves every role as it was.
    if (
      others.includes("admin") &&
      !canChangeRole({
        actorPermissions: actor.permissions,
        actorIsAdmin: actor.isAdmin,
        targetRole: "admin",
      })
    )
      throw new core.RoleChangeError(ADMIN_ONLY_REASON, "forbidden");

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
 * A person may hold several roles at once (highest-rank-wins navigation plus persona switcher).
 * `setEmployeeRole` replaces the role set with one role; these add/remove a single role.
 */
/**
 * Guardrail a role removal must pass before the core rules (factored out for unit tests).
 * A person's only role cannot be removed. `activeHrAdminCount` is kept for compatibility;
 * the core treats the last active HR holder as a warning (role-grants.ts), so callers pass Infinity.
 */
export function assertRoleRemovable(
  currentRoles: Role[],
  role: Role,
  activeHrAdminCount: number,
): void {
  if (!currentRoles.includes(role)) return;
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
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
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
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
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

/**
 * RLS view/edit rights follow `teams.lead_employee_id` alone, so appointing a lead
 * must run server-side with membership validation, role grant, audit, and notice.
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

    const { data: team, error: teamErr } = await db
      .from("teams")
      .select("id, name, lead_employee_id")
      .eq("id", data.teamId)
      .maybeSingle();
    if (teamErr) throw dbError(teamErr, "Could not load teams.");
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

    const { data: candidate, error: candidateErr } = await db
      .from("employees")
      .select("id, user_id, name, team_id, active")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (candidateErr)
      throw dbError(candidateErr, "Could not load employee details.");
    if (!candidate) throw new Error("Employee not found.");
    if (!candidate.active) {
      throw new Error("Cannot appoint an inactive employee as team lead.");
    }
    // A Team Lead must be a member of the team they lead.
    if (candidate.team_id !== data.teamId) {
      throw new Error(
        `${candidate.name} is not a member of ${team.name}. Add them to the team first.`,
      );
    }

    // Grant team_lead additively before changing team rows so a refusal leaves the team intact.
    // Pending employees without a user_id have no user_roles row to grant yet.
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
    const { data: otherLeadTeams, error: otherLeadTeamsErr } = await db
      .from("teams")
      .select("id")
      .eq("lead_employee_id", data.employeeId)
      .neq("id", data.teamId);
    if (otherLeadTeamsErr)
      throw dbError(otherLeadTeamsErr, "Could not load teams.");
    if (otherLeadTeams && otherLeadTeams.length > 0) {
      const { error: clearLeadErr } = await db
        .from("teams")
        .update({ lead_employee_id: null })
        .in(
          "id",
          otherLeadTeams.map((t) => t.id),
        );
      if (clearLeadErr) throw dbError(clearLeadErr, "Could not update teams.");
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
        clearedFromTeams: (otherLeadTeams ?? []).map((t) => t.id),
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

/** Team assignment is HR/Admin only (never direct browser updates to employees.team_id). */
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

    const { data: employeeRow, error: employeeRowErr } = await db
      .from("employees")
      .select("id, team_id")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (employeeRowErr)
      throw dbError(employeeRowErr, "Could not load employee details.");
    if (!employeeRow) throw new Error("Employee not found.");

    if (data.teamId) {
      const { data: team, error: teamErr } = await db
        .from("teams")
        .select("id")
        .eq("id", data.teamId)
        .maybeSingle();
      if (teamErr) throw dbError(teamErr, "Could not load teams.");
      if (!team) throw new Error("Team not found.");
    }

    const { error } = await db
      .from("employees")
      .update({ team_id: data.teamId })
      .eq("id", data.employeeId);
    if (error) throw dbError(error, "Could not update employee details.");

    // If moved off a team they led, they can no longer lead it.
    if (employeeRow.team_id && employeeRow.team_id !== data.teamId) {
      const { error: clearOldLeadErr } = await db
        .from("teams")
        .update({ lead_employee_id: null })
        .eq("id", employeeRow.team_id)
        .eq("lead_employee_id", data.employeeId);
      if (clearOldLeadErr)
        throw dbError(clearOldLeadErr, "Could not update teams.");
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

    const { data: existing, error: existingErr } = await db
      .from("teams")
      .select("id")
      .ilike("name", escapeLike(trimmedName))
      .maybeSingle();
    if (existingErr) throw dbError(existingErr, "Could not load teams.");

    if (existing) {
      throw new Error(`A team named "${trimmedName}" already exists.`);
    }

    const { data: newTeam, error } = await db
      .from("teams")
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

    const { data: team, error: teamErr } = await db
      .from("teams")
      .select("id, name, department")
      .eq("id", data.teamId)
      .maybeSingle();
    if (teamErr) throw dbError(teamErr, "Could not load teams.");

    if (!team) throw new Error("Team not found.");

    const newDept = data.department?.trim() || null;
    const { error } = await db
      .from("teams")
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

/**
 * PAN / UAN / ESI / monthly TDS are revoked from the `authenticated` role at the
 * column level, so they can only be read here. Every read is persisted to
 * public.audit_logs.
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
        "id, gender, pan, uan, esi_number, monthly_tds, bank_name, bank_account_number, bank_ifsc, bank_account_holder_name",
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
          "gender",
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
      gender: string | null;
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

async function isAdminAccount(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) throw dbError(error, "Could not check your access.");
  return data === true;
}

/** The permission checks a change of someone's sign-in needs, for the signed-in caller. */
async function signInChecks(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims?: unknown;
}) {
  const { requireTwoStepSession } = await import("@/lib/mfa.server");
  const { ADMIN_EMAIL_MESSAGE } = await import("@/lib/onboarding.server");
  return {
    requireRoleChangePermission: () =>
      requireOrgPermission(
        context.supabase,
        "roles.assign",
        "Only people who can assign roles may change the sign-in of an HR user.",
      ),
    requireAdmin: async () => {
      if (!(await isAdminAccount(context.supabase, context.userId)))
        throw new Error(ADMIN_EMAIL_MESSAGE);
    },
    requireTwoStep: () => requireTwoStepSession(context as never),
  };
}

async function loadSignInTarget(employeeId: string) {
  const db = await admin();
  const { data, error } = await db
    .from("employees")
    .select(
      "id, name, email, user_id, status, is_archived, deleted_at, offboarding_status",
    )
    .eq("id", employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  if (!data) throw new Error("Employee not found.");
  if (isEmployeeArchived(data)) throw new Error(ARCHIVED_EMPLOYEE_MESSAGE);
  return { db, employee: data };
}

/** The address HR is about to replace, shown before saving. */
export const getSignInEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ employeeId: fields.id("Employee ID") })))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "people.edit",
      "Only HR Admins can perform this action.",
    );
    const { db, employee } = await loadSignInTarget(data.employeeId);
    const { signInEmailOf } = await import("@/lib/onboarding.server");
    return {
      email: employee.user_id
        ? await signInEmailOf(db, employee.user_id)
        : null,
    };
  });

/** Signs the person out everywhere and sends the link again, when the first try failed. */
export const sendSignInLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        redirect_to: z.string().optional(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { db, employee } = await loadSignInTarget(data.employeeId);
    if (!employee.user_id)
      throw new Error("This person has no sign-in yet. Use Resend invite.");
    const checks = await signInChecks(context);
    if (await isAdminAccount(supabase, employee.user_id))
      await checks.requireAdmin();
    else {
      await requirePermission(
        supabase,
        "people.edit",
        "Only HR Admins can perform this action.",
      );
      const { data: rows, error } = await db
        .from("user_roles")
        .select("role")
        .eq("user_id", employee.user_id);
      if (error) throw dbError(error, "Could not load user roles.");
      if ((rows ?? []).some((r) => isPrivilegedRole(r.role as Role)))
        await checks.requireRoleChangePermission();
    }
    await checks.requireTwoStep();

    const onboarding = await import("@/lib/onboarding.server");
    const { sanitizeRedirectUrl } = await import("@/lib/security");
    const result = await onboarding.endSessionsAndSendLink(db, {
      userId: employee.user_id,
      email:
        (await onboarding.signInEmailOf(db, employee.user_id)) ??
        employee.email,
      name: employee.name,
      pending: employee.status === "pending",
      redirectTo: data.redirect_to
        ? sanitizeRedirectUrl(data.redirect_to)
        : undefined,
    });
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "sign_in_link_sent",
      entityType: "employees",
      entityId: employee.id,
      metadata: { employeeId: employee.id, ...result },
    });
    return result;
  });

/** Admins can't open the HR edit form, so this is how an Admin corrects an Admin's address. */
export const changeAdminSignInEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        email: z
          .string()
          .trim()
          .toLowerCase()
          .email("A valid email is required."),
        confirm_email: z.string().optional(),
        reason: z
          .string()
          .trim()
          .min(5, "Give a reason of 5 to 500 characters.")
          .max(500, "Give a reason of 5 to 500 characters."),
        redirect_to: z.string().optional(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const checks = await signInChecks(context);
    await checks.requireAdmin();
    await checks.requireTwoStep();
    if (!typedTwice(data.email, data.confirm_email))
      throw new Error(EMAIL_MISMATCH_MESSAGE);
    const { db, employee } = await loadSignInTarget(data.employeeId);
    if (
      !employee.user_id ||
      !(await isAdminAccount(supabase, employee.user_id))
    )
      throw new Error(
        "This is for Admin accounts. Change other people's email on the People page.",
      );
    if (data.email === employee.email.toLowerCase())
      throw new Error("That is already their email.");

    const { changeSignInEmail } = await import("@/lib/onboarding.server");
    const { sanitizeRedirectUrl } = await import("@/lib/security");
    const signIn = await changeSignInEmail(
      db,
      {
        employee,
        newEmail: data.email,
        redirectTo: data.redirect_to
          ? sanitizeRedirectUrl(data.redirect_to)
          : undefined,
      },
      checks,
      async () => {
        const { error } = await db
          .from("employees")
          .update({ email: data.email })
          .eq("id", employee.id);
        if (error) throw dbError(error, "Could not update the email.");
      },
    );
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "admin_sign_in_email_changed",
      entityType: "employees",
      entityId: employee.id,
      metadata: {
        employeeId: employee.id,
        from: employee.email,
        to: data.email,
        reason: data.reason,
        ...signIn,
      },
    });
    return { signIn };
  });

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

    const { data: roleRows, error: roleRowsErr } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    if (roleRowsErr) throw dbError(roleRowsErr, "Could not load user roles.");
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
      const { data: myEmp, error: myEmpErr } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (myEmpErr) throw dbError(myEmpErr, "Could not load employee details.");

      const { data: mgrTeams, error: mgrTeamsErr } = await db
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", myEmp?.id ?? "");
      if (mgrTeamsErr)
        throw dbError(mgrTeamsErr, "Could not load manager teams.");
      const managedIds = (mgrTeams ?? []).map((t) => t.team_id);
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

    // Already registered: they opened an earlier link, so a password link is the way back in.
    if (invite.error && /already.*registered/i.test(invite.error.message)) {
      const { error } = await db.auth.resetPasswordForEmail(
        emp.email,
        redirectTo ? { redirectTo } : {},
      );
      if (error) throw new Error("Could not send the link. Try again.");
    } else if (invite.error) {
      const msg = authErrorMessage(
        invite.error.message,
        (invite.error as { code?: string | null }).code,
      );
      throw new Error(msg ?? "Failed to resend invitation.");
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

/**
 * resendInvitation refuses non-pending employees, so active locked-out users use
 * Supabase Auth's resetPasswordForEmail on the client; this checks caller authority
 * and records the audit row first.
 */
export const logPasswordResetSent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ employeeId: fields.id("Employee ID") })))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const db = await admin();

    const { data: roleRows, error: roleRowsErr } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    if (roleRowsErr) throw dbError(roleRowsErr, "Could not load user roles.");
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

    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, email, team_id, active")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!emp) throw new Error("Employee not found.");
    if (!emp.active) throw new Error("This employee is not active.");

    if (isManager && !isHr) {
      const { data: myEmp, error: myEmpErr } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (myEmpErr) throw dbError(myEmpErr, "Could not load employee details.");
      const { data: mgrTeams, error: mgrTeamsErr } = await db
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", myEmp?.id ?? "");
      if (mgrTeamsErr)
        throw dbError(mgrTeamsErr, "Could not load manager teams.");
      const managedIds = (mgrTeams ?? []).map((t) => t.team_id);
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

/*
 * Salary Revision: a new base salary with an effective date and a reason.
 *
 *  - The first revision for an employee with no salary history also records their starting salary
 *    from their joining date, so payroll and ESI contribution-period checks see the prior wage.
 *  - A revision dated into a month already paid by a published run raises one Payroll Adjustment
 *    per paid run (migration 0122) for the difference on days >= effective date.
 *  - The effective date cannot precede joining date or be on/before the last revision.
 */

export const SALARY_REASON_MESSAGE =
  "Give a reason of 5 to 500 characters for this salary revision.";
const SALARY_AMOUNT_MESSAGE =
  "Enter the new monthly base salary in rupees, more than zero.";
export const SALARY_SAME_MESSAGE =
  "The new salary is the same as the current one, so there is nothing to revise.";
export const SALARY_NEEDS_JOIN_DATE_MESSAGE =
  "Add this employee's joining date first, so their starting salary can be recorded before the revision.";
const SALARY_NO_PREVIOUS_MESSAGE =
  "This employee had no salary on record for the months already paid. Pick an effective date after the last paid month.";

const STARTING_SALARY_REASON =
  "Starting salary (recorded when the first revision was made)";

/** "1 Sep 2026" for a YYYY-MM-DD date (a calendar date, so no time-zone shift). */
function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

/** "September 2026" for a YYYY-MM-DD date. */
function formatMonth(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

function formatRupees(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function isRealDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export type SalaryRevisionPaidRun = {
  id: string;
  status: string;
  period_start: string;
  period_end: string;
  /** The engine's inputs for that month, to price it again with the new salary. */
  engine?: ArrearsEngineInput | undefined;
  /** What that run's payslip recorded. */
  paid?:
    | {
        lossOfPayDays: number;
        payableDays: number;
        baseSalary: number;
        overtime: number;
      }
    | undefined;
  /** Overtime Allowance paid for that month, with any overtime arrears raised since. */
  paidOvertime?: number | undefined;
};

const OVERTIME_ARREARS = "Salary arrears on overtime";

export type ArrearsEngineInput = Omit<
  Parameters<typeof computePayslip>[0],
  "baseSalary" | "salarySubPeriods"
> & { periodStart: string; periodEnd: string };

type SalaryArrearsLine = {
  sourceRunId: string;
  direction: "credit" | "deduction";
  amount: number;
  days: number;
  periodDays: number;
  reason: string;
  /** The part that tops up overtime already paid. */
  overtime: boolean;
};

type SalaryRevisionPlan = {
  previousSalary: number | null;
  /** Written first when the employee has no salary history yet. */
  startingRow: {
    effective_from: string;
    effective_to: string;
    base_salary: number;
  } | null;
  /** effective_to for the open history row, if there is one. */
  closeOpenRowTo: string | null;
  newRow: { effective_from: string; base_salary: number; reason: string };
  /** True when the effective date is today (IST) or earlier. employees.base_salary is written either way. */
  inForceNow: boolean;
  arrears: SalaryArrearsLine[];
};

/**
 * Decides what a salary revision writes, or why it is refused. Pure: the handler loads the
 * inputs and carries out the plan.
 *
 * `paidRuns` are the finalized or published runs that paid this employee a payslip for a period
 * ending on or after the effective date.
 */
function subPeriodsFor(
  engine: ArrearsEngineInput,
  history: readonly { effective_from: string; base_salary: number }[],
  previousSalary: number,
) {
  return resolveSalarySubPeriods({
    periodStart: engine.periodStart,
    periodEnd: engine.periodEnd,
    defaultBaseSalary: Number(history[0]?.base_salary ?? previousSalary),
    salaryHistory: history.map((h) => ({
      effective_from: h.effective_from,
      base_salary: Number(h.base_salary),
    })),
  });
}

/** One month's salary and overtime pay, as a payroll run would work them out from this history. */
function priceMonth(
  engine: ArrearsEngineInput,
  history: readonly { effective_from: string; base_salary: number }[],
  previousSalary: number,
) {
  const subPeriods = subPeriodsFor(engine, history, previousSalary);
  const slip = computePayslip({
    ...engine,
    salarySubPeriods: subPeriods,
    baseSalary:
      subPeriods.length === 1 && subPeriods[0]
        ? subPeriods[0].baseSalary
        : Number(history.at(-1)?.base_salary ?? previousSalary),
  });
  return {
    salary: round2(slip.gross_pay - slip.overtime_allowance),
    overtime: slip.overtime_allowance,
    lossOfPayDays: slip.loss_of_pay_days,
    payableDays: slip.payable_days,
  };
}

type Days = { lossOfPayDays: number; payableDays: number };
const sameDays = (a: Days, b: Days) =>
  Math.abs(a.lossOfPayDays - b.lossOfPayDays) < 0.005 &&
  Math.abs(a.payableDays - b.payableDays) < 0.005;

/** The share of a month's salary these day counts paid, under the run's day rate. */
function paidShare(engine: ArrearsEngineInput, paid: Days): number {
  const { rule, calendarDaysInPeriod, workingDaysInPeriod } = engine;
  const divisor =
    (rule.pay_divisor_strategy === "actual_calendar_days"
      ? calendarDaysInPeriod
      : rule.pay_divisor_strategy === "actual_working_days"
        ? workingDaysInPeriod
        : rule.standard_days_per_period) || 30;
  const fullMonth =
    paid.lossOfPayDays + paid.payableDays >= (calendarDaysInPeriod ?? divisor);
  const share =
    fullMonth && paid.lossOfPayDays <= paid.payableDays
      ? 1 - paid.lossOfPayDays / divisor
      : paid.payableDays / divisor;
  return Math.min(1, Math.max(0, share));
}

/** The month's salary rate, weighted by the calendar days each salary was in force. */
function monthlyRate(
  engine: ArrearsEngineInput,
  history: readonly { effective_from: string; base_salary: number }[],
  previousSalary: number,
): number {
  const parts = subPeriodsFor(engine, history, previousSalary);
  const total = dayCount(engine.periodStart, engine.periodEnd);
  return parts.reduce(
    (sum, p) => sum + (p.baseSalary * dayCount(p.startDate, p.endDate)) / total,
    0,
  );
}

export function planSalaryRevision(input: {
  employee: {
    name: string;
    joinDate: string | null;
    baseSalary: number | null;
    archived: boolean;
    exitDate?: string | null | undefined;
  };
  history: readonly { effective_from: string; base_salary: number }[];
  newBaseSalary: number;
  effectiveFrom: string;
  reason: string;
  /** Today in IST (YYYY-MM-DD). */
  today: string;
  paidRuns: readonly SalaryRevisionPaidRun[];
  /** False before migration 0122 (no one-time lines table). */
  oneTimeAvailable: boolean;
}): { ok: false; error: string } | { ok: true; plan: SalaryRevisionPlan } {
  const refuse = (error: string) => ({ ok: false as const, error });
  const reason = (input.reason ?? "").trim();
  if (reason.length < 5 || reason.length > 500)
    return refuse(SALARY_REASON_MESSAGE);
  const newSalary = round2(Number(input.newBaseSalary));
  if (!Number.isFinite(newSalary) || newSalary <= 0 || newSalary > 100000000)
    return refuse(SALARY_AMOUNT_MESSAGE);
  const effectiveFrom = input.effectiveFrom;
  if (!isRealDate(effectiveFrom))
    return refuse("Choose a valid effective date.");
  if (input.employee.archived) return refuse(ARCHIVED_EMPLOYEE_MESSAGE);

  const joinDate = input.employee.joinDate;
  if (joinDate && effectiveFrom < joinDate)
    return refuse(
      `The effective date can't be before ${input.employee.name}'s joining date (${formatDay(joinDate)}).`,
    );

  const history = [...input.history].sort((a, b) =>
    a.effective_from.localeCompare(b.effective_from),
  );
  const latest = history[history.length - 1];
  if (latest && effectiveFrom <= latest.effective_from)
    return refuse(
      `The effective date must be after the last salary revision, which took effect on ${formatDay(latest.effective_from)}.`,
    );

  const current =
    input.employee.baseSalary === null ||
    input.employee.baseSalary === undefined
      ? null
      : Number(input.employee.baseSalary);
  const previousSalary = latest
    ? round2(Number(latest.base_salary))
    : current !== null && current > 0
      ? round2(current)
      : null;
  if (previousSalary !== null && previousSalary === newSalary)
    return refuse(SALARY_SAME_MESSAGE);

  let startingRow: SalaryRevisionPlan["startingRow"] = null;
  if (!latest && previousSalary !== null) {
    if (!joinDate) return refuse(SALARY_NEEDS_JOIN_DATE_MESSAGE);
    // On the joining date itself the revision replaces the starting salary outright.
    if (effectiveFrom > joinDate)
      startingRow = {
        effective_from: joinDate,
        effective_to: dayBefore(effectiveFrom),
        base_salary: previousSalary,
      };
  }

  const affected = [...input.paidRuns]
    .filter((r) => r.period_end >= effectiveFrom)
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  const arrears: SalaryArrearsLine[] = [];
  if (affected.length > 0) {
    const months = affected.map((r) => formatMonth(r.period_start)).join(", ");
    const unpublished = affected.find((r) => r.status !== "published");
    if (unpublished)
      return refuse(
        `The ${formatMonth(unpublished.period_start)} payroll run is finalized but not yet published. Publish it first, then record this back-dated revision.`,
      );
    if (!input.oneTimeAvailable)
      return refuse(
        `This revision goes back into ${months}, which ${affected.length === 1 ? "is" : "are"} already paid. Back-dated revisions need the one-time earnings database update (migration 0122). Ask your administrator to apply it, or pick an effective date after the last paid month.`,
      );
    if (previousSalary === null) return refuse(SALARY_NO_PREVIOUS_MESSAGE);

    const diff = round2(newSalary - previousSalary);
    // Both sides are priced from the history about to be saved. Someone never revised gets a
    // starting row, without which the new salary would count for the days before the change too.
    const oldHistory = startingRow ? [startingRow] : history;
    const newHistory = [
      ...oldHistory,
      { effective_from: effectiveFrom, base_salary: newSalary },
    ];
    for (const run of affected) {
      // The part of the run's period the person was employed for.
      const start =
        joinDate && joinDate > run.period_start ? joinDate : run.period_start;
      const exitDate = input.employee.exitDate;
      const end =
        exitDate && exitDate < run.period_end ? exitDate : run.period_end;
      const from = effectiveFrom > start ? effectiveFrom : start;
      const days = dayCount(from, end);
      const periodDays = dayCount(start, end);
      if (days <= 0 || periodDays <= 0) continue;

      // Both salary histories go through the pay engine; arrears are the difference, so unpaid
      // days, the day rate and overtime follow whatever a payroll run does.
      const was = run.engine
        ? priceMonth(run.engine, oldHistory, previousSalary)
        : null;
      const now = run.engine
        ? priceMonth(run.engine, newHistory, previousSalary)
        : null;
      // A team or location move, or leave credited since, changes which days today's records call
      // unpaid. The payslip says which were paid, so it decides when the two disagree.
      const matches =
        !!run.engine &&
        !!was &&
        (!run.paid ||
          sameDays(was, run.paid) ||
          sameDays(priceMonth(run.engine, [], previousSalary), run.paid));
      let salary: number;
      let overtimeNow: number;
      let overtimeBefore = 0;
      if (matches && was && now) {
        salary = round2(now.salary - was.salary);
        overtimeNow = now.overtime;
        overtimeBefore = was.overtime;
      } else {
        // The payslip can't say which days were unpaid, so they are spread evenly over the month.
        const share =
          run.engine && run.paid ? paidShare(run.engine, run.paid) : 1;
        salary = round2((diff * share * days) / periodDays);
        overtimeNow =
          run.paid && run.paid.baseSalary > 0 && run.engine
            ? round2(
                (run.paid.overtime *
                  monthlyRate(run.engine, newHistory, previousSalary)) /
                  run.paid.baseSalary,
              )
            : 0;
      }
      // Only a raise tops up overtime, and never below what has already been paid for it.
      const overtime =
        diff > 0
          ? round2(
              Math.max(
                0,
                overtimeNow - Math.max(overtimeBefore, run.paidOvertime ?? 0),
              ),
            )
          : 0;

      const month = formatMonth(run.period_start);
      const covered =
        days === periodDays ? "full month" : `${days} of ${periodDays} days`;
      const why = `base salary revised from ${formatRupees(previousSalary)} to ${formatRupees(newSalary)} effective ${formatDay(effectiveFrom)}. ${reason}`;
      const add = (signed: number, what: string, note: string, ot = false) => {
        if (Math.abs(signed) < 0.01) return;
        const text = `${what} for ${month} (${note}): ${why}`;
        arrears.push({
          sourceRunId: run.id,
          direction: signed > 0 ? "credit" : "deduction",
          amount: Math.abs(signed),
          days,
          periodDays,
          overtime: ot,
          reason: text.length > 500 ? `${text.slice(0, 499)}…` : text,
        });
      };
      add(salary, salary > 0 ? "Salary arrears" : "Salary recovery", covered);
      add(overtime, OVERTIME_ARREARS, "overtime already paid", true);
    }
  }

  return {
    ok: true,
    plan: {
      previousSalary,
      startingRow,
      closeOpenRowTo: latest ? dayBefore(effectiveFrom) : null,
      newRow: { effective_from: effectiveFrom, base_salary: newSalary, reason },
      inForceNow: effectiveFrom <= input.today,
      arrears,
    },
  };
}

type SalaryAuditEntry = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata?: Record<string, unknown>;
};

/** What recordSalaryRevisionCore reads and writes. Production wiring is below; tests use doubles. */
export type SalaryRevisionDeps = {
  /** Refuses someone changing their own salary when another HR person can do it. */
  guardOwnSalary?: (
    employeeId: string,
    actorUserId: string,
  ) => Promise<() => Promise<void>>;
  /** Throws a plain message unless the signed-in user holds salary.edit. */
  requireSalaryEdit: (supabase: unknown) => Promise<void>;
  today: () => string;
  loadEmployee: (employeeId: string) => Promise<{
    id: string;
    name: string;
    join_date: string | null;
    base_salary: number | null;
    exit_date?: string | null;
    is_archived?: boolean | null;
    deleted_at?: string | null;
    offboarding_status?: string | null;
  } | null>;
  loadHistory: (
    employeeId: string,
  ) => Promise<{ effective_from: string; base_salary: number }[]>;
  /** Finalized or published runs with a payslip for this employee, ending on or after `from`. */
  loadPaidRuns: (
    employeeId: string,
    from: string,
  ) => Promise<SalaryRevisionPaidRun[]>;
  /** False before migration 0122. */
  oneTimeAvailable: (employeeId: string) => Promise<boolean>;
  /** The actor's employees.id (revised_by points at employees), or null. */
  actorEmployeeId: (userId: string) => Promise<string | null>;
  /** Raises a pending Payroll Adjustment; returns its id. */
  insertArrears: (line: {
    employeeId: string;
    sourceRunId: string;
    direction: "credit" | "deduction";
    amount: number;
    reason: string;
    createdBy: string;
  }) => Promise<string>;
  /** Cancels a pending Payroll Adjustment raised by this call when a later write fails. */
  removeArrears: (id: string) => Promise<void>;
  writeSalary: (args: {
    employeeId: string;
    plan: SalaryRevisionPlan;
    revisedBy: string | null;
  }) => Promise<void>;
  recordCriticalAudit: (entry: SalaryAuditEntry) => Promise<void>;
  /** One-transaction save (0149), audit row included. Null when the function is not in the database yet. */
  writeAtomic?: (args: {
    employeeId: string;
    actorUserId: string;
    revisedBy: string | null;
    expectedLatest: string | null;
    expectedSalary: number | null;
    plan: SalaryRevisionPlan;
    audit: Record<string, unknown>;
  }) => Promise<{ arrearsLineIds: string[] } | null>;
  /**
   * Bulk uploads only. Without the atomic save, a failed step can leave arrears removed but the
   * revision saved, and a retry then skips the row. So a back-dated row is refused up front.
   */
  refuseArrearsWithoutAtomic?: boolean;
};

/**
 * Records a Salary Revision. salary.edit only (from the session), every refusal before any write,
 * arrears raised as pending Payroll Adjustments, critical audit row.
 */
export async function recordSalaryRevisionCore(
  data: {
    employeeId: string;
    newBaseSalary: number;
    effectiveFrom: string;
    reason: string;
  },
  context: { supabase: unknown; userId: string },
  deps: SalaryRevisionDeps,
): Promise<{
  ok: true;
  arrears: {
    amount: number;
    direction: string;
    month: string;
    overtime: boolean;
  }[];
  startingSalaryRecorded: boolean;
  inForceNow: boolean;
}> {
  await deps.requireSalaryEdit(context.supabase);
  const tellAdmins = await deps.guardOwnSalary?.(
    data.employeeId,
    context.userId,
  );

  const emp = await deps.loadEmployee(data.employeeId);
  if (!emp) throw new Error("Employee not found.");
  const history = await deps.loadHistory(data.employeeId);
  const paidRuns = isRealDate(data.effectiveFrom)
    ? await deps.loadPaidRuns(data.employeeId, data.effectiveFrom)
    : [];
  const oneTimeAvailable =
    paidRuns.length > 0 ? await deps.oneTimeAvailable(data.employeeId) : true;

  const decided = planSalaryRevision({
    employee: {
      name: emp.name,
      joinDate: emp.join_date ?? null,
      baseSalary:
        emp.base_salary === null || emp.base_salary === undefined
          ? null
          : Number(emp.base_salary),
      archived: isEmployeeArchived(emp),
      exitDate: emp.exit_date ?? null,
    },
    history,
    newBaseSalary: data.newBaseSalary,
    effectiveFrom: data.effectiveFrom,
    reason: data.reason,
    today: deps.today(),
    paidRuns,
    oneTimeAvailable,
  });
  if (!decided.ok) throw new Error(decided.error);
  const plan = decided.plan;

  const revisedBy = await deps.actorEmployeeId(context.userId);

  const auditMetadata: Record<string, unknown> = {
    previousSalary: plan.previousSalary,
    newBaseSalary: plan.newRow.base_salary,
    effectiveFrom: plan.newRow.effective_from,
    reason: plan.newRow.reason,
    startingSalaryRecorded: plan.startingRow !== null,
    inForceNow: plan.inForceNow,
    arrears: plan.arrears.map((a) => ({
      sourceRunId: a.sourceRunId,
      direction: a.direction,
      amount: a.amount,
      days: a.days,
      periodDays: a.periodDays,
    })),
  };

  // The database saves the whole revision in one transaction when it can; the checks use the
  // values read above, so a change made since then is refused there.
  const latestDate = history.reduce<string | null>(
    (max, h) =>
      max === null || h.effective_from > max ? h.effective_from : max,
    null,
  );
  const atomic = deps.writeAtomic
    ? await deps.writeAtomic({
        employeeId: data.employeeId,
        actorUserId: context.userId,
        revisedBy,
        expectedLatest: latestDate,
        expectedSalary:
          emp.base_salary === null || emp.base_salary === undefined
            ? null
            : Number(emp.base_salary),
        plan,
        audit: auditMetadata,
      })
    : null;

  if (!atomic && deps.refuseArrearsWithoutAtomic && plan.arrears.length > 0)
    throw new Error(
      "This date is inside a month that has already been paid. Record this change on the employee's page instead.",
    );

  if (atomic) {
    await tellAdmins?.();
    const months = new Map(paidRuns.map((r) => [r.id, r.period_start]));
    return {
      ok: true as const,
      arrears: plan.arrears.map((a) => ({
        amount: a.amount,
        direction: a.direction,
        overtime: a.overtime,
        month: formatMonth(months.get(a.sourceRunId) ?? data.effectiveFrom),
      })),
      startingSalaryRecorded: plan.startingRow !== null,
      inForceNow: plan.inForceNow,
    };
  }

  // Arrears first, so a refused adjustment leaves the salary untouched; undone if a later write fails.
  const raised: string[] = [];
  try {
    for (const line of plan.arrears) {
      raised.push(
        await deps.insertArrears({
          employeeId: data.employeeId,
          sourceRunId: line.sourceRunId,
          direction: line.direction,
          amount: line.amount,
          reason: line.reason,
          createdBy: context.userId,
        }),
      );
    }
    await deps.writeSalary({ employeeId: data.employeeId, plan, revisedBy });
  } catch (error) {
    for (const id of raised) {
      try {
        await deps.removeArrears(id);
      } catch {
        console.error(`[salary-revision] could not cancel arrears line ${id}`);
      }
    }
    // Application errors pass through unchanged; anything else is treated as a raw database error.
    throw error instanceof Error
      ? error
      : dbError(
          error as Parameters<typeof dbError>[0],
          "Could not save employee salary history.",
        );
  }

  await deps.recordCriticalAudit({
    actorUserId: context.userId,
    action: "record_salary_revision",
    entityType: "employee_salary_history",
    entityId: data.employeeId,
    metadata: { ...auditMetadata, arrearsLineIds: raised },
  });
  await tellAdmins?.();

  const months = new Map(paidRuns.map((r) => [r.id, r.period_start]));
  return {
    ok: true as const,
    arrears: plan.arrears.map((a) => ({
      amount: a.amount,
      direction: a.direction,
      overtime: a.overtime,
      month: formatMonth(months.get(a.sourceRunId) ?? data.effectiveFrom),
    })),
    startingSalaryRecorded: plan.startingRow !== null,
    inForceNow: plan.inForceNow,
  };
}

/** The database refuses with P0001 and a message written for users. Only that code passes its text on. */
function refusalFrom(error: { message?: string }): Error {
  // Caller only invokes refusalFrom for Postgres P0001 refusals written for users.
  // eslint-disable-next-line no-restricted-syntax
  return new Error(error.message ?? "This salary could not be saved.");
}

/**
 * Calls record_salary_revision (0149). Returns null only when the function is not in the
 * database yet, so the caller can use the older multi-step path. A refusal from the function
 * carries a message written for users; anything else is a database error.
 */
export async function callRecordSalaryRevision(
  db: AdminClient,
  args: Parameters<NonNullable<SalaryRevisionDeps["writeAtomic"]>>[0],
): Promise<{ arrearsLineIds: string[] } | null> {
  const newRow = args.plan.newRow;
  const startingRow = args.plan.startingRow;
  const { data, error } = await (
    db as unknown as {
      rpc: (
        fn: string,
        params: Record<string, unknown>,
      ) => PromiseLike<{
        data: unknown;
        error: { code?: string; message?: string } | null;
      }>;
    }
  ).rpc("record_salary_revision", {
    _employee_id: args.employeeId,
    _actor_user_id: args.actorUserId,
    _revised_by: args.revisedBy,
    _expected_latest: args.expectedLatest,
    _expected_salary: args.expectedSalary,
    _plan: {
      newRow,
      closeOpenRowTo: args.plan.closeOpenRowTo,
      startingRow: startingRow
        ? { ...startingRow, reason: STARTING_SALARY_REASON }
        : null,
      arrears: args.plan.arrears.map(
        ({ sourceRunId, direction, amount, reason }) => ({
          sourceRunId,
          direction,
          amount,
          reason,
        }),
      ),
    },
    _audit: args.audit,
  });
  if (error) {
    const missingFunction =
      error.code === "PGRST202" ||
      (error.code === "42883" &&
        (error.message ?? "").includes("record_salary_revision"));
    if (missingFunction) return null;
    if (error.code === "P0001") throw refusalFrom(error);
    throw dbError(error, "Could not save employee salary history.");
  }
  const ids = (data as { arrears_line_ids?: unknown } | null)?.arrears_line_ids;
  return {
    arrearsLineIds: Array.isArray(ids) ? ids.map((id) => String(id)) : [],
  };
}

/** Production dependencies for recordSalaryRevisionCore (service role, critical audit). */
export async function defaultSalaryRevisionDeps(): Promise<SalaryRevisionDeps> {
  const db = await admin();
  const { supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const store = supabaseOneTimeLineStore(db);
  const { getTodayInIst } = await import("@/lib/timezone");
  const { guardOwnSalaryChange } = await import("@/lib/own-salary.server");
  return {
    guardOwnSalary: async (employeeId, actorUserId) =>
      guardOwnSalaryChange(await admin(), {
        employeeId,
        actorUserId,
        action: "recorded",
      }),
    requireSalaryEdit: (supabase) =>
      requirePermission(
        supabase as Parameters<typeof requirePermission>[0],
        "salary.edit",
        "Only someone with salary permission can revise a salary.",
      ),
    today: getTodayInIst,
    loadEmployee: async (employeeId) => {
      const { data, error } = await db
        .from("employees")
        .select(
          "id, name, join_date, exit_date, base_salary, is_archived, deleted_at, offboarding_status",
        )
        .eq("id", employeeId)
        .maybeSingle();
      if (error) throw dbError(error, "Could not load the employee.");
      return data ?? null;
    },
    loadHistory: async (employeeId) => {
      const { data, error } = await db
        .from("employee_salary_history")
        .select("effective_from, base_salary")
        .eq("employee_id", employeeId)
        .order("effective_from", { ascending: true });
      if (error)
        throw dbError(error, "Could not load employee salary history.");
      return (data ?? []).map((r) => ({
        effective_from: String(r.effective_from),
        base_salary: Number(r.base_salary),
      }));
    },
    loadPaidRuns: async (employeeId, from) => {
      const { data: slips, error: slipErr } = await db
        .from("payslips")
        .select(
          "payroll_run_id, base_salary, loss_of_pay_days, payable_days, overtime_hours, overtime_allowance",
        )
        .eq("employee_id", employeeId);
      if (slipErr) throw dbError(slipErr, "Could not load the payslips.");
      const runIds = [
        ...new Set(
          (slips ?? [])
            .map((s) => s.payroll_run_id as string | null)
            .filter((id): id is string => !!id),
        ),
      ];
      if (runIds.length === 0) return [];
      const { data: runs, error: runErr } = await db
        .from("payroll_runs")
        .select(
          "id, status, period_start, period_end, rule_snapshot, calculated_at",
        )
        .in("id", runIds)
        .in("status", ["finalized", "published"])
        .gte("period_end", from);
      if (runErr) throw dbError(runErr, "Could not load the payroll runs.");
      const paid = (runs ?? []).map((run) => {
        const slip = (slips ?? []).find((s) => s.payroll_run_id === run.id);
        return {
          id: run.id as string,
          status: run.status as string,
          period_start: run.period_start as string,
          period_end: run.period_end as string,
          rule_snapshot: run.rule_snapshot,
          calculated_at: run.calculated_at as string | null,
          overtimeHours: Number(slip?.overtime_hours ?? 0),
          paid: slip && {
            lossOfPayDays: Number(slip.loss_of_pay_days ?? 0),
            payableDays: Number(slip.payable_days ?? 0),
            baseSalary: Number(slip.base_salary ?? 0),
            overtime: Number(slip.overtime_allowance ?? 0),
          },
        };
      });
      const { loadArrearsInputs, loadRaisedOvertime } =
        await import("@/lib/salary-arrears.server");
      const inputs = await loadArrearsInputs(db, employeeId, paid);
      const raised = await loadRaisedOvertime(
        db,
        employeeId,
        paid.map((run) => run.id),
        OVERTIME_ARREARS,
      );
      return paid.map((run): SalaryRevisionPaidRun => ({
        id: run.id,
        status: run.status,
        period_start: run.period_start,
        period_end: run.period_end,
        engine: inputs.get(run.id),
        paid: run.paid,
        paidOvertime: round2(
          (run.paid?.overtime ?? 0) + (raised.get(run.id) ?? 0),
        ),
      }));
    },
    oneTimeAvailable: async (employeeId) =>
      (await store.listPending([employeeId])).available,
    actorEmployeeId: async (userId) => {
      const { data, error } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw dbError(error, "Could not load the employee.");
      return data?.id ?? null;
    },
    insertArrears: async (line) => {
      const saved = await store.insert({
        employeeId: line.employeeId,
        kind: "adjustment",
        direction: line.direction,
        amount: line.amount,
        reason: line.reason,
        payrollRunId: null,
        sourceRunId: line.sourceRunId,
        createdBy: line.createdBy,
      });
      return saved.id;
    },
    removeArrears: async (id) => {
      await store.remove(id);
    },
    writeSalary: async ({ employeeId, plan, revisedBy }) => {
      if (plan.startingRow) {
        const { error } = await db.from("employee_salary_history").insert({
          employee_id: employeeId,
          effective_from: plan.startingRow.effective_from,
          effective_to: plan.startingRow.effective_to,
          base_salary: plan.startingRow.base_salary,
          reason: STARTING_SALARY_REASON,
          revised_by: revisedBy,
        });
        if (error)
          throw dbError(error, "Could not record the starting salary.");
      }
      if (plan.closeOpenRowTo) {
        const { error } = await db
          .from("employee_salary_history")
          .update({ effective_to: plan.closeOpenRowTo })
          .eq("employee_id", employeeId)
          .is("effective_to", null);
        if (error)
          throw dbError(error, "Could not save employee salary history.");
      }
      const { error: histErr } = await db
        .from("employee_salary_history")
        .insert({
          employee_id: employeeId,
          effective_from: plan.newRow.effective_from,
          effective_to: null,
          base_salary: plan.newRow.base_salary,
          reason: plan.newRow.reason,
          revised_by: revisedBy,
        });
      if (histErr)
        throw dbError(histErr, "Could not save employee salary history.");
      // Written now even for a forward-dated revision: nothing rolls base_salary forward on the
      // effective date, and a run with no mid-month change pays employees.base_salary.
      const { error } = await db
        .from("employees")
        .update({ base_salary: plan.newRow.base_salary })
        .eq("id", employeeId);
      if (error) throw dbError(error, "Could not update employee details.");
    },
    recordCriticalAudit: async (entry) => {
      const { recordCriticalAudit } = await import("@/lib/audit-events.server");
      await recordCriticalAudit(db, entry);
    },
    writeAtomic: (args) => callRecordSalaryRevision(db, args),
  };
}

export const recordSalaryRevision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        newBaseSalary: z
          .number({ invalid_type_error: SALARY_AMOUNT_MESSAGE })
          .positive(SALARY_AMOUNT_MESSAGE),
        effectiveFrom: fields.isoDate("Effective date"),
        reason: z
          .string()
          .trim()
          .min(5, SALARY_REASON_MESSAGE)
          .max(500, SALARY_REASON_MESSAGE),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    return recordSalaryRevisionCore(
      data,
      context,
      await defaultSalaryRevisionDeps(),
    );
  });

export const SALARY_VOID_UNAVAILABLE =
  "Withdrawing a salary revision needs a database update. Ask your admin to apply update 0174.";

/** Calls void_salary_revision (0174). All its checks and writes happen in one transaction. */
export async function callVoidSalaryRevision(
  db: AdminClient,
  args: {
    employeeId: string;
    revisionId: string;
    actorUserId: string;
    reason: string;
  },
): Promise<{
  restoredSalary: number | null;
  draftRunsFlagged: number;
  draftSettlement: boolean;
}> {
  const { data, error } = await (
    db as unknown as {
      rpc: (
        fn: string,
        params: Record<string, unknown>,
      ) => PromiseLike<{
        data: unknown;
        error: { code?: string; message?: string } | null;
      }>;
    }
  ).rpc("void_salary_revision", {
    _employee_id: args.employeeId,
    _revision_id: args.revisionId,
    _actor_user_id: args.actorUserId,
    _reason: args.reason,
  });
  if (error) {
    if (
      error.code === "PGRST202" ||
      (error.code === "42883" &&
        (error.message ?? "").includes("void_salary_revision"))
    )
      throw new Error(SALARY_VOID_UNAVAILABLE);
    if (error.code === "P0001") throw refusalFrom(error);
    throw dbError(error, "Could not withdraw the salary revision.");
  }
  const out = data as {
    restored_salary: number | null;
    draft_runs_flagged: number;
    draft_settlement: boolean;
  };
  return {
    restoredSalary:
      out.restored_salary === null ? null : Number(out.restored_salary),
    draftRunsFlagged: Number(out.draft_runs_flagged),
    draftSettlement: out.draft_settlement === true,
  };
}

export const voidSalaryRevision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        revisionId: fields.id("Revision ID"),
        reason: z
          .string()
          .trim()
          .min(5, SALARY_REASON_MESSAGE)
          .max(500, SALARY_REASON_MESSAGE),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requirePermission(
      supabase,
      "salary.edit",
      "Only someone with salary permission can withdraw a salary revision.",
    );
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const db = await admin();
    const { data: emp, error } = await db
      .from("employees")
      .select("id, is_archived, deleted_at, offboarding_status")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load the employee.");
    if (!emp) throw new Error("Employee not found.");
    if (isEmployeeArchived(emp)) throw new Error(ARCHIVED_EMPLOYEE_MESSAGE);
    const { guardOwnSalaryChange } = await import("@/lib/own-salary.server");
    const tellAdmins = await guardOwnSalaryChange(db, {
      employeeId: data.employeeId,
      actorUserId: userId,
      action: "withdrew",
    });
    const result = await callVoidSalaryRevision(db, {
      ...data,
      actorUserId: userId,
    });
    await tellAdmins();
    return result;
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

    const isHr = await hasPermission(supabase, "salary.view");

    if (!isHr) {
      const { data: myEmp, error: myEmpErr } = await db
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (myEmpErr) throw dbError(myEmpErr, "Could not load the employee.");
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

    const { data: record, error: recordErr } = await db
      .from("employee_salary_history")
      .select("base_salary, effective_from, effective_to")
      .eq("employee_id", data.employeeId)
      .lte("effective_from", data.asOfDate)
      .or(`effective_to.is.null,effective_to.gte.${data.asOfDate}`)
      .order("effective_from", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (recordErr)
      throw dbError(recordErr, "Could not load employee salary history.");

    if (record) {
      return { baseSalary: Number(record.base_salary) };
    }

    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("base_salary")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load the employee.");

    return { baseSalary: Number(emp?.base_salary ?? 0) };
  });
