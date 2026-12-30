import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";
import {
  DEFAULT_FNF_SETTINGS,
  OWNER_CONFIRM_REASON_REQUIRED,
  alumniWindowOpen,
  cleanReason,
  isArchivedStatus,
  validateGratuityInputs,
  type ClearanceCheckpointCatalog,
  type ClearanceStatus,
  type FnfSettings,
  type FnfSettlement,
} from "@/lib/fnf";
import type { PdfLine } from "@/lib/pdf";
import { requireOrgPermission, requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";
import {
  buildRelievingLetterText,
  formatLetterDate,
} from "@/lib/relieving-letter";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** A settlement row as the offboarding list returns it: the domain shape plus the preparer id. */
type OffboardingSettlement = FnfSettlement & {
  prepared_by_user_id: string | null;
};

type ErrorLike = { code?: string | null; message?: string | null } | null;

/**
 * Writes to fnf columns added by migrations 0128 and 0129, which the generated database types do
 * not list yet. Only the calls that touch those columns use this view of the client.
 */
type LooseFnfWrites = {
  from(table: "fnf_settings"): {
    upsert(row: Record<string, unknown>): PromiseLike<{ error: ErrorLike }>;
  };
  from(table: "fnf_settlements"): {
    update(values: Record<string, unknown>): {
      eq(
        column: string,
        value: string,
      ): PromiseLike<{ error: ErrorLike }> & {
        neq(column: string, value: string): PromiseLike<{ error: ErrorLike }>;
      };
    };
  };
};

function looseFnfWrites(db: AdminClient): LooseFnfWrites {
  return db as unknown as LooseFnfWrites;
}

/**
 * Wave 4: preparing or editing a Full & Final Settlement is HR only (people.offboard at org
 * scope). The actor comes from the session. An Admin may still confirm what HR prepared.
 */
async function requireHrPreparer(db: AdminClient, userId: string) {
  const { assertCanPrepareFnf } = await import("@/lib/fnf.server");
  await assertCanPrepareFnf(db, userId);
}

/** Nobody saves, prepares, approves or confirms anything on their own settlement. */
async function refuseOwnSettlement(
  db: AdminClient,
  settlementId: string,
  userId: string,
) {
  const { data, error } = await db
    .from("fnf_settlements")
    .select("employee_id")
    .eq("id", settlementId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load F&F settlements.");
  if (!data) throw new Error("Settlement not found.");
  const { assertNotOwnSettlement } = await import("@/lib/fnf.server");
  await assertNotOwnSettlement(db, String(data.employee_id), userId);
}

const NOTICE_DIVISORS = ["standard_days", "calendar_days", "fixed_30_days"];

/**
 * F56: an employee could generate their F&F statement, relieving/experience
 * certificate and no-dues certificate at any offboarding stage (even in
 * notice period, before anything is final) and forever after the D9 access
 * window. Only HR should ever see a draft; a non-HR caller may only pull
 * these once their own settlement is `settled` and their alumni access
 * window is still active.
 */
async function verifyHrOrSelf(
  context: { userId: string },
  employeeId: string,
  settlement: { status: string },
) {
  const { userId } = context;
  const db = await admin();
  const { data: roleRows, error: roleErr } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (roleErr) throw dbError(roleErr, "Could not load user roles.");
  const isHr = ((roleRows ?? []) as { role: Role }[]).some(
    (r) => r.role === "hr_admin",
  );
  if (isHr) return;
  const { data: emp, error: empErr } = await db
    .from("employees")
    .select(
      "id, offboarding_status, last_working_day, exit_date, alumni_access_until",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  if (!emp || emp.id !== employeeId) {
    throw new Error(
      "You are not authorized to access this separation document.",
    );
  }
  if (settlement.status !== "settled") {
    throw new Error(
      "Your separation documents are not available until your Full & Final settlement is finalized.",
    );
  }
  const { data: fnfSettings, error: fnfSettingsErr } = await db
    .from("fnf_settings")
    .select("alumni_portal_days")
    .eq("id", 1)
    .maybeSingle();
  if (fnfSettingsErr)
    throw dbError(fnfSettingsErr, "Could not load fnf settings.");
  const allowedDays =
    fnfSettings?.alumni_portal_days ?? DEFAULT_FNF_SETTINGS.alumni_portal_days;
  if (!alumniWindowOpen(emp, allowedDays)) {
    throw new Error("Your access window for separation documents has expired.");
  }
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

// ---------------------- ALUMNI / SELF SETTLEMENT ----------------------

export const getMyFnfSettlement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    const db = await admin();
    const { data: employee, error: empErr } = await db
      .from("employees")
      .select(
        "id, name, employee_code, offboarding_status, last_working_day, exit_date, join_date, alumni_access_until",
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!employee) return null;

    if (isArchivedStatus(employee.offboarding_status)) {
      const { data: fnfSettings, error: fnfSettingsErr } = await db
        .from("fnf_settings")
        .select("alumni_portal_days")
        .eq("id", 1)
        .maybeSingle();
      if (fnfSettingsErr)
        throw dbError(fnfSettingsErr, "Could not load fnf settings.");
      const allowedDays =
        fnfSettings?.alumni_portal_days ??
        DEFAULT_FNF_SETTINGS.alumni_portal_days;
      const isActive = alumniWindowOpen(employee, allowedDays);
      if (!isActive) {
        return {
          employee,
          settlement: null,
          accessExpired: true,
        };
      }
    }

    const { data: settlement, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("employee_id", employee.id)
      // After a Rehire a person can have more than one settlement: show the newest.
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (setErr) throw dbError(setErr, "Could not load F&F settlements.");

    return {
      employee,
      settlement: settlement ?? null,
      accessExpired: false,
    };
  });

// ---------------------- SETTINGS ----------------------

export const getFnfSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // F66: settings reads should require the same HR check as the
    // neighbouring writes — a plain login was enough before this.
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    const { data, error } = await db
      .from("fnf_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load fnf settings.");
    if (!data) return DEFAULT_FNF_SETTINGS;
    const storedDivisor: unknown = (
      data as typeof data & { notice_divisor?: unknown }
    ).notice_divisor;
    return {
      ...data,
      gratuity_min_years: Number(data.gratuity_min_years),
      gratuity_statutory_cap: Number(data.gratuity_statutory_cap),
      // Migration 0128; absent before it, which means "same as encashment".
      notice_divisor:
        typeof storedDivisor === "string" &&
        NOTICE_DIVISORS.includes(storedDivisor)
          ? storedDivisor
          : null,
    } as FnfSettings;
  });

/**
 * REM-019 review 2: a notice period typed as blank or as text is not a real
 * value. It becomes the 60-day default; an explicit 0 is kept (SRV-07).
 */
function noticeDaysInput(value: unknown): number {
  const DEFAULT_NOTICE_DAYS = 60;
  if (value === null || value === undefined) return DEFAULT_NOTICE_DAYS;
  if (typeof value === "string" && value.trim() === "") {
    return DEFAULT_NOTICE_DAYS;
  }
  const days = Number(value);
  if (!Number.isFinite(days)) return DEFAULT_NOTICE_DAYS;
  return Math.max(0, days);
}

export function normalizeFnfSettingsInput(input: Partial<FnfSettings>) {
  return {
    encashment_wage_basis:
      input.encashment_wage_basis === "gross_salary"
        ? ("gross_salary" as const)
        : ("basic_only" as const),
    encashment_divisor: input.encashment_divisor || ("standard_days" as const),
    // Wave 4 item 2: notice pay has its own divisor; blank (null) means "same as encashment".
    notice_divisor: NOTICE_DIVISORS.includes(input.notice_divisor as string)
      ? (input.notice_divisor as FnfSettings["notice_divisor"])
      : null,
    // SRV-07: 0 is a valid default notice period (REM-019 review 2: blank is not).
    default_notice_days: noticeDaysInput(input.default_notice_days),
    gratuity_min_years: Math.max(0, Number(input.gratuity_min_years || 5.0)),
    gratuity_statutory_cap: Math.max(
      0,
      Number(input.gratuity_statutory_cap || 2000000),
    ),
    gratuity_days_multiplier: Math.max(
      1,
      Number(input.gratuity_days_multiplier || 15),
    ),
    gratuity_month_divisor: Math.max(
      1,
      Number(input.gratuity_month_divisor || 26),
    ),
    alumni_portal_days: Math.max(1, Number(input.alumni_portal_days || 90)),
  };
}

export const saveFnfSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(normalizeFnfSettingsInput)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    const row = { id: 1, ...data, updated_at: new Date().toISOString() };
    // notice_divisor (0128) is not in the generated database types yet.
    let { error } = await looseFnfWrites(db).from("fnf_settings").upsert(row);
    const { isMissingColumnError } = await import("@/lib/fnf.server");
    if (error && isMissingColumnError(error, "notice_divisor")) {
      // Before migration 0128: the notice divisor follows the encashment divisor.
      const { notice_divisor: _skip, ...rest } = row;
      ({ error } = await db.from("fnf_settings").upsert(rest));
    }
    if (error) throw dbError(error, "Could not save fnf settings.");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "fnf_settings_saved",
      entityType: "fnf_settings",
      entityId: "1",
      metadata: { settings: data },
    });
    return { ok: true as const };
  });

