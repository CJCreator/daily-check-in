import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";
import {
  computeCompletedYears,
  computeGratuity,
  computeLeaveEncashment,
  computeNoticeRecovery,
  computeNoticeShortfall,
  computeFnfSettlement,
  DEFAULT_FNF_SETTINGS,
  alumniAccessUntil,
  alumniWindowOpen,
  isArchivedStatus,
  resolveDivisor,
  round2,
  type ClearanceCheckpointCatalog,
  type ClearanceStatus,
  type FnfClearance,
  type FnfSettings,
  type FnfSettlement,
} from "@/lib/fnf";
import {
  buildCodeTreatmentsSnapshot,
  buildSnapshot,
  computePayslip,
  ruleFor,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import { monthStart, monthEnd, isoDate } from "@/lib/month";
import { buildPdf, loadLogoBytes, type PdfLine } from "@/lib/pdf.server";
import { requirePermission } from "@/lib/authz.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/**
 * F56: an employee could generate their F&F statement, relieving/experience
 * certificate and no-dues certificate at any offboarding stage (even in
 * notice period, before anything is final) and forever after the D9 access
 * window. Only HR should ever see a draft; a non-HR caller may only pull
 * these once their own settlement is `settled` and their alumni access
 * window is still active.
 */
async function verifyHrOrSelf(
  context: any,
  employeeId: string,
  settlement: { status: string },
) {
  const { userId } = context;
  const db = await admin();
  const { data: roleRows } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  const isHr = ((roleRows ?? []) as { role: Role }[]).some(
    (r) => r.role === "hr_admin",
  );
  if (isHr) return;
  const { data: emp } = await db
    .from("employees")
    .select(
      "id, offboarding_status, last_working_day, exit_date, alumni_access_until",
    )
    .eq("user_id", userId)
    .maybeSingle();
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
  const { data: fnfSettings } = await db
    .from("fnf_settings")
    .select("alumni_portal_days")
    .eq("id", 1)
    .maybeSingle();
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

    if (empErr || !employee) return null;

    if (isArchivedStatus(employee.offboarding_status)) {
      const { data: fnfSettings } = await db
        .from("fnf_settings")
        .select("alumni_portal_days")
        .eq("id", 1)
        .maybeSingle();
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

    const { data: settlement } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("employee_id", employee.id)
      .maybeSingle();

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
    if (error) throw new Error(error.message);
    if (!data) return DEFAULT_FNF_SETTINGS;
    return {
      ...data,
      gratuity_min_years: Number(data.gratuity_min_years),
      gratuity_statutory_cap: Number(data.gratuity_statutory_cap),
    } as FnfSettings;
  });

export const saveFnfSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Partial<FnfSettings>) => {
    return {
      encashment_wage_basis:
        input.encashment_wage_basis === "gross_salary"
          ? ("gross_salary" as const)
          : ("basic_only" as const),
      encashment_divisor:
        input.encashment_divisor || ("standard_days" as const),
      default_notice_days: Math.max(0, Number(input.default_notice_days || 60)),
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
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "fnf.settle",
      "Only HR / Admin can perform this action.",
    );
    const db = await admin();
    const { error } = await db.from("fnf_settings").upsert({
      id: 1,
      ...data,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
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
    if (error) throw new Error(error.message);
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
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("clearance_checkpoints_catalog").insert({
        title: data.title,
        department: data.department,
        description: data.description,
        sort_order: data.sort_order,
      });
      if (error) throw new Error(error.message);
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
    const { error } = await db
      .from("clearance_checkpoints_catalog")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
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

    if (empErr) throw new Error(empErr.message);

    const empIds = (employees ?? []).map((e) => e.id);
    if (empIds.length === 0) return [];

    const { data: settlements, error: setErr } = await db
      .from("fnf_settlements")
      .select("*")
      .in("employee_id", empIds);
    if (setErr) throw new Error(setErr.message);

    const settlementMap = new Map(
      (settlements ?? []).map((s) => [s.employee_id, s]),
    );

    return (employees ?? []).map((e) => ({
      ...e,
      settlement: settlementMap.get(e.id) ?? null,
    }));
  });

export const initiateOffboarding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      employee_id: string;
      resignation_date: string;
      last_working_day: string;
      exit_reason?: string | null;
      notice_period_days?: number;
    }) => {
      if (!input.employee_id) throw new Error("Employee ID is required.");
      if (!input.resignation_date)
        throw new Error("Resignation date is required.");
      if (!input.last_working_day)
        throw new Error("Last working day is required.");
      return {
        employee_id: String(input.employee_id),
        resignation_date: String(input.resignation_date),
        last_working_day: String(input.last_working_day),
        exit_reason: input.exit_reason
          ? String(input.exit_reason).trim()
          : null,
        notice_period_days: Math.max(0, Number(input.notice_period_days || 60)),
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

    const { data: existingEmp } = await db
      .from("employees")
      .select("id, offboarding_status")
      .eq("id", data.employee_id)
      .single();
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
    if (empErr) throw new Error(empErr.message);

    // 2. Scaffold F&F settlement draft
    const { data: settlement, error: setErr } = await db
      .from("fnf_settlements")
      .upsert(
        {
          employee_id: data.employee_id,
          status: "draft",
          resignation_date: data.resignation_date,
          last_working_day: data.last_working_day,
          exit_reason: data.exit_reason,
          notice_required_days: data.notice_period_days,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "employee_id" },
      )
      .select("id")
      .single();
    if (setErr) throw new Error(setErr.message);

    // 3. Populate clearances from catalog if not already populated
    const { data: existingClearances } = await db
      .from("fnf_clearances")
      .select("id")
      .eq("settlement_id", settlement.id)
      .is("asset_assignment_id", null);

    if (!existingClearances || existingClearances.length === 0) {
      const { data: catalog } = await db
        .from("clearance_checkpoints_catalog")
        .select("*")
        .order("sort_order", { ascending: true });

      if (catalog && catalog.length > 0) {
        const rows = catalog.map((c) => ({
          settlement_id: settlement.id,
          checkpoint_name: c.title,
          department: c.department,
          status: "pending",
          recovery_amount: 0,
        }));
        await db.from("fnf_clearances").insert(rows);
      }
    }

    // 4. Every asset the employee still holds becomes a "Return <asset>" checkpoint.
    const { error: assetSyncErr } = await db.rpc("sync_asset_clearances", {
      _employee: data.employee_id,
    });
    if (assetSyncErr) throw new Error(assetSyncErr.message);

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

export const updateClearanceCheckpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      clearance_id: string;
      settlement_id: string;
      status: ClearanceStatus;
      recovery_amount: number;
      notes?: string | null;
    }) => {
      if (!input.clearance_id) throw new Error("Clearance ID is required.");
      if (!input.settlement_id) throw new Error("Settlement ID is required.");
      return {
        clearance_id: String(input.clearance_id),
        settlement_id: String(input.settlement_id),
        status: input.status,
        recovery_amount: Math.max(0, Number(input.recovery_amount || 0)),
        notes: input.notes ? String(input.notes).trim() : null,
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

    // Only update a clearance that belongs to the settlement being acted on.
    const { data: updated, error: updErr } = await db
      .from("fnf_clearances")
      .update({
        status: data.status,
        recovery_amount: data.recovery_amount,
        notes: data.notes,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.clearance_id)
      .eq("settlement_id", data.settlement_id)
      .select("id");
    if (updErr) throw new Error(updErr.message);
    if (!updated?.length)
      throw new Error("That clearance does not belong to this settlement.");

    // Recalculate total asset recovery on settlement
    const { data: allClearances } = await db
      .from("fnf_clearances")
      .select("recovery_amount")
      .eq("settlement_id", data.settlement_id);

    const totalAssetRecovery = (allClearances ?? []).reduce(
      (sum, c) => sum + Number(c.recovery_amount || 0),
      0,
    );

    await db
      .from("fnf_settlements")
      .update({
        asset_recovery_amount: totalAssetRecovery,
        // The recovery total changed: an earlier preparation no longer covers it.
        prepared_by_user_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.settlement_id);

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
        totalAssetRecovery,
      },
    });

    return { ok: true as const, totalAssetRecovery };
  });

