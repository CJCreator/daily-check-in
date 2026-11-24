import {
  computeCompletedYears,
  computeGratuity,
  computeLeaveEncashment,
  computeNoticeRecovery,
  computeNoticeShortfall,
  computeFnfSettlement,
  DEFAULT_FNF_SETTINGS,
  alumniAccessUntil,
  isArchivedStatus,
  resolveDivisor,
  round2,
} from "@/lib/fnf";
import {
  buildCodeTreatmentsSnapshot,
  buildSnapshot,
  computePayslip,
  isWeekOff,
  ruleFor,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import { monthStart, monthEnd, isoDate } from "@/lib/month";
import {
  holidayDatesForEmployee,
  payrollCalendarForEmployee,
} from "@/lib/holidays";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

// Plain F&F settlement calculation. It takes the database client as its first
// argument and never reads the environment (REM-007 D1/D2), so unit tests drive
// it with the in-memory client.

/**
 * REM-019 (SRV-28): the scaffold step of initiateOffboarding. Re-running it
 * for the same employee updates the draft in place. `prepared_by_user_id` is
 * part of that update; the existing preparation no longer covers a changed
 * offboarding, so the four-eyes step must be taken again.
 */
export async function upsertOffboardingSettlementCore(
  db: AdminClient,
  input: {
    employee_id: string;
    resignation_date: string;
    last_working_day: string;
    exit_reason: string | null;
    notice_period_days: number;
  },
): Promise<{ id: string }> {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .upsert(
      {
        employee_id: input.employee_id,
        status: "draft",
        // SRV-28: a re-run changes the offboarding, so an earlier preparation no longer covers it.
        prepared_by_user_id: null,
        resignation_date: input.resignation_date,
        last_working_day: input.last_working_day,
        exit_reason: input.exit_reason,
        notice_required_days: input.notice_period_days,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id" },
    )
    .select("id")
    .single();
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
  return settlement as { id: string };
}

/**
 * F46: factored out of calculateFnfDraft's handler so finalizeAndSettleFnfCore
 * can recompute-and-compare against the stored draft using the *same* `db`
 * it was given (an in-memory test double in unit tests, the real admin
 * client in production) instead of each caller reaching for its own
 * ambient/module-level client.
 */
/**
 * Figures the HR user has just entered on the draft form. They take effect in the
 * computation, not only in the saved row (REM-019, SRV-01/SRV-02).
 */
export type FnfDraftOverrides = {
  noticeWaived?: boolean | undefined;
  gratuityWaived?: boolean | undefined;
  settlementTds?: number | undefined;
};

export async function calculateFnfDraftCore(
  db: AdminClient,
  settlementId: string,
  overrides: FnfDraftOverrides = {},
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw dbError(empErr, "Could not load employee details.");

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
  // Ticket 09: Comp-Off days (CCL / is_comp_off_credit_target) are strictly
  // excluded from leave encashment calculations.
  const exitYear = Number(settlement.last_working_day.slice(0, 4));
  const { data: allCodes } = await db
    .from("attendance_codes")
    .select("id, short_code, is_comp_off_credit_target");
  const compOffCodeIds = new Set(
    (allCodes ?? [])
      .filter((c: any) => c.is_comp_off_credit_target || c.short_code === "CCL")
      .map((c: any) => c.id),
  );

  const { data: leaveBal } = await db
    .from("leave_balances")
    .select("code_id, accrued_days, used_days, carried_forward_days")
    .eq("employee_id", employee.id)
    .eq("year", exitYear);

  const totalLeaveBalance = (leaveBal ?? []).reduce((sum, b: any) => {
    if (b.code_id && compOffCodeIds.has(b.code_id)) {
      return sum;
    }
    return (
      sum +
      Number(b.accrued_days || 0) +
      Number(b.carried_forward_days || 0) -
      Number(b.used_days || 0)
    );
  }, 0);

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
  // SRV-07: an explicit 0 contractual notice is a real value, not "unset".
  const requiredDays =
    settlement.notice_required_days ?? settings.default_notice_days;
  const shortfallDays = computeNoticeShortfall(requiredDays, servedDays);

  const divisor = resolveDivisor({
    divisorType: settings.encashment_divisor as any,
    standardDays,
    calendarDaysInMonth: standardDays,
  });

  // SRV-01: a waiver entered on the form applies to this save, not the previous one.
  const noticeWaived = overrides.noticeWaived ?? settlement.notice_waived;
  const gratuityWaived = overrides.gratuityWaived ?? settlement.gratuity_waived;

  const noticeRecovery = computeNoticeRecovery({
    grossSalary: baseSalary,
    shortfallDays,
    divisor,
    waived: noticeWaived,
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
    forceWaiveTenure: gratuityWaived,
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
  let exitMonthSlip: any = null;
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
      .select("date, code_id, approval_state")
      .eq("employee_id", employee.id)
      .gte("date", scopeStart)
      .lte("date", settlement.last_working_day);
    const approvedEntries = (exitMonthEntries ?? []).filter(
      (e: any) => e.approval_state === "approved",
    );
    const approvedCodes = approvedEntries
      .map((e: any) => shortById.get(e.code_id))
      .filter((c): c is string => Boolean(c));

    // SRV-03: payroll adds the implicit PH (holiday) and WO (week-off) codes for
    // unmarked days (calculatePayrollRun, payroll.functions.ts). Without them
    // every unmarked weekend in the exit month was priced as Loss of Pay.
    const { data: exitMonthHolidays } = await db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", exitMonthStart)
      .lte("date", exitMonthEndFull);
    const holidayRows = ((exitMonthHolidays ?? []) as any[]).map((h) => ({
      date: h.date as string,
      location_id: (h.location_id ?? null) as string | null,
    }));
    const periodDates: string[] = [];
    for (
      let ms = Date.parse(`${exitMonthStart}T00:00:00Z`);
      ms <= Date.parse(`${exitMonthEndFull}T00:00:00Z`);
      ms += 86_400_000
    ) {
      periodDates.push(new Date(ms).toISOString().slice(0, 10));
    }
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start: scopeStart,
      countUntil: settlement.last_working_day,
      markedDates: new Set(approvedEntries.map((e: any) => e.date as string)),
      holidayDates: holidayDatesForEmployee(holidayRows, employee.location_id),
      isWeekOff: (d) =>
        isWeekOff(
          d,
          employeeRule.week_off_pattern,
          employeeRule.custom_week_off_days,
        ),
    });

    exitMonthSlip = computePayslip({
      approvedCodes: [...approvedCodes, ...calendar.implicitCodes],
      scopedDays,
      baseSalary,
      rule: employeeRule,
      isPfEligible: employee.is_pf_eligible,
      pfCapped: employee.pf_capped,
      isEsiEligible: employee.is_esi_eligible,
      codeTreatmentMap,
      fullPeriod,
      calendarDaysInPeriod: periodDates.length,
      workingDaysInPeriod: calendar.workingDaysInPeriod,
      periodMonth: parseInt(monthKey.slice(5, 7), 10),
      gender: (employee as any).gender ?? null,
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
  // SRV-02: an HR override entered on the form replaces the monthly TDS for this draft.
  const settlementTds =
    overrides.settlementTds ?? Number(employee.monthly_tds || 0);

  // 7. Overall settlement numbers
  const totals = computeFnfSettlement({
    proratedSalary,
    leaveEncashment,
    gratuity,
    noticeRecovery,
    assetRecovery,
    settlementTds,
  });

  let preparerName: string | null = null;
  if (settlement.prepared_by_user_id) {
    const { data: prepEmp } = await db
      .from("employees")
      .select("name")
      .eq("user_id", settlement.prepared_by_user_id)
      .maybeSingle();
    preparerName = prepEmp?.name ?? settlement.prepared_by_user_id;
  }

  return {
    settlement_id: settlement.id,
    employee_id: employee.id,
    employee_name: employee.name,
    prepared_by_user_id: settlement.prepared_by_user_id ?? null,
    preparer_name: preparerName,
    resignation_date: settlement.resignation_date,
    last_working_day: settlement.last_working_day,
    served_days: servedDays,
    required_notice_days: requiredDays,
    shortfall_days: shortfallDays,
    notice_recovery_amount: noticeRecovery,
    notice_waived: noticeWaived,
    completed_years: roundedYears,
    gratuity_amount: gratuity,
    gratuity_waived: gratuityWaived,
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
    exit_month_payslip: exitMonthSlip,
  };
}

/**
 * REM-019 review 3: the TDS a saved draft carries, as an override for the
 * preview. `settlement_tds` is NOT NULL in the schema, so the stored figure is
 * always a number and is read back as the override the draft was saved with.
 */
export function tdsOverrideFromRow(stored: unknown): number | undefined {
  if (stored === null || stored === undefined) return undefined;
  const value = Number(stored);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * REM-019 review 3: the preview a reloaded draft shows. It uses the TDS stored
 * with the draft, so it matches the net that finalize recomputes with.
 */
export async function previewFnfDraftCore(
  db: AdminClient,
  settlementId: string,
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("settlement_tds")
    .eq("id", settlementId)
    .single();
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
  return calculateFnfDraftCore(db, settlementId, {
    settlementTds: tdsOverrideFromRow(settlement?.settlement_tds),
  });
}

/**
 * The drafted figures finalize compares with a fresh recompute (REM-019, SRV-02,
 * REM-019 review 4). A figure the draft never stored (null) is not compared.
 */
export const DRAFT_FIGURES = [
  { column: "net_settlement", computed: "net_settlement", label: "net" },
  {
    column: "gross_settlement",
    computed: "gross_settlement",
    label: "gross settlement",
  },
  { column: "gratuity_amount", computed: "gratuity_amount", label: "gratuity" },
  {
    column: "prorated_salary_amount",
    computed: "prorated_salary_amount",
    label: "prorated salary",
  },
  {
    column: "leave_encashment_amount",
    computed: "leave_encashment_amount",
    label: "leave encashment",
  },
  {
    column: "notice_recovery_amount",
    computed: "notice_recovery_amount",
    label: "notice recovery",
  },
  {
    column: "asset_recovery_amount",
    computed: "asset_recovery_amount",
    label: "asset recovery",
  },
  { column: "settlement_tds", computed: "settlement_tds", label: "TDS" },
  {
    column: "recovery_demand_amount",
    computed: "recovery_demand_amount",
    label: "recovery demand",
  },
] as const;

/**
 * Finalizing and settling an F&F settlement (Ticket 05).
 * 1. Auto-purges the departing employee from any active draft monthly payroll run in that period.
 * 2. Finalizing F&F inserts an immutable payslips record with disbursement_channel: 'off_cycle_settlement'.
 * 3. Locks settlement, deactivates employee, and opens alumni vault window.
 */
export async function finalizeAndSettleFnfCore(
  db: AdminClient,
  settlementId: string,
  actorUserId?: string,
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) {
    const { dbError } = await import("@/lib/server-utils.server");
    throw dbError(setErr, "Could not load this F&F settlement.");
  }

  if (settlement.status === "settled") {
    throw new Error("This F&F settlement is already finalized and locked.");
  }

  const { data: employee } = await db
    .from("employees")
    .select(
      "id, name, offboarding_status, user_id, base_salary, pan, uan, esi_number",
    )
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

  const recomputed = await calculateFnfDraftCore(db, settlement.id, {
    settlementTds:
      settlement.settlement_tds != null
        ? Number(settlement.settlement_tds)
        : undefined,
  });
  const changed = DRAFT_FIGURES.filter(({ column, computed }) => {
    if (settlement[column] == null && column !== "net_settlement") return false;
    return (
      round2(Number(settlement[column] ?? 0)) !==
      round2(Number(recomputed[computed] ?? 0))
    );
  });
  if (changed.length > 0) {
    const names = changed.map((f) => f.label).join(", ");
    throw new Error(
      `This settlement's ${names} no longer matches what current inputs compute (stored net ${settlement.net_settlement}, current net ${recomputed.net_settlement}) — a clearance, attendance, waiver or TDS change since the draft was saved. Re-draft the settlement before finalizing.`,
    );
  }

  if (!actorUserId) {
    throw new Error("Sign in to finalize a full and final settlement.");
  }

  // First step: record the preparer. Nothing else changes until a different user confirms.
  if (settlement.prepared_by_user_id == null) {
    const { error: prepErr } = await db
      .from("fnf_settlements")
      .update({
        prepared_by_user_id: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", settlement.id);
    if (prepErr) throw dbError(prepErr, "Could not update F&F settlements.");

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
    const { data: hrRoles, error: rolesErr } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "hr_admin");
    if (rolesErr) throw dbError(rolesErr, "Could not load user roles.");

    const hrUserIds = (hrRoles ?? []).map((r: any) => r.user_id);
    let activeHrAdminCount = 0;
    if (hrUserIds.length > 0) {
      const { data: hrEmployees, error: empErr } = await db
        .from("employees")
        .select("user_id, active, is_archived, deleted_at, offboarding_status")
        .in("user_id", hrUserIds);
      if (empErr) throw dbError(empErr, "Could not load employee details.");

      const empMap = new Map(
        (hrEmployees ?? []).map((e: any) => [e.user_id, e]),
      );
      for (const uid of hrUserIds) {
        const emp = empMap.get(uid);
        if (emp) {
          if (
            emp.active === true &&
            !emp.is_archived &&
            !emp.deleted_at &&
            emp.offboarding_status !== "settled_and_archived" &&
            emp.offboarding_status !== "alumni"
          ) {
            activeHrAdminCount += 1;
          }
        } else {
          activeHrAdminCount += 1;
        }
      }
    }

    if (activeHrAdminCount === 1) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(
        db,
        {
          actorUserId,
          action: "fnf_single_admin_override",
          entityType: "fnf_settlements",
          entityId: settlement.id,
          metadata: {
            settlementId: settlement.id,
            employeeId: settlement.employee_id,
            activeHrAdminCount,
          },
        },
        { critical: true },
      );
    } else {
      throw new Error(
        "The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.",
      );
    }
  }

  const settledAt = new Date().toISOString();

  // 1. Lock settlement
  const { error: lockErr } = await db
    .from("fnf_settlements")
    .update({
      status: "settled",
      settled_at: settledAt,
      updated_at: settledAt,
      confirmed_by_user_id: actorUserId,
    })
    .eq("id", settlement.id);
  if (lockErr) throw dbError(lockErr, "Could not update F&F settlements.");

  // 2. Auto-purge the departing employee from any active draft monthly payroll run in that period (Ticket 05)
  const { data: draftRuns } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", settlement.last_working_day)
    .gte("period_end", settlement.last_working_day)
    .eq("status", "draft");

  if (draftRuns && draftRuns.length > 0) {
    const draftRunIds = draftRuns.map((r: any) => r.id);
    await db
      .from("payslips")
      .delete()
      .eq("employee_id", settlement.employee_id)
      .in("payroll_run_id", draftRunIds);
    await db
      .from("payroll_run_overrides")
      .delete()
      .eq("employee_id", settlement.employee_id)
      .in("payroll_run_id", draftRunIds);
  }

  // 3. Synthesize separation payslip for exit month if not already paid in a finalized run (Ticket 05)
  if (!recomputed.exit_month_already_paid) {
    const monthKey = settlement.last_working_day.slice(0, 7);
    const exitMonthStart = isoDate(monthStart(monthKey));
    const exitMonthEndFull = isoDate(monthEnd(monthKey));
    const slip = recomputed.exit_month_payslip;

    const targetRunId = draftRuns?.[0]?.id ?? null;

    const synthesizedPayslip = {
      payroll_run_id: targetRunId,
      employee_id: settlement.employee_id,
      employee_name: employee?.name || recomputed.employee_name || "",
      period_start: exitMonthStart,
      period_end: exitMonthEndFull,
      present_days: slip?.present_days ?? 0,
      paid_holidays: slip?.paid_holidays ?? 0,
      week_offs: slip?.week_offs ?? 0,
      on_duty_wfh_days: slip?.on_duty_wfh_days ?? 0,
      comp_off_days: slip?.comp_off_days ?? 0,
      casual_leave_days: slip?.casual_leave_days ?? 0,
      late_arrivals: slip?.late_arrivals ?? 0,
      loss_of_pay_days: slip?.loss_of_pay_days ?? 0,
      payable_days: recomputed.prorated_payable_days ?? slip?.payable_days ?? 0,
      base_salary: Number(employee?.base_salary || 0),
      gross_pay: recomputed.prorated_salary_amount ?? slip?.gross_pay ?? 0,
      basic_wage: slip?.basic_wage ?? 0,
      hra: slip?.hra ?? 0,
      special_allowance: slip?.special_allowance ?? 0,
      deduction_pf: slip?.deduction_pf ?? 0,
      deduction_esi: slip?.deduction_esi ?? 0,
      deduction_pt: slip?.deduction_pt ?? 0,
      deduction_tds:
        settlement.settlement_tds != null
          ? Number(settlement.settlement_tds)
          : (slip?.deduction_tds ?? 0),
      deduction_other: slip?.deduction_other ?? 0,
      total_deductions: slip?.total_deductions ?? 0,
      deductions: slip?.deductions ?? 0,
      net_pay: slip?.net_pay ?? 0,
      pan: employee?.pan ?? null,
      uan: employee?.uan ?? null,
      esi_number: employee?.esi_number ?? null,
      disbursement_channel: "off_cycle_settlement",
      created_at: settledAt,
    };

    const { error: slipErr } = await db
      .from("payslips")
      .insert(synthesizedPayslip);
    if (slipErr) throw dbError(slipErr, "Could not save payslips.");
  }

  // 3. Deactivate the employee and open the alumni window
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
  if (alumniErr) throw dbError(alumniErr, "Could not update employee details.");

  // 4. Auto-cancel pending leave requests after LWD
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