// ---------------------- CLEARANCE CATALOG ----------------------

export const listClearanceCatalog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    const { data, error } = await db
      .from("clearance_checkpoints_catalog")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error)
      throw dbError(error, "Could not load clearance checkpoints catalog.");
    return (data ?? []) as ClearanceCheckpointCatalog[];
  });

export const saveClearanceCheckpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id?: string;
      title: string;
      department: string;
      description?: string | null;
      sort_order?: number;
    }) => {
      const title = String(input?.title ?? "").trim();
      const department = String(input?.department ?? "").trim();
      if (!title) throw new Error("Title is required.");
      if (!department) throw new Error("Department is required.");
      return {
        id: input.id ? String(input.id) : undefined,
        title,
        department,
        description: input.description
          ? String(input.description).trim()
          : null,
        sort_order: Number(input.sort_order || 100),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    if (data.id) {
      const { error } = await db
        .from("clearance_checkpoints_catalog")
        .update({
          title: data.title,
          department: data.department,
          description: data.description,
          sort_order: data.sort_order,
        })
        .eq("id", data.id);
      if (error)
        throw dbError(error, "Could not update clearance checkpoints catalog.");
    } else {
      const { error } = await db.from("clearance_checkpoints_catalog").insert({
        title: data.title,
        department: data.department,
        description: data.description,
        sort_order: data.sort_order,
      });
      if (error)
        throw dbError(error, "Could not save clearance checkpoints catalog.");
    }
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: data.id
        ? "clearance_checkpoint_updated"
        : "clearance_checkpoint_created",
      entityType: "clearance_checkpoints_catalog",
      entityId: data.id ?? null,
      metadata: { title: data.title, department: data.department },
    });
    return { ok: true as const };
  });

export const deleteClearanceCheckpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => {
    if (!input?.id) throw new Error("ID is required.");
    return { id: String(input.id) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    const { error } = await db
      .from("clearance_checkpoints_catalog")
      .delete()
      .eq("id", data.id);
    if (error)
      throw dbError(error, "Could not delete clearance checkpoints catalog.");
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "clearance_checkpoint_deleted",
      entityType: "clearance_checkpoints_catalog",
      entityId: data.id,
    });
    return { ok: true as const };
  });