// ---------------------- SETTLEMENT CALCULATION ----------------------

/**
 * F46: factored out of calculateFnfDraft's handler so finalizeAndSettleFnfCore
 * can recompute-and-compare against the stored draft using the *same* `db`
 * it was given (an in-memory test double in unit tests, the real admin
 * client in production) instead of each caller reaching for its own
 * ambient/module-level client.
 */
export async function calculateFnfDraftCore(
  db: AdminClient,
  settlementId: string,
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) throw new Error(setErr.message);

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw new Error(empErr.message);

  const { data: fnfSettings } = await db
    .from("fnf_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  const settings = fnfSettings ?? DEFAULT_FNF_SETTINGS;

  const { data: clearances } = await db
    .from("fnf_clearances")
    .select("*")
    .eq("settlement_id", settlement.id);

  // F38: summing every leave_balances row for the employee double-counted
  // a day carried into the next year (once in that year's closing balance,
  // once as the next year's carried-forward) and included lapsed years.
  // A day is only ever "current" in the calendar year of the exit date —
  // use only that year's row per code (F15's composite key).
  const exitYear = Number(settlement.last_working_day.slice(0, 4));
  const { data: leaveBal } = await db
    .from("leave_balances")
    .select("accrued_days, used_days, carried_forward_days")
    .eq("employee_id", employee.id)
    .eq("year", exitYear);

  const totalLeaveBalance = (leaveBal ?? []).reduce(
    (sum, b) =>
      sum +
      Number(b.accrued_days || 0) +
      Number(b.carried_forward_days || 0) -
      Number(b.used_days || 0),
    0,
  );

  // Fetch salary rules and resolve the employee's team rule (O2)
  const { data: salaryRules } = await db.from("salary_rules").select("*");
  const ruleSnapshot = buildSnapshot(salaryRules ?? []);
  const employeeRule = ruleFor(ruleSnapshot, employee.team_id);
  const basicPercentage = employeeRule.basic_percentage;
  const standardDays = employeeRule.standard_days_per_period;

  const baseSalary = Number(employee.base_salary || 0);
  const basicWage = round2((baseSalary * basicPercentage) / 100);

  // 1. Notice period calculation
  const resDate = new Date(settlement.resignation_date + "T00:00:00Z");
  const lwdDate = new Date(settlement.last_working_day + "T00:00:00Z");
  const servedDays = Math.max(
    0,
    Math.floor(
      (lwdDate.getTime() - resDate.getTime()) / (1000 * 60 * 60 * 24),
    ) + 1,
  );
  const requiredDays =
    settlement.notice_required_days || settings.default_notice_days;
  const shortfallDays = computeNoticeShortfall(requiredDays, servedDays);

  const divisor = resolveDivisor({
    divisorType: settings.encashment_divisor as any,
    standardDays,
    calendarDaysInMonth: standardDays,
  });

  const noticeRecovery = computeNoticeRecovery({
    grossSalary: baseSalary,
    shortfallDays,
    divisor,
    waived: settlement.notice_waived,
  });

  // 2. Gratuity calculation
  const { completedYears, roundedYears } = computeCompletedYears(
    employee.join_date,
    settlement.last_working_day,
  );
  const gratuity = computeGratuity({
    basicWage,
    completedYears,
    roundedYears,
    minYears: Number(settings.gratuity_min_years),
    statutoryCap: Number(settings.gratuity_statutory_cap),
    daysMultiplier: settings.gratuity_days_multiplier,
    monthDivisor: settings.gratuity_month_divisor,
    forceWaiveTenure: settlement.gratuity_waived,
  });

  // 3. Prorated salary for exit month up to LWD (O1: Single source for exit month)
  // Check whether an issued payslip in a finalized/published payroll run covers the exit period up to LWD
  const { data: lockedRuns } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", settlement.last_working_day)
    .gte("period_end", settlement.last_working_day)
    .in("status", ["finalized", "published"]);

  let lockedSlip: any = null;
  if (lockedRuns && lockedRuns.length > 0) {
    const { data: slip } = await db
      .from("payslips")
      .select("id")
      .eq("employee_id", employee.id)
      .in(
        "payroll_run_id",
        lockedRuns.map((r: any) => r.id),
      )
      .maybeSingle();
    lockedSlip = slip;
  }

  const exitMonthAlreadyPaid = Boolean(lockedSlip);

  // F25/D1: the exit month's pay used to be a flat
  // min(standardDays, day-of-LWD)/standardDays fraction of base, with no
  // regard for Loss of Pay or unpaid leave in that stretch — unlike every
  // other month, which goes through computePayslip. Feed it the same
  // attendance and code-treatment inputs calculatePayrollRun uses so the
  // exit month is priced identically to a normal payroll month.
  let proratedPayableDays = 0;
  let proratedSalary = 0;
  if (!exitMonthAlreadyPaid) {
    const monthKey = settlement.last_working_day.slice(0, 7);
    const exitMonthStart = isoDate(monthStart(monthKey));
    const exitMonthEndFull = isoDate(monthEnd(monthKey));
    const scopeStart =
      employee.join_date > exitMonthStart ? employee.join_date : exitMonthStart;
    const scopedDays = Math.max(
      0,
      Math.round(
        (Date.parse(`${settlement.last_working_day}T00:00:00Z`) -
          Date.parse(`${scopeStart}T00:00:00Z`)) /
          86_400_000,
      ) + 1,
    );
    const fullPeriod =
      scopeStart === exitMonthStart &&
      settlement.last_working_day === exitMonthEndFull;

    const { data: exitMonthCodes } = await db
      .from("attendance_codes")
      .select("id, short_code, payroll_treatment, day_weight");
    const codeTreatmentMap: CodeTreatmentMap = {};
    for (const c of buildCodeTreatmentsSnapshot(
      (exitMonthCodes ?? []) as any[],
    )) {
      codeTreatmentMap[c.shortCode] = {
        treatment: c.treatment as PayrollTreatment,
        ...(c.weight != null ? { weight: c.weight } : {}),
      };
    }
    const shortById = new Map(
      ((exitMonthCodes ?? []) as any[]).map((c) => [
        c.id as string,
        c.short_code as string,
      ]),
    );

    const { data: exitMonthEntries } = await db
      .from("attendance_entries")
      .select("code_id, approval_state")
      .eq("employee_id", employee.id)
      .gte("date", scopeStart)
      .lte("date", settlement.last_working_day);
    const approvedCodes = (exitMonthEntries ?? [])
      .filter((e: any) => e.approval_state === "approved")
      .map((e: any) => shortById.get(e.code_id))
      .filter((c): c is string => Boolean(c));

    const exitMonthSlip = computePayslip({
      approvedCodes,
      scopedDays,
      baseSalary,
      rule: employeeRule,
      isPfEligible: employee.is_pf_eligible,
      pfCapped: employee.pf_capped,
      isEsiEligible: employee.is_esi_eligible,
      codeTreatmentMap,
      fullPeriod,
    });
    proratedPayableDays = exitMonthSlip.payable_days;
    proratedSalary = exitMonthSlip.gross_pay;
  }

  // 4. Leave encashment
  const encashmentWageBasis =
    settings.encashment_wage_basis === "gross_salary" ? baseSalary : basicWage;
  const leaveEncashment = computeLeaveEncashment({
    encashedDays: totalLeaveBalance,
    wageBasisAmount: encashmentWageBasis,
    divisor,
  });

  // 5. Total clearances recovery
  const assetRecovery = (clearances ?? []).reduce(
    (sum, c) => sum + Number(c.recovery_amount || 0),
    0,
  );

  // 6. TDS: current monthly TDS or 0
  const settlementTds = Number(employee.monthly_tds || 0);

  // 7. Overall settlement numbers
  const totals = computeFnfSettlement({
    proratedSalary,
    leaveEncashment,
    gratuity,
    noticeRecovery,
    assetRecovery,
    settlementTds,
  });

  return {
    settlement_id: settlement.id,
    employee_id: employee.id,
    employee_name: employee.name,
    resignation_date: settlement.resignation_date,
    last_working_day: settlement.last_working_day,
    served_days: servedDays,
    required_notice_days: requiredDays,
    shortfall_days: shortfallDays,
    notice_recovery_amount: noticeRecovery,
    notice_waived: settlement.notice_waived,
    completed_years: roundedYears,
    gratuity_amount: gratuity,
    gratuity_waived: settlement.gratuity_waived,
    prorated_payable_days: proratedPayableDays,
    prorated_salary_amount: proratedSalary,
    exit_month_already_paid: exitMonthAlreadyPaid,
    basic_percentage: basicPercentage,
    standard_days: standardDays,
    total_leave_balance: totalLeaveBalance,
    leave_encashment_amount: leaveEncashment,
    asset_recovery_amount: assetRecovery,
    settlement_tds: settlementTds,
    gross_settlement: totals.grossSettlement,
    net_settlement: totals.netSettlement,
    recovery_demand_amount: totals.recoveryDemandAmount,
    total_earnings: totals.totalEarnings,
    total_recoveries: totals.totalRecoveries,
    clearances: clearances ?? [],
  };
}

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
    return calculateFnfDraftCore(db, data.settlement_id);
  });

