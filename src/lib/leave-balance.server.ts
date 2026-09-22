/**
 * Server-side leave balance ledger and annual rollover engine.
 * Tracks cumulative balances across the Calendar Year (Jan–Dec)
 * with capped rollover (e.g., up to N days max_cl_carry_forward).
 */

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];
type Db = AdminClient;

export type LeaveBalanceRecord = {
  id: string;
  employee_id: string;
  year: number;
  carried_forward_days: number;
  accrued_days: number;
  used_days: number;
  closing_balance: number;
};

/**
 * Retrieves the leave balance for an employee and calendar year.
 * If the record doesn't exist yet, it automatically carries forward the previous
 * year's closing balance (capped at max_cl_carry_forward).
 */
export async function getOrInitializeLeaveBalance(
  db: Db,
  employeeId: string,
  year: number,
  codeId?: string | null,
): Promise<LeaveBalanceRecord> {
  let existing: any = null;
  if (codeId) {
    const { data: specific } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("year", year)
      .eq("code_id", codeId)
      .maybeSingle();
    if (specific) {
      existing = specific;
    }
  }

  if (!existing) {
    const { data: general } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("year", year)
      .maybeSingle();
    existing = general;
  }

  if (existing) {
    const carried_forward_days = Number(existing.carried_forward_days ?? 0);
    const accrued_days = Number(existing.accrued_days ?? 0);
    const used_days = Number(existing.used_days ?? 0);
    return {
      id: existing.id,
      employee_id: existing.employee_id,
      year: existing.year,
      carried_forward_days,
      accrued_days,
      used_days,
      closing_balance: carried_forward_days + accrued_days - used_days,
    };
  }

  // Calculate opening balance from previous year closing balance
  let carriedForward = 0;
  let prevYear: any = null;
  if (codeId) {
    const { data: prevSpecific } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("year", year - 1)
      .eq("code_id", codeId)
      .maybeSingle();
    prevYear = prevSpecific;
  }
  if (!prevYear) {
    const { data: prevGeneral } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("year", year - 1)
      .maybeSingle();
    prevYear = prevGeneral;
  }

  if (prevYear) {
    const prevClosing =
      Number(prevYear.carried_forward_days ?? 0) +
      Number(prevYear.accrued_days ?? 0) -
      Number(prevYear.used_days ?? 0);

    if (prevClosing > 0) {
      const { data: rules } = await db
        .from("salary_rules")
        .select("max_cl_carry_forward")
        .limit(1)
        .maybeSingle();

      const maxCarryForward =
        rules?.max_cl_carry_forward != null
          ? Number(rules.max_cl_carry_forward)
          : 3;

      carriedForward = Math.min(prevClosing, maxCarryForward);
    }
  }

  const insertPayload: any = {
    employee_id: employeeId,
    year,
    carried_forward_days: carriedForward,
    accrued_days: 0,
    used_days: 0,
  };
  if (codeId) {
    insertPayload.code_id = codeId;
  }

  const { data: inserted, error } = await db
    .from("leave_balances")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error) throw new Error(error.message);

  const cf = Number(inserted.carried_forward_days ?? 0);
  const acc = Number(inserted.accrued_days ?? 0);
  const used = Number(inserted.used_days ?? 0);

  return {
    id: inserted.id,
    employee_id: inserted.employee_id,
    year: inserted.year,
    carried_forward_days: cf,
    accrued_days: acc,
    used_days: used,
    closing_balance: cf + acc - used,
  };
}

/**
 * Record approved leave consumption in the ledger.
 * Uses conditional update and retry loop to prevent lost updates under concurrency.
 */
export async function recordLeaveConsumption(
  db: Db,
  employeeId: string,
  year: number,
  days: number,
  codeId?: string | null,
): Promise<void> {
  const maxAttempts = 10;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const record = await getOrInitializeLeaveBalance(
      db,
      employeeId,
      year,
      codeId,
    );
    const newUsed = record.used_days + days;

    const { data, error } = await db
      .from("leave_balances")
      .update({ used_days: newUsed, updated_at: new Date().toISOString() })
      .eq("id", record.id)
      .eq("used_days", record.used_days)
      .select("id");

    if (error) throw new Error(error.message);
    if (data && data.length > 0) {
      return;
    }
  }
  throw new Error(
    "Concurrent modification: failed to record leave consumption after retries",
  );
}

/**
 * Restore consumed leave balance upon cancellation or withdrawal of approved leave.
 * Uses conditional update and retry loop to prevent lost updates under concurrency.
 */