// ---------------------- OFFBOARDING WORKFLOW ----------------------

export const listOffboardingEmployees = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();

    const { data: employees, error: empErr } = await db
      .from("employees")
      .select(
        "id, name, email, employee_code, team_id, join_date, exit_date, last_working_day, resignation_date, offboarding_status, notice_period_days, exit_reason, base_salary, active",
      )
      .or("offboarding_status.neq.active,exit_date.not.is.null")
      .order("created_at", { ascending: false });

    if (empErr) throw dbError(empErr, "Could not load employee details.");

    const empIds = (employees ?? []).map((e) => e.id);
    if (empIds.length === 0) return [];

    const { data: settlements, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .in("employee_id", empIds);
    if (setErr) throw dbError(setErr, "Could not load F&F settlements.");

    // After a Rehire a person can have several settlements: prefer the unfinalised one, else the
    // newest.
    const settlementMap = new Map<string, OffboardingSettlement>();
    // The generated row type lags the 0128/0129 columns, so it is read as the domain shape here.
    for (const s of (settlements ?? []) as OffboardingSettlement[]) {
      const current = settlementMap.get(s.employee_id);
      if (!current) {
        settlementMap.set(s.employee_id, s);
        continue;
      }
      const sOpen = s.status !== "settled";
      const cOpen = current.status !== "settled";
      if (sOpen !== cOpen) {
        if (sOpen) settlementMap.set(s.employee_id, s);
        continue;
      }
      if (String(s.created_at ?? "") > String(current.created_at ?? ""))
        settlementMap.set(s.employee_id, s);
    }

    return (employees ?? []).map((e) => ({
      ...e,
      settlement: settlementMap.get(e.id) ?? null,
    }));
  });

/**
 * EMP-06: why a pair of dates can't start an offboarding, or null when it's fine. The last
 * working day can be the resignation day itself, never earlier. Plain YYYY-MM-DD strings
 * compare correctly as text. Shared by the dialog and the server validator.
 */
export function lastWorkingDayError(
  resignationDate: string,
  lastWorkingDay: string,
): string | null {
  if (!resignationDate || !lastWorkingDay) return null;
  if (lastWorkingDay < resignationDate) {
    return "Last working day can't be before the resignation date.";
  }
  return null;
}

export function normalizeInitiateOffboardingInput(input: {
  employee_id: string;
  resignation_date: string;
  last_working_day: string;
  exit_reason?: string | null;
  notice_period_days?: number;
}) {
  if (!input.employee_id) throw new Error("Employee ID is required.");
  if (!input.resignation_date) throw new Error("Resignation date is required.");
  if (!input.last_working_day) throw new Error("Last working day is required.");
  const dateError = lastWorkingDayError(
    String(input.resignation_date),
    String(input.last_working_day),
  );
  if (dateError) throw new Error(dateError);
  return {
    employee_id: String(input.employee_id),
    resignation_date: String(input.resignation_date),
    last_working_day: String(input.last_working_day),
    exit_reason: input.exit_reason ? String(input.exit_reason).trim() : null,
    // SRV-07: an explicit 0-day notice period is kept (REM-019 review 2: blank is not).
    notice_period_days: noticeDaysInput(input.notice_period_days),
  };
}

export const initiateOffboarding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(normalizeInitiateOffboardingInput)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    // HR does not start (and so draft) their own settlement; a colleague does.
    const { assertNotOwnSettlement } = await import("@/lib/fnf.server");
    await assertNotOwnSettlement(db, data.employee_id, context.userId);

    const { data: existingEmp, error: existingEmpErr } = await db
      .from("employees")
      .select("id, offboarding_status")
      .eq("id", data.employee_id)
      .maybeSingle();
    if (existingEmpErr)
      throw dbError(existingEmpErr, "Could not load employee details.");
    if (!existingEmp) throw new Error("Employee not found.");
    if (isArchivedStatus(existingEmp.offboarding_status)) {
      throw new Error(
        "Cannot initiate offboarding: employee is already settled and archived.",
      );
    }

    const { getTodayInIst } = await import("@/lib/timezone");
    const todayStr = getTodayInIst();
    const { nextOffboardingStatus } = await import("@/lib/offboarding.server");
    const newStatus = nextOffboardingStatus(
      existingEmp.offboarding_status,
      data.last_working_day,
      todayStr,
    );

    // 1. Update employee record
    const { error: empErr } = await db
      .from("employees")
      .update({
        resignation_date: data.resignation_date,
        last_working_day: data.last_working_day,
        exit_date: data.last_working_day,
        exit_reason: data.exit_reason,
        notice_period_days: data.notice_period_days,
        offboarding_status: newStatus,
      })
      .eq("id", data.employee_id);
    if (empErr) throw dbError(empErr, "Could not update employee details.");

    // 2. Scaffold F&F settlement draft
    const { upsertOffboardingSettlementCore } =
      await import("@/lib/fnf.server");
    const settlement = await upsertOffboardingSettlementCore(db, {
      employee_id: data.employee_id,
      resignation_date: data.resignation_date,
      last_working_day: data.last_working_day,
      exit_reason: data.exit_reason,
      notice_period_days: data.notice_period_days,
    });

    // 3. Populate clearances from catalog if not already populated
    const { data: existingClearances, error: existingClearErr } = await db
      .from("fnf_clearances")
      .select("id")
      .eq("settlement_id", settlement.id)
      .is("asset_assignment_id", null);
    if (existingClearErr)
      throw dbError(existingClearErr, "Could not load fnf clearances.");

    if (!existingClearances || existingClearances.length === 0) {
      const { data: catalog, error: catalogErr } = await db
        .from("clearance_checkpoints_catalog")
        .select("*")
        .order("sort_order", { ascending: true });
      if (catalogErr)
        throw dbError(
          catalogErr,
          "Could not load clearance checkpoints catalog.",
        );

      if (catalog && catalog.length > 0) {
        const rows = catalog.map((c) => ({
          settlement_id: settlement.id,
          checkpoint_name: c.title,
          department: c.department,
          status: "pending",
          recovery_amount: 0,
        }));
        const { error: insertErr } = await db
          .from("fnf_clearances")
          .insert(rows);
        if (insertErr)
          throw dbError(insertErr, "Could not save the fnf clearances.");
      }
    }

    // 4. Every asset the employee still holds becomes a "Return <asset>" checkpoint.
    const { error: assetSyncErr } = await db.rpc("sync_asset_clearances", {
      _employee: data.employee_id,
    });
    if (assetSyncErr)
      throw dbError(assetSyncErr, "Could not process fnf clearances.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "fnf_offboarding_initiated",
      entityType: "fnf_settlements",
      entityId: settlement.id,
      metadata: {
        employeeId: data.employee_id,
        resignationDate: data.resignation_date,
        lastWorkingDay: data.last_working_day,
        exitReason: data.exit_reason,
        noticePeriodDays: data.notice_period_days,
        offboardingStatus: newStatus,
      },
    });

    return { ok: true as const, settlementId: settlement.id };
  });