export const saveFnfDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      settlement_id: string;
      notice_waived?: boolean;
      notice_waiver_reason?: string | null;
      gratuity_waived?: boolean;
      settlement_tds?: number;
      notes?: string | null;
    }) => {
      if (!input.settlement_id) throw new Error("Settlement ID is required.");
      return {
        settlement_id: String(input.settlement_id),
        notice_waived: Boolean(input.notice_waived),
        notice_waiver_reason: input.notice_waiver_reason
          ? String(input.notice_waiver_reason).trim()
          : null,
        gratuity_waived: Boolean(input.gratuity_waived),
        settlement_tds:
          input.settlement_tds !== undefined
            ? Math.max(0, Number(input.settlement_tds))
            : undefined,
        notes: input.notes ? String(input.notes).trim() : null,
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

    // 1. Recalculate with updated flags
    const calculated = await calculateFnfDraftCore(db, data.settlement_id);

    // 2. Persist updated draft
    const { error: updErr } = await db
      .from("fnf_settlements")
      .update({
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
        gratuity_waived: data.gratuity_waived,
        asset_recovery_amount: calculated.asset_recovery_amount,
        settlement_tds: data.settlement_tds ?? calculated.settlement_tds,
        gross_settlement: calculated.gross_settlement,
        net_settlement: calculated.net_settlement,
        recovery_demand_amount: calculated.recovery_demand_amount,
        notes: data.notes,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.settlement_id);

    if (updErr) throw new Error(updErr.message);

    // 3. Advance employee status to settlement_drafted
    const { data: emp } = await db
      .from("employees")
      .select("id, offboarding_status")
      .eq("id", calculated.employee_id)
      .single();

    if (isArchivedStatus(emp?.offboarding_status)) {
      throw new Error(
        "Cannot modify draft: employee is already settled and archived.",
      );
    }

    await db
      .from("employees")
      .update({ offboarding_status: "settlement_drafted" })
      .eq("id", calculated.employee_id);

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "fnf_draft_saved",
      entityType: "fnf_settlements",
      entityId: data.settlement_id,
      metadata: {
        employeeId: calculated.employee_id,
        noticeWaived: data.notice_waived,
        gratuityWaived: data.gratuity_waived,
        grossSettlement: calculated.gross_settlement,
        netSettlement: calculated.net_settlement,
        settlementTds: data.settlement_tds ?? calculated.settlement_tds,
      },
    });

    return { ok: true as const };
  });