export async function restoreLeaveConsumption(
  db: Db,
  employeeId: string,
  year: number,
  days: number,
  codeId?: string | null,
): Promise<void> {
  const maxAttempts = 10;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const record = await getOrInitializeLeaveBalance(
      db,
      employeeId,
      year,
      codeId,
    );
    const newUsed = Math.max(0, record.used_days - days);

    const { data, error } = await db
      .from("leave_balances")
      .update({ used_days: newUsed, updated_at: new Date().toISOString() })
      .eq("id", record.id)
      .eq("used_days", record.used_days)
      .select("id");

    if (error) throw new Error(error.message);
    if (data && data.length > 0) {
      return;
    }
  }
  throw new Error(
    "Concurrent modification: failed to restore leave consumption after retries",
  );
}

/**
 * Perform bulk annual rollover for all active employees from fromYear to toYear.
 */
export async function rolloverAnnualBalances(
  db: Db,
  fromYear: number,
  toYear: number,
): Promise<{ processed: number }> {
  const { data: activeEmployees, error: empError } = await db
    .from("employees")
    .select("id")
    .eq("active", true);

  if (empError) throw new Error(empError.message);

  const { data: rules } = await db
    .from("salary_rules")
    .select("max_cl_carry_forward")
    .limit(1)
    .maybeSingle();

  const maxCarryForward =
    rules?.max_cl_carry_forward != null
      ? Number(rules.max_cl_carry_forward)
      : 3;

  let count = 0;
  for (const emp of activeEmployees ?? []) {
    const { data: prev } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", emp.id)
      .eq("year", fromYear)
      .maybeSingle();

    if (!prev) continue;

    const prevClosing =
      Number(prev.carried_forward_days ?? 0) +
      Number(prev.accrued_days ?? 0) -
      Number(prev.used_days ?? 0);

    const carriedForward = Math.min(Math.max(0, prevClosing), maxCarryForward);

    await db.from("leave_balances").upsert(
      {
        employee_id: emp.id,
        year: toYear,
        carried_forward_days: carriedForward,
        accrued_days: 0,
        used_days: 0,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,year" },
    );
    count += 1;
  }

  return { processed: count };
}

export type ResolvedLeaveRule = {
  monthly_allowance: number;
  annual_quota: number | null;
  max_carry_forward: number;
  requires_balance_check: boolean;
  policy_warning_threshold: number | null;
};

/**
 * Resolve effective leave rule for an attendance code and team,
 * falling back to org-wide rule (team_id === null).
 */
export function resolveLeaveRule(
  rules: any[],
  codeId: string,
  teamId?: string | null,
): ResolvedLeaveRule | null {
  const forCode = (rules ?? []).filter((r) => r.code_id === codeId);
  if (forCode.length === 0) return null;
  const scoped = teamId ? forCode.find((r) => r.team_id === teamId) : null;
  const rule = scoped ?? forCode.find((r) => r.team_id === null);
  if (!rule) return null;
  return {
    monthly_allowance: Number(rule.monthly_allowance ?? 0),
    annual_quota: rule.annual_quota != null ? Number(rule.annual_quota) : null,
    max_carry_forward: Number(rule.max_carry_forward ?? 0),
    requires_balance_check: Boolean(rule.requires_balance_check),
    policy_warning_threshold:
      rule.policy_warning_threshold != null
        ? Number(rule.policy_warning_threshold)
        : null,
  };
}

/**
 * Monthly accrual job crediting active employees' leave balances
 * based on configured leave_rules (code+team, org fallback), or salary_rules fallback.
 */
export async function accrueMonthlyLeaveBalances(
  db: Db,
  year: number,
): Promise<{ processed: number }> {
  const { data: activeEmployees, error: empError } = await db
    .from("employees")
    .select("id, team_id")
    .eq("active", true);

  if (empError) throw new Error(empError.message);
  if (!activeEmployees || activeEmployees.length === 0) {
    return { processed: 0 };
  }

  const { data: rules } = await db.from("leave_rules").select("*");
  const leaveRules = rules ?? [];

  let count = 0;
  if (leaveRules.length > 0) {
    const codeIds = [
      ...new Set(leaveRules.map((r: any) => r.code_id as string)),
    ];
    for (const emp of activeEmployees) {
      for (const codeId of codeIds) {
        const resolved = resolveLeaveRule(leaveRules, codeId, emp.team_id);
        if (!resolved || resolved.monthly_allowance <= 0) continue;

        const balance = await getOrInitializeLeaveBalance(
          db,
          emp.id,
          year,
          codeId,
        );
        let newAccrued = balance.accrued_days + resolved.monthly_allowance;
        if (resolved.annual_quota != null) {
          newAccrued = Math.min(newAccrued, resolved.annual_quota);
        }

        if (newAccrued !== balance.accrued_days) {
          await db
            .from("leave_balances")
            .update({
              accrued_days: newAccrued,
              updated_at: new Date().toISOString(),
            })
            .eq("id", balance.id);
          count += 1;
        }
      }
    }
  } else {
    const { data: salaryRule } = await db
      .from("salary_rules")
      .select("cl_monthly_allowance")
      .limit(1)
      .maybeSingle();
    const allowance =
      salaryRule?.cl_monthly_allowance != null
        ? Number(salaryRule.cl_monthly_allowance)
        : 1;

    for (const emp of activeEmployees) {
      const balance = await getOrInitializeLeaveBalance(db, emp.id, year);
      const newAccrued = balance.accrued_days + allowance;
      await db
        .from("leave_balances")
        .update({
          accrued_days: newAccrued,
          updated_at: new Date().toISOString(),
        })
        .eq("id", balance.id);
      count += 1;
    }
  }

  return { processed: count };
}

/**
 * Credits a comp-off leave day to an employee's leave balance if they worked
 * on a scheduled week-off or a mandatory company holiday.
 * Guarded by an audit_log to prevent double-crediting if attendance is re-marked.
 */
export async function creditCompOffIfEligible(
  db: Db,
  params: {
    employeeId: string;
    date: string;
    codeShortCode: string;
  },
): Promise<{ credited: boolean; reason?: string }> {
  // Only working codes are eligible
  const workingCodes = ["P", "WFH", "OD"];
  if (!workingCodes.includes(params.codeShortCode.toUpperCase())) {
    return { credited: false, reason: "not_working_code" };
  }

  // Check audit log to avoid double-crediting
  const creditKey = `${params.employeeId}:${params.date}`;
  const { data: existingAudit } = await db
    .from("audit_logs")
    .select("id")
    .eq("entity_type", "comp_off_credit")
    .eq("entity_id", creditKey)
    .maybeSingle();

  if (existingAudit) {
    return { credited: false, reason: "already_credited" };
  }

  const { data: emp } = await db
    .from("employees")
    .select("id, user_id, team_id")
    .eq("id", params.employeeId)
    .maybeSingle();

  // 1. Check if date is a mandatory company holiday
  const { data: holiday } = await db
    .from("company_holidays")
    .select("id, name, is_optional")
    .eq("date", params.date)
    .eq("is_optional", false)
    .maybeSingle();

  let isEligibleDay = Boolean(holiday);

  // 2. If not a holiday, check if it is a week-off
  if (!isEligibleDay) {
    const { data: rules } = await db.from("salary_rules").select("*");
    const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
    const snapshot = buildSnapshot(
      ((rules ?? []) as any[]).map((r) => ({
        id: r.id,
        team_id: r.team_id,
        standard_days_per_period: r.standard_days_per_period,
        cl_monthly_allowance: r.cl_monthly_allowance,
        late_arrivals_per_lop: r.late_arrivals_per_lop,
        basic_percentage: r.basic_percentage,
        pt_amount: r.pt_amount,
        pt_threshold_gross: r.pt_threshold_gross,
        max_cl_carry_forward: r.max_cl_carry_forward,
        pf_rate_percentage: r.pf_rate_percentage,
        pf_wage_ceiling: r.pf_wage_ceiling,
        esi_rate_percentage: r.esi_rate_percentage,
        esi_wage_ceiling: r.esi_wage_ceiling,
        week_off_pattern: r.week_off_pattern ?? null,
        custom_week_off_days: Array.isArray(r.custom_week_off_days)
          ? r.custom_week_off_days.map((d: unknown) => Number(d))
          : null,
      })),
    );
    const rule = ruleFor(snapshot, emp?.team_id ?? null);
    if (
      isWeekOff(params.date, rule.week_off_pattern, rule.custom_week_off_days)
    ) {
      isEligibleDay = true;
    }
  }

  if (!isEligibleDay) {
    return { credited: false, reason: "regular_workday" };
  }

  // Find comp-off code (CCL or CO)
  const { data: compOffCodes } = await db
    .from("attendance_codes")
    .select("id, short_code")
    .in("short_code", ["CCL", "CO"]);

  const compOffCodeId = compOffCodes?.[0]?.id ?? null;
  const year = parseInt(params.date.slice(0, 4), 10);

  // Credit comp-off in leave_balances
  const balance = await getOrInitializeLeaveBalance(
    db,
    params.employeeId,
    year,
    compOffCodeId,
  );
  const newAccrued = balance.accrued_days + 1;

  await db
    .from("leave_balances")
    .update({
      accrued_days: newAccrued,
      updated_at: new Date().toISOString(),
    })
    .eq("id", balance.id);

  // Record audit log
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(db, {
    actorUserId: emp?.user_id ?? "00000000-0000-0000-0000-000000000000",
    entityType: "comp_off_credit",
    entityId: creditKey,
    action: "comp_off_accrued",
    metadata: {
      date: params.date,
      code: params.codeShortCode,
      holiday: holiday ? holiday.name : null,
    },
  });

  return { credited: true };
}