const CLEARANCE_STATUSES: readonly ClearanceStatus[] = [
  "pending",
  "cleared",
  "waived",
];

/**
 * EMP-07: the input of a clearance save. A recovery amount must be a real number of zero or
 * more: an empty or non-numeric value is refused instead of being saved as 0. Notes are only
 * written when sent; leaving them out keeps what is stored (they were wiped to null before).
 */
export function normalizeClearanceUpdateInput(input: {
  clearance_id: string;
  settlement_id: string;
  status: ClearanceStatus;
  recovery_amount: number | string;
  notes?: string | null;
}) {
  if (!input?.clearance_id) throw new Error("Clearance ID is required.");
  if (!input.settlement_id) throw new Error("Settlement ID is required.");
  if (!CLEARANCE_STATUSES.includes(input.status)) {
    throw new Error("Choose Pending, Cleared or Waived.");
  }
  const raw: unknown = input.recovery_amount;
  const amount =
    raw === null ||
    raw === undefined ||
    (typeof raw === "string" && raw.trim() === "")
      ? Number.NaN
      : Number(raw);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Enter a recovery amount of ₹0 or more.");
  }
  let notes: string | null | undefined;
  if (input.notes === undefined) notes = undefined;
  else notes = input.notes ? String(input.notes).trim() : null;
  return {
    clearance_id: String(input.clearance_id),
    settlement_id: String(input.settlement_id),
    status: input.status,
    recovery_amount: amount,
    notes,
  };
}

type ClearancePatch = {
  status?: ClearanceStatus;
  recovery_amount?: number;
  notes?: string | null;
};

/**
 * EMP-07: what a clearance save really changes. Amounts are compared to the paisa, because the
 * database returns numeric values as strings. An empty result means nothing changed.
 */
export function clearanceChanges(
  current: {
    status: string;
    recovery_amount: number | string | null;
    notes: string | null;
  },
  next: {
    status: ClearanceStatus;
    recovery_amount: number;
    notes?: string | null | undefined;
  },
): ClearancePatch {
  const paise = (v: unknown) => Math.round(Number(v ?? 0) * 100);
  const patch: ClearancePatch = {};
  if (current.status !== next.status) patch.status = next.status;
  if (paise(current.recovery_amount) !== paise(next.recovery_amount)) {
    patch.recovery_amount = next.recovery_amount;
  }
  if (next.notes !== undefined && (current.notes ?? null) !== next.notes) {
    patch.notes = next.notes;
  }
  return patch;
}

export const updateClearanceCheckpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(normalizeClearanceUpdateInput)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    await refuseOwnSettlement(db, data.settlement_id, context.userId);

    // Only a clearance that belongs to the settlement being acted on.
    const { data: current, error: curErr } = await db
      .from("fnf_clearances")
      .select("id, status, recovery_amount, notes")
      .eq("id", data.clearance_id)
      .eq("settlement_id", data.settlement_id)
      .maybeSingle();
    if (curErr) throw dbError(curErr, "Could not load fnf clearances.");
    if (!current)
      throw new Error("That clearance does not belong to this settlement.");

    const patch = clearanceChanges(current, data);
    const changed = Object.keys(patch).length > 0;
    // Status or amount: the settlement figures (or its clearance gate) changed.
    const figuresChanged = "status" in patch || "recovery_amount" in patch;

    if (changed) {
      const { data: updated, error: updErr } = await db
        .from("fnf_clearances")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", data.clearance_id)
        .eq("settlement_id", data.settlement_id)
        .select("id");
      if (updErr) throw dbError(updErr, "Could not load fnf clearances.");
      if (!updated?.length)
        throw new Error("That clearance does not belong to this settlement.");
    }

    // Recalculate total asset recovery on settlement
    const { data: allClearances, error: allErr } = await db
      .from("fnf_clearances")
      .select("recovery_amount")
      .eq("settlement_id", data.settlement_id);
    if (allErr) throw dbError(allErr, "Could not load fnf clearances.");

    const totalAssetRecovery = (allClearances ?? []).reduce(
      (sum, c) => sum + Number(c.recovery_amount || 0),
      0,
    );

    // Nothing changed: no write, no audit row, and a prepared settlement stays prepared.
    if (!changed) {
      return { ok: true as const, totalAssetRecovery, changed: false };
    }

    if (figuresChanged) {
      const { error: setUpdErr } = await db
        .from("fnf_settlements")
        .update({
          asset_recovery_amount: totalAssetRecovery,
          // The recovery total changed: an earlier preparation no longer covers it.
          prepared_by_user_id: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.settlement_id);
      if (setUpdErr)
        throw dbError(setUpdErr, "Could not update F&F settlements.");
    }

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "fnf_clearance_updated",
      entityType: "fnf_settlements",
      entityId: data.settlement_id,
      metadata: {
        clearanceId: data.clearance_id,
        status: data.status,
        recoveryAmount: data.recovery_amount,
        previousStatus: current.status,
        previousRecoveryAmount: Number(current.recovery_amount ?? 0),
        totalAssetRecovery,
        preparationCleared: figuresChanged,
      },
    });

    return { ok: true as const, totalAssetRecovery, changed: true };
  });