/**
 * Two steps (D11, 0084). The first call prepares: it records the preparer and locks nothing.
 * A different HR or Admin user's call confirms and settles. `userDb` is the signed-in client,
 * so the 0084 trigger checks auth.uid(); the admin client is the default for tests.
 */
export async function finalizeAndSettleFnfCore(
  db: AdminClient,
  settlementId: string,
  actorUserId?: string,
  userDb: Pick<AdminClient, "from"> = db,
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) throw new Error(setErr.message);

  if (settlement.status === "settled") {
    throw new Error("This F&F settlement is already finalized and locked.");
  }

  const { data: employee } = await db
    .from("employees")
    .select("id, offboarding_status, user_id")
    .eq("id", settlement.employee_id)
    .single();

  if (isArchivedStatus(employee?.offboarding_status)) {
    throw new Error(
      "Cannot finalize settlement: employee is already settled and archived.",
    );
  }
  const allowedSettleStatuses = ["settlement_drafted", "clearance_pending"];
  if (
    employee?.offboarding_status &&
    !allowedSettleStatuses.includes(employee.offboarding_status)
  ) {
    throw new Error(
      `Cannot finalize settlement from status '${employee.offboarding_status}'. Settlement must be drafted first.`,
    );
  }

  // Clearance gate: refuse while any fnf_clearances row is pending
  const { data: clearances } = await db
    .from("fnf_clearances")
    .select("id, checkpoint_name, status")
    .eq("settlement_id", settlement.id);

  const pendingClearances = (clearances ?? []).filter(
    (c: any) => c.status === "pending",
  );
  if (pendingClearances.length > 0) {
    const names = pendingClearances
      .map((c: any) => c.checkpoint_name)
      .join(", ");
    throw new Error(
      `Cannot finalize settlement: clearance checkpoints are still pending (${names}). All checkpoints must be cleared or waived first.`,
    );
  }

  // Block settle with pending leave on or before LWD
  const { data: pendingPreLwd } = await db
    .from("leave_requests")
    .select("id, date")
    .eq("employee_id", settlement.employee_id)
    .lte("date", settlement.last_working_day)
    .eq("status", "pending");

  if (pendingPreLwd && pendingPreLwd.length > 0) {
    const dates = pendingPreLwd.map((r: any) => r.date).join(", ");
    throw new Error(
      `Cannot finalize settlement: pending leave request(s) exist on or before Last Working Day (${dates}). Please resolve or withdraw them first.`,
    );
  }

  // Block a double payment of the exit month: a draft payroll run for that month that already
  // holds this person's payslip would pay the month again if the settlement also pays it.
  if (Number(settlement.prorated_salary_amount) > 0) {
    const { data: draftRuns } = await db
      .from("payroll_runs")
      .select("id")
      .lte("period_start", settlement.last_working_day)
      .gte("period_end", settlement.last_working_day)
      .eq("status", "draft");
    if (draftRuns && draftRuns.length > 0) {
      const { data: draftSlip } = await db
        .from("payslips")
        .select("id")
        .eq("employee_id", settlement.employee_id)
        .in(
          "payroll_run_id",
          draftRuns.map((r: any) => r.id),
        )
        .limit(1);
      if (draftSlip && draftSlip.length > 0) {
        throw new Error(
          "Cannot finalize settlement: this employee's exit month is still in a draft payroll run and this settlement also pays that month. Finalize that payroll run first and re-draft the settlement, or remove the employee from the run.",
        );
      }
    }
  }

  // F46: editing a clearance's recovery_amount updated asset_recovery_amount
  // but not the drafted net, and finalize never recomputed — so the settled
  // net could be stale relative to the clearances actually on file.
  // Recompute from current inputs and refuse if it disagrees with the draft
  // (force an explicit re-draft rather than silently paying a stale figure).
  const recomputed = await calculateFnfDraftCore(db, settlement.id);
  if (round2(recomputed.net_settlement) !== round2(settlement.net_settlement)) {
    throw new Error(
      `This settlement's net (${settlement.net_settlement}) no longer matches what current inputs compute (${recomputed.net_settlement}) — a clearance or attendance change since the draft was saved. Re-draft the settlement before finalizing.`,
    );
  }

  if (!actorUserId) {
    throw new Error("Sign in to finalize a full and final settlement.");
  }

  // First step: record the preparer. Nothing else changes until a different user confirms.
  if (settlement.prepared_by_user_id == null) {
    const { error: prepErr } = await userDb
      .from("fnf_settlements")
      .update({
        prepared_by_user_id: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", settlement.id);
    if (prepErr) throw new Error(prepErr.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId,
        action: "fnf_prepared",
        entityType: "fnf_settlements",
        entityId: settlement.id,
        metadata: {
          settlementId: settlement.id,
          employeeId: settlement.employee_id,
        },
      },
      { critical: true },
    );
    return { ok: true as const, stage: "prepared" as const };
  }
  if (settlement.prepared_by_user_id === actorUserId) {
    throw new Error(
      "The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.",
    );
  }

  const settledAt = new Date().toISOString();

  // 1. Lock settlement (second person: the 0084 trigger checks auth.uid() on this path)
  const { error: lockErr } = await userDb
    .from("fnf_settlements")
    .update({
      status: "settled",
      settled_at: settledAt,
      updated_at: settledAt,
      confirmed_by_user_id: actorUserId,
    })
    .eq("id", settlement.id);
  if (lockErr) throw new Error(lockErr.message);

  // 2. Deactivate the employee and open the alumni window (D6). The login is
  // not banned here: the daily alumni-expiry job bans it once the window ends.
  const { data: fnfSettings } = await db
    .from("fnf_settings")
    .select("alumni_portal_days")
    .eq("id", 1)
    .maybeSingle();
  const allowedDays =
    fnfSettings?.alumni_portal_days ?? DEFAULT_FNF_SETTINGS.alumni_portal_days;
  const { error: alumniErr } = await db
    .from("employees")
    .update({
      offboarding_status: "alumni",
      alumni_access_until: alumniAccessUntil(settledAt, allowedDays),
      active: false,
      exit_date: settlement.last_working_day,
    })
    .eq("id", settlement.employee_id);
  if (alumniErr) throw new Error(alumniErr.message);

  // 3. Auto-cancel pending leave requests after LWD
  const { data: pendingRequests } = await db
    .from("leave_requests")
    .select("id, employee_id, date")
    .eq("employee_id", settlement.employee_id)
    .gt("date", settlement.last_working_day)
    .eq("status", "pending");

  if (pendingRequests && pendingRequests.length > 0) {
    const { syncRequest } = await import("@/lib/chain-flow.server");
    const { notifyRunsReady } = await import("@/lib/notify.server");
    for (const req of pendingRequests) {
      await db.from("leave_request_events").insert({
        request_id: req.id,
        stage_order: null,
        action: "withdrawn",
        actor_employee_id: settlement.employee_id,
        comment: "Auto-withdrawn upon Full & Final settlement",
      });
      await syncRequest(db, req.id, "withdrawn");
      await notifyRunsReady(db, req as { employee_id: string; date: string });
    }
  }

  if (actorUserId) {
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId,
        action: "finalize_fnf_settlement",
        entityType: "fnf_settlements",
        entityId: settlement.id,
        metadata: {
          settlementId: settlement.id,
          employeeId: settlement.employee_id,
          settledAt,
        },
      },
      { critical: true },
    );
  }

  return { ok: true as const, stage: "settled" as const, settledAt };
}