// ---------------------- SETTLEMENT CALCULATION ----------------------

export const calculateFnfDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { settlement_id: string }) => {
    if (!input.settlement_id) throw new Error("Settlement ID is required.");
    return { settlement_id: String(input.settlement_id) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);
    const { previewFnfDraftCore } = await import("@/lib/fnf.server");
    // REM-019 review 3: the preview uses the TDS stored with the draft.
    return previewFnfDraftCore(db, data.settlement_id);
  });

/**
 * Wave 4 item 3: the inputs of a settlement draft. A waiver needs a reason, and a Death or
 * Disability Exit needs the nominee or legal heir who receives the gratuity.
 */
function normalizeSaveFnfDraftInput(input: {
  settlement_id: string;
  notice_waived?: boolean;
  notice_waiver_reason?: string | null;
  gratuity_waived?: boolean;
  gratuity_waiver_reason?: string | null;
  exit_cause?: string | null;
  nominee_name?: string | null;
  nominee_relationship?: string | null;
  settlement_tds?: number;
  notes?: string | null;
}) {
  if (!input?.settlement_id) throw new Error("Settlement ID is required.");
  return {
    settlement_id: String(input.settlement_id),
    ...validateGratuityInputs(input),
    settlement_tds:
      input.settlement_tds !== undefined
        ? Math.max(0, Number(input.settlement_tds))
        : undefined,
    notes: input.notes ? String(input.notes).trim() : null,
  };
}

const FNF_DEATH_DISABILITY_NEEDS_UPDATE =
  "A death or disability exit cannot be recorded yet: it needs a database update (0129) that has not been applied. Ask the payroll owner to apply it.";

export const saveFnfDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(normalizeSaveFnfDraftInput)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    await requireHrPreparer(db, context.userId);

    // Which 0129 columns exist: read the row as it is, the same way the Notice Buyout check does.
    const { data: current, error: curErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .maybeSingle();
    if (curErr) throw dbError(curErr, "Could not load F&F settlements.");
    if (!current) throw new Error("Settlement not found.");
    const { assertNotOwnSettlement } = await import("@/lib/fnf.server");
    await assertNotOwnSettlement(db, current.employee_id, context.userId);
    const has0129 = "exit_cause" in current;
    if (data.exit_cause && !has0129)
      throw new Error(FNF_DEATH_DISABILITY_NEEDS_UPDATE);

    // A Death or Disability Exit skips the tenure rule. It is stored as gratuity_waived so the
    // preview and the finalise recompute (which read the stored flag) give the same figure.
    const tenureSkipped = data.gratuity_waived || data.exit_cause !== null;

    // 1. Recalculate with the flags and TDS entered on this form (SRV-01, SRV-02).
    const { calculateFnfDraftCore } = await import("@/lib/fnf.server");
    const calculated = await calculateFnfDraftCore(db, data.settlement_id, {
      noticeWaived: data.notice_waived,
      gratuityWaived: tenureSkipped,
      settlementTds: data.settlement_tds,
      // The cause entered on this form, not the one stored before this save (null clears it).
      exitCause: has0129 ? data.exit_cause : undefined,
    });

    // 2. Persist updated draft
    const update: Record<string, unknown> = {
      status: "draft",
      // Figures changed: an earlier preparation no longer covers them.
      prepared_by_user_id: null,
      notice_served_days: calculated.served_days,
      notice_shortfall_days: calculated.shortfall_days,
      notice_recovery_amount: calculated.notice_recovery_amount,
      notice_waived: data.notice_waived,
      notice_waiver_reason: data.notice_waiver_reason,
      prorated_salary_amount: calculated.prorated_salary_amount,
      prorated_payable_days: calculated.prorated_payable_days,
      encashed_days: calculated.total_leave_balance,
      leave_encashment_amount: calculated.leave_encashment_amount,
      gratuity_amount: calculated.gratuity_amount,
      gratuity_years: calculated.completed_years,
      gratuity_waived: tenureSkipped,
      asset_recovery_amount: calculated.asset_recovery_amount,
      settlement_tds: data.settlement_tds ?? calculated.settlement_tds,
      gross_settlement: calculated.gross_settlement,
      net_settlement: calculated.net_settlement,
      recovery_demand_amount: calculated.recovery_demand_amount,
      notes: data.notes,
      updated_at: new Date().toISOString(),
    };
    if (has0129) {
      update["exit_cause"] = data.exit_cause;
      update["nominee_name"] = data.nominee_name;
      update["nominee_relationship"] = data.nominee_relationship;
      update["gratuity_waiver_reason"] = data.gratuity_waiver_reason;
    }
    // The 0129 columns are not in the generated database types yet.
    const { error: updErr } = await looseFnfWrites(db)
      .from("fnf_settlements")
      .update(update)
      .eq("id", data.settlement_id);

    if (updErr) throw dbError(updErr, "Could not update F&F settlements.");

    // 3. Advance employee status to settlement_drafted
    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, offboarding_status")
      .eq("id", calculated.employee_id)
      .single();
    if (empErr) throw dbError(empErr, "Could not load employee details.");

    if (isArchivedStatus(emp?.offboarding_status)) {
      throw new Error(
        "Cannot modify draft: employee is already settled and archived.",
      );
    }

    const { error: statusErr } = await db
      .from("employees")
      .update({ offboarding_status: "settlement_drafted" })
      .eq("id", calculated.employee_id);
    if (statusErr)
      throw dbError(statusErr, "Could not update employee details.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "fnf_draft_saved",
      entityType: "fnf_settlements",
      entityId: data.settlement_id,
      metadata: {
        employeeId: calculated.employee_id,
        noticeWaived: data.notice_waived,
        noticeWaiverReason: data.notice_waiver_reason,
        gratuityWaived: data.gratuity_waived,
        // Before 0129 the audit log is the only place this reason is kept.
        gratuityWaiverReason: data.gratuity_waiver_reason,
        exitCause: data.exit_cause,
        nomineeName: data.nominee_name,
        nomineeRelationship: data.nominee_relationship,
        grossSettlement: calculated.gross_settlement,
        netSettlement: calculated.net_settlement,
        settlementTds: data.settlement_tds ?? calculated.settlement_tds,
      },
    });

    return { ok: true as const };
  });

export const finalizeAndSettleFnf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { settlement_id: string; owner_reason?: string | null }) => {
      if (!input.settlement_id) throw new Error("Settlement ID is required.");
      return {
        settlement_id: String(input.settlement_id),
        owner_reason: cleanReason(input.owner_reason),
      };
    },
  )
  .handler(async ({ data, context }) => {
    // REM-041 (finding a): org scope, not "any scope". The service-role write below cannot have the
    // database re-check the scope (auth.uid() is NULL there), so a team-scope grant must not pass.
    await requireOrgPermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const db = await admin();

    // Wave 4: the preparer confirming their own settlement (payroll owner only) gives a reason,
    // stored while the row is still a draft (a settled row is locked). Before 0129 it is kept in
    // the audit log only. finalizeAndSettleFnfCore still decides whether the self-confirm is allowed.
    const { data: current, error: currentErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .maybeSingle();
    if (currentErr)
      throw dbError(currentErr, "Could not load F&F settlements.");
    // The leaver never confirms their own exit, not even as the payroll owner. Checked before the
    // owner's reason is stored.
    if (current) {
      const { assertNotOwnSettlement } = await import("@/lib/fnf.server");
      await assertNotOwnSettlement(db, current.employee_id, context.userId);
    }
    const selfConfirm =
      !!current &&
      current.status !== "settled" &&
      current.prepared_by_user_id != null &&
      current.prepared_by_user_id === context.userId;
    if (selfConfirm) {
      const { readFnfOwnerFlag } = await import("@/lib/fnf.server");
      const isOwner = await readFnfOwnerFlag(db, context.userId);
      if (isOwner === true) {
        if (!data.owner_reason) throw new Error(OWNER_CONFIRM_REASON_REQUIRED);
        if ("owner_confirm_reason" in current) {
          const { error: reasonErr } = await looseFnfWrites(db)
            .from("fnf_settlements")
            .update({ owner_confirm_reason: data.owner_reason })
            .eq("id", data.settlement_id)
            .neq("status", "settled");
          if (reasonErr)
            throw dbError(
              reasonErr,
              "Could not save the reason for confirming.",
            );
        }
        const { recordCriticalAudit } =
          await import("@/lib/audit-events.server");
        await recordCriticalAudit(db, {
          actorUserId: context.userId,
          action: "fnf_owner_self_confirm_reason",
          entityType: "fnf_settlements",
          entityId: data.settlement_id,
          metadata: { reason: data.owner_reason },
        });
      }
    }

    const { finalizeAndSettleFnfCore } = await import("@/lib/fnf.server");
    return finalizeAndSettleFnfCore(db, data.settlement_id, context.userId);
  });

/**
 * Notice Buyout approval line (CONTEXT.md: Notice Buyout). Company-scope fnf.settle; who approved
 * comes from the session. The figure approved is the one stored on the draft.
 */
export const approveNoticeBuyout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { settlement_id: string; reason: string }) => {
    if (!input?.settlement_id) throw new Error("Settlement ID is required.");
    return {
      settlement_id: String(input.settlement_id),
      reason: String(input.reason ?? ""),
    };
  })
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can approve a Notice Buyout.",
    );
    const db = await admin();
    await refuseOwnSettlement(db, data.settlement_id, context.userId);
    const { recordNoticeBuyoutApproval } =
      await import("@/lib/offboarding.server");
    return recordNoticeBuyoutApproval(db, {
      settlementId: data.settlement_id,
      reason: data.reason,
      actorUserId: context.userId,
    });
  });

// ---------------------- PDF RENDERERS ----------------------