export const finalizeAndSettleFnf = createServerFn({ method: "POST" })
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
    return finalizeAndSettleFnfCore(
      db,
      data.settlement_id,
      context.userId,
      context.supabase,
    );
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
    const { data: settlement } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .single();
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .single();
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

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
      text: `Notice Shortfall (${settlement.notice_shortfall_days} Days)............ ${formatMoney(Number(settlement.notice_recovery_amount))}${settlement.notice_waived ? " (WAIVED)" : ""}`,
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
    const { data: settlement } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .single();
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .single();
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    const todayStr = new Date().toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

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
    lines.push({
      kind: "text",
      text: "RELIEVING & EXPERIENCE CERTIFICATE",
      size: 14,
      bold: true,
    });
    lines.push({ kind: "rule" });

    lines.push({
      kind: "text",
      text: "TO WHOMSOEVER IT MAY CONCERN",
      size: 11,
      bold: true,
    });
    lines.push({ kind: "gap", height: 8 });

    lines.push({
      kind: "text",
      text: `This is to certify that ${employee.name} (Employee Code: ${employee.employee_code || "N/A"}) was employed with ${companyProfile?.legal_name || "the Company"} from ${employee.join_date} to ${settlement.last_working_day}.`,
      size: 10,
    });
    lines.push({ kind: "gap", height: 6 });

    lines.push({
      kind: "text",
      text: `During their tenure with the organization, they served diligently and has been officially relieved of all professional responsibilities with effect from the close of business hours on ${settlement.last_working_day}.`,
      size: 10,
    });
    lines.push({ kind: "gap", height: 6 });

    lines.push({
      kind: "text",
      text: "All organizational assets and company dues have been reconciled, and the employee holds no outstanding liabilities toward the company.",
      size: 10,
    });
    lines.push({ kind: "gap", height: 6 });

    lines.push({
      kind: "text",
      text: "We appreciate their contributions during their association with us and wish them the very best in their future professional endeavors.",
      size: 10,
    });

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
    const { data: settlement } = await db
      .from("fnf_settlements")
      .select("*")
      .eq("id", data.settlement_id)
      .single();
    if (!settlement) throw new Error("Settlement not found");
    await verifyHrOrSelf(context, settlement.employee_id, settlement);

    const { data: employee } = await db
      .from("employees")
      .select("*")
      .eq("id", settlement.employee_id)
      .single();
    if (!employee)
      throw new Error("Employee record not found for this settlement.");
    const { data: companyProfile } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    const { data: clearances } = await db
      .from("fnf_clearances")
      .select("*")
      .eq("settlement_id", settlement.id);

    const todayStr = new Date().toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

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