export const renderFnfStatementPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { settlement_id: string }) => {
    if (!input.settlement_id) throw new Error("Settlement ID is required.");
    return { settlement_id: String(input.settlement_id) };
  })
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: settlement, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .maybeSingle();
    if (setErr) throw dbError(setErr, "Could not load this F&F settlement.");
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee, error: empErr } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile, error: profileErr } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (profileErr)
      throw dbError(profileErr, "Could not load the company profile.");

    const { buildPdf, loadLogoBytes } = await import("@/lib/pdf.server");
    const lines: PdfLine[] = [];
    const logo = await loadLogoBytes(
      companyProfile?.logo_pdf_url || companyProfile?.logo_url,
    );
    if (logo) {
      lines.push({
        kind: "image",
        jpegBytes: logo.bytes,
        width: logo.width,
        height: logo.height,
      });
      lines.push({ kind: "gap", height: 4 });
    }
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 16,
      bold: true,
    });
    if (companyProfile?.brand_name) {
      lines.push({
        kind: "text",
        text: `(${companyProfile.brand_name})`,
        size: 10,
      });
    }
    const addr = [
      companyProfile?.address_line1,
      companyProfile?.city,
      companyProfile?.state,
    ]
      .filter(Boolean)
      .join(", ");
    if (addr) lines.push({ kind: "text", text: addr, size: 9 });

    lines.push({ kind: "gap", height: 6 });
    lines.push({
      kind: "text",
      text: "FULL & FINAL SETTLEMENT STATEMENT",
      size: 14,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: `Status: ${settlement.status.toUpperCase()}  |  Settled: ${settlement.settled_at?.slice(0, 10) || "DRAFT"}`,
      size: 9,
    });
    lines.push({ kind: "rule" });

    lines.push({
      kind: "text",
      text: `Employee: ${employee.name} (${employee.employee_code || "N/A"})`,
      size: 12,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: `Date of Joining: ${employee.join_date}   |   Last Working Day: ${settlement.last_working_day}`,
      size: 10,
    });
    lines.push({
      kind: "text",
      text: `Resignation Date: ${settlement.resignation_date}   |   Completed Tenure: ${settlement.gratuity_years} Years`,
      size: 10,
    });

    lines.push({ kind: "gap", height: 8 });
    lines.push({
      kind: "text",
      text: "1. EARNINGS & ACCRUALS",
      size: 11,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: `Prorated Salary (${settlement.prorated_payable_days} Days)............. ${formatMoney(Number(settlement.prorated_salary_amount))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Leave Encashment (${settlement.encashed_days} Days)............ ${formatMoney(Number(settlement.leave_encashment_amount))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Statutory Gratuity...................... ${formatMoney(Number(settlement.gratuity_amount))}`,
      size: 10,
      indent: 8,
    });

    lines.push({ kind: "rule" });
    lines.push({
      kind: "text",
      text: "2. RECOVERIES & DEDUCTIONS",
      size: 11,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: `Notice Buyout (${settlement.notice_shortfall_days} Days)............ ${formatMoney(Number(settlement.notice_recovery_amount))}${settlement.notice_waived ? " (WAIVED)" : ""}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Departmental Asset Recovery............. ${formatMoney(Number(settlement.asset_recovery_amount))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Tax Deducted at Source (TDS)............ ${formatMoney(Number(settlement.settlement_tds))}`,
      size: 10,
      indent: 8,
    });

    lines.push({ kind: "rule" });
    lines.push({
      kind: "text",
      text: `Gross Settlement: ${formatMoney(Number(settlement.gross_settlement))}`,
      size: 11,
      bold: true,
    });
    if (Number(settlement.recovery_demand_amount) > 0) {
      lines.push({
        kind: "text",
        text: `NET PAYABLE TO EMPLOYEE: ${formatMoney(0)}`,
        size: 12,
        bold: true,
      });
      lines.push({ kind: "gap", height: 4 });
      lines.push({
        kind: "text",
        text: `OUTSTANDING COMPANY RECOVERY DUE: ${formatMoney(Number(settlement.recovery_demand_amount))}`,
        size: 12,
        bold: true,
      });
      lines.push({
        kind: "text",
        text: "* Recoveries exceed earnings. Remit outstanding deficit to company account.",
        size: 9,
      });
    } else {
      lines.push({
        kind: "text",
        text: `NET DISBURSEMENT PAYABLE: ${formatMoney(Number(settlement.net_settlement))}`,
        size: 13,
        bold: true,
      });
    }

    lines.push({ kind: "gap", height: 16 });
    lines.push({
      kind: "text",
      text: "Authorized Signatory",
      size: 10,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: companyProfile?.signatory_name || "Head of People Operations",
      size: 9,
    });
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 9,
    });

    const pdfBytes = buildPdf(lines);
    return {
      pdfBase64: Buffer.from(pdfBytes).toString("base64"),
      filename: `FNF_Statement_${employee.name.replace(/\s+/g, "_")}.pdf`,
    };
  });

export const renderRelievingLetterPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { settlement_id: string }) => {
    if (!input.settlement_id) throw new Error("Settlement ID is required.");
    return { settlement_id: String(input.settlement_id) };
  })
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: settlement, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .maybeSingle();
    if (setErr) throw dbError(setErr, "Could not load this F&F settlement.");
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee, error: empErr } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile, error: profileErr } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (profileErr)
      throw dbError(profileErr, "Could not load the company profile.");

    const todayStr = formatLetterDate(new Date());

    const { buildPdf, loadLogoBytes } = await import("@/lib/pdf.server");
    const lines: PdfLine[] = [];
    const logo = await loadLogoBytes(
      companyProfile?.logo_pdf_url || companyProfile?.logo_url,
    );
    if (logo) {
      lines.push({
        kind: "image",
        jpegBytes: logo.bytes,
        width: logo.width,
        height: logo.height,
      });
      lines.push({ kind: "gap", height: 4 });
    }
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 16,
      bold: true,
    });
    if (companyProfile?.brand_name)
      lines.push({
        kind: "text",
        text: `(${companyProfile.brand_name})`,
        size: 10,
      });
    const addr = [
      companyProfile?.address_line1,
      companyProfile?.city,
      companyProfile?.state,
    ]
      .filter(Boolean)
      .join(", ");
    if (addr) lines.push({ kind: "text", text: addr, size: 9 });

    lines.push({ kind: "gap", height: 8 });
    lines.push({ kind: "text", text: `Date: ${todayStr}`, size: 10 });
    lines.push({ kind: "gap", height: 6 });
    const { data: clearanceRows, error: clearanceRowsErr } = await db
      .from("fnf_clearances")
      .select("status")
      .eq("settlement_id", settlement.id);
    if (clearanceRowsErr)
      throw dbError(clearanceRowsErr, "Could not load fnf clearances.");
    const letter = buildRelievingLetterText({
      employeeName: employee.name,
      employeeCode: employee.employee_code,
      companyName: companyProfile?.legal_name,
      joinDate: employee.join_date,
      relievingDate: settlement.last_working_day,
      recoveryDemandAmount: settlement.recovery_demand_amount,
      clearanceStatuses: (clearanceRows ?? []).map((c) => c.status),
    });
    lines.push({ kind: "text", text: letter.heading, size: 14, bold: true });
    lines.push({ kind: "rule" });

    lines.push({ kind: "text", text: letter.salutation, size: 11, bold: true });
    lines.push({ kind: "gap", height: 8 });

    for (const paragraph of letter.paragraphs) {
      lines.push({ kind: "text", text: paragraph, size: 10 });
      lines.push({ kind: "gap", height: 6 });
    }

    lines.push({ kind: "gap", height: 24 });
    lines.push({ kind: "text", text: "Sincerely,", size: 10 });
    lines.push({ kind: "gap", height: 8 });
    lines.push({
      kind: "text",
      text: companyProfile?.signatory_name || "Authorized Signatory",
      size: 11,
      bold: true,
    });
    lines.push({
      kind: "text",
      text:
        companyProfile?.signatory_designation || "Head of People Operations",
      size: 9,
    });
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 9,
    });

    const pdfBytes = buildPdf(lines);
    return {
      pdfBase64: Buffer.from(pdfBytes).toString("base64"),
      filename: `Relieving_Letter_${employee.name.replace(/\s+/g, "_")}.pdf`,
    };
  });

export const renderNoDuesCertificatePdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { settlement_id: string }) => {
    if (!input.settlement_id) throw new Error("Settlement ID is required.");
    return { settlement_id: String(input.settlement_id) };
  })
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: settlement, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .maybeSingle();
    if (setErr) throw dbError(setErr, "Could not load this F&F settlement.");
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee, error: empErr } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile, error: profileErr } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (profileErr)
      throw dbError(profileErr, "Could not load the company profile.");
    const { data: clearances, error: clearancesErr } = await db
      .from("fnf_clearances")
      .select("*")
      .eq("settlement_id", settlement.id);
    if (clearancesErr)
      throw dbError(clearancesErr, "Could not load fnf clearances.");

    const todayStr = new Date().toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    const { buildPdf, loadLogoBytes } = await import("@/lib/pdf.server");
    const lines: PdfLine[] = [];
    const logo = await loadLogoBytes(
      companyProfile?.logo_pdf_url || companyProfile?.logo_url,
    );
    if (logo) {
      lines.push({
        kind: "image",
        jpegBytes: logo.bytes,
        width: logo.width,
        height: logo.height,
      });
      lines.push({ kind: "gap", height: 4 });
    }
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 16,
      bold: true,
    });
    if (companyProfile?.brand_name)
      lines.push({
        kind: "text",
        text: `(${companyProfile.brand_name})`,
        size: 10,
      });

    lines.push({ kind: "gap", height: 6 });
    lines.push({
      kind: "text",
      text: "DEPARTMENTAL NO DUES CLEARANCE CERTIFICATE",
      size: 13,
      bold: true,
    });
    lines.push({ kind: "text", text: `Issued on: ${todayStr}`, size: 9 });
    lines.push({ kind: "rule" });

    lines.push({
      kind: "text",
      text: `Employee: ${employee.name} (${employee.employee_code || "N/A"})`,
      size: 11,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: `Last Working Day: ${settlement.last_working_day}   |   Settlement Ref: ${settlement.id.slice(0, 8)}`,
      size: 10,
    });

    lines.push({ kind: "gap", height: 8 });
    lines.push({
      kind: "text",
      text: "Departmental Sign-off Status:",
      size: 11,
      bold: true,
    });

    for (const c of clearances ?? []) {
      const statusText =
        c.status === "cleared"
          ? "[CLEARED]"
          : c.status === "waived"
            ? "[WAIVED]"
            : "[PENDING]";
      const recovery =
        Number(c.recovery_amount) > 0
          ? ` (Deduction: ${formatMoney(Number(c.recovery_amount))})`
          : "";
      lines.push({
        kind: "text",
        text: `${statusText.padEnd(10, " ")} ${c.department.padEnd(15, " ")} ${c.checkpoint_name}${recovery}`,
        size: 9,
        indent: 8,
      });
    }

    lines.push({ kind: "rule" });
    lines.push({
      kind: "text",
      text: "This certificate verifies that all institutional property, accounts, and financial dues have been successfully processed.",
      size: 9,
    });

    lines.push({ kind: "gap", height: 16 });
    lines.push({
      kind: "text",
      text: companyProfile?.signatory_name || "Authorized Signatory",
      size: 10,
      bold: true,
    });
    lines.push({
      kind: "text",
      text: companyProfile?.legal_name || "Company Legal Name",
      size: 9,
    });

    const pdfBytes = buildPdf(lines);
    return {
      pdfBase64: Buffer.from(pdfBytes).toString("base64"),
      filename: `No_Dues_Certificate_${employee.name.replace(/\s+/g, "_")}.pdf`,
    };
  });
