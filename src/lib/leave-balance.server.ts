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
 * F15 (decision D7): resolve the max-carry-forward cap for a specific leave
 * code — the per-code, org-default `leave_rules` row (falling back to a
 * team-scoped one only if that's all that exists) — instead of an arbitrary
 * `salary_rules.limit(1)` row, which could be any team's row and has
 * nothing to do with the code being carried forward.
 */
async function resolveCarryForwardCapForCode(
  db: Db,
  codeId: string,
  teamId?: string | null,
): Promise<number> {
  const { data: rules } = await db
    .from("leave_rules")
    .select("code_id, team_id, max_carry_forward")
    .eq("code_id", codeId);
  const resolved = resolveLeaveRule(rules ?? [], codeId, teamId ?? null);
  if (resolved) return resolved.max_carry_forward;

  // No leave_rules row for this code at all (e.g. Comp-Off has none
  // configured): fall back to the org default used before per-code leave
  // rules existed, same default (3) the pre-fix code used.
  const { data: salaryRule } = await db
    .from("salary_rules")
    .select("max_cl_carry_forward")
    .is("team_id", null)
    .maybeSingle();
  return salaryRule?.max_cl_carry_forward != null
    ? Number(salaryRule.max_cl_carry_forward)
    : 3;
}

/**
 * Retrieves the leave balance for an employee, leave code and calendar
 * year. If the record doesn't exist yet, it automatically carries forward
 * the previous year's closing balance for *that same code* (capped at the
 * code's own `max_carry_forward`).
 *
 * F15 (decision D7): `codeId` is required. The previous "fall back to the
 * general (code-less) row" behaviour pooled every leave type an employee
 * held into one balance — accruing Casual Leave silently inflated whatever
 * balance Comp-Off happened to read, and vice versa. `leave_balances` is
 * now keyed `(employee_id, code_id, year)` at the database level
 * (migration 0039); this function only ever reads/writes the row for the
 * code it was asked about.
 */
export async function getOrInitializeLeaveBalance(
  db: Db,
  employeeId: string,
  year: number,
  codeId: string,
): Promise<LeaveBalanceRecord> {
  if (!codeId) {
    throw new Error(
      "getOrInitializeLeaveBalance requires a codeId (F15: balances are per leave code).",
    );
  }

  const { data: existing } = await db
    .from("leave_balances")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("year", year)
    .eq("code_id", codeId)
    .maybeSingle();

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

  // Calculate opening balance from the previous year's closing balance for
  // this same code only — never from a different leave type's row.
  let carriedForward = 0;
  const { data: prevYear } = await db
    .from("leave_balances")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("year", year - 1)
    .eq("code_id", codeId)
    .maybeSingle();

  if (prevYear) {
    const prevClosing =
      Number(prevYear.carried_forward_days ?? 0) +
      Number(prevYear.accrued_days ?? 0) -
      Number(prevYear.used_days ?? 0);

    if (prevClosing > 0) {
      const { data: employee } = await db
        .from("employees")
        .select("team_id")
        .eq("id", employeeId)
        .maybeSingle();
      const maxCarryForward = await resolveCarryForwardCapForCode(
        db,
        codeId,
        employee?.team_id ?? null,
      );
      carriedForward = Math.min(prevClosing, maxCarryForward);
    }
  }

  const insertPayload = {
    employee_id: employeeId,
    year,
    code_id: codeId,
    carried_forward_days: carriedForward,
    accrued_days: 0,
    used_days: 0,
  };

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
  codeId: string,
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
  codeId: string,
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
 * Perform bulk annual rollover for all active employees from fromYear to
 * toYear, one balance row per leave code they held in fromYear.
 *
 * F15 (decision D7): a `.maybeSingle()` read of "the" fromYear row errors
 * (PostgREST returns an error for >1 row) the moment an employee has more
 * than one leave-code balance, which every employee now legitimately does
 * — this silently skipped that employee (the error was never checked).
 * Fetch every fromYear row per employee and roll each one over by its own
 * code, capped by that code's own `max_carry_forward` (F15's
 * `resolveCarryForwardCapForCode`), not an arbitrary salary_rules row.
 *
 * F16: rollover is now insert-only. The previous `upsert` on
 * `(employee_id, year)` reset `accrued_days`/`used_days` to 0 on every
 * re-run, including a run that happens *after* that target year's monthly
 * accrual has already posted a credit — silently wiping it. Re-running
 * rollover, or running it late, now leaves an already-rolled-over
 * (employee, code, year) row untouched.
 */
export async function rolloverAnnualBalances(
  db: Db,
  fromYear: number,
  toYear: number,
): Promise<{ processed: number }> {
  const { data: activeEmployees, error: empError } = await db
    .from("employees")
    .select("id, team_id")
    .eq("active", true);

  if (empError) throw new Error(empError.message);

  let count = 0;
  for (const emp of activeEmployees ?? []) {
    const { data: prevRows, error: prevError } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", emp.id)
      .eq("year", fromYear);
    if (prevError) throw new Error(prevError.message);

    for (const prev of (prevRows ?? []) as any[]) {
      if (!prev.code_id) continue; // pre-migration stray row; nothing to roll forward by code

      // F16: skip if this (employee, code, toYear) row already exists —
      // never overwrite a year that may already have accrual posted to it.
      const { data: already } = await db
        .from("leave_balances")
        .select("id")
        .eq("employee_id", emp.id)
        .eq("code_id", prev.code_id)
        .eq("year", toYear)
        .maybeSingle();
      if (already) continue;

      const prevClosing =
        Number(prev.carried_forward_days ?? 0) +
        Number(prev.accrued_days ?? 0) -
        Number(prev.used_days ?? 0);

      const maxCarryForward = await resolveCarryForwardCapForCode(
        db,
        prev.code_id,
        emp.team_id ?? null,
      );
      const carriedForward = Math.min(
        Math.max(0, prevClosing),
        maxCarryForward,
      );

      const { error: insertError } = await db.from("leave_balances").insert({
        employee_id: emp.id,
        code_id: prev.code_id,
        year: toYear,
        carried_forward_days: carriedForward,
        accrued_days: 0,
        used_days: 0,
      });
      // A unique-violation here means a concurrent rollover run beat us to
      // it — that's fine, the row exists either way.
      if (insertError && (insertError as any).code !== "23505") {
        throw new Error(insertError.message);
      }
      count += 1;
    }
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
 * Monthly accrual job crediting active employees' leave balances based on
 * configured leave_rules (code+team, org fallback), or the salary_rules CL
 * fallback when no leave_rules exist at all.
 *
 * F16: previously added `monthly_allowance` to `accrued_days` on every
 * call with nothing recording which month was already credited — a retry
 * (or a second manual run in the same month) double-credited every
 * employee. Each (employee, code, year, month) credit is now recorded in
 * `leave_accrual_log` (unique, migration 0039) before the balance is
 * touched; a month already recorded there is skipped rather than credited
 * again. `month` must be supplied by the caller (the cron route derives it
 * from `getCurrentMonthInIst`/`getCurrentYearInIst`, not server UTC —
 * ADR-0009 requires IST for date-boundary decisions).
 */
export async function accrueMonthlyLeaveBalances(
  db: Db,
  year: number,
  month: number,
): Promise<{ processed: number; skipped: number }> {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("accrueMonthlyLeaveBalances requires month 1-12.");
  }

  const { data: activeEmployees, error: empError } = await db
    .from("employees")
    .select("id, team_id")
    .eq("active", true);

  if (empError) throw new Error(empError.message);
  if (!activeEmployees || activeEmployees.length === 0) {
    return { processed: 0, skipped: 0 };
  }

  const { data: rules } = await db.from("leave_rules").select("*");
  const leaveRules = rules ?? [];

  let count = 0;
  let skipped = 0;

  /** F16: claim the (employee, code, year, month) credit slot; returns
   * false if it was already claimed (another run already credited it). */
  const claimAccrualSlot = async (
    employeeId: string,
    codeId: string,
    amount: number,
  ): Promise<boolean> => {
    const { data: already } = await db
      .from("leave_accrual_log")
      .select("id")
      .eq("employee_id", employeeId)
      .eq("code_id", codeId)
      .eq("year", year)
      .eq("month", month)
      .maybeSingle();
    if (already) return false;

    const { error: logError } = await db.from("leave_accrual_log").insert({
      employee_id: employeeId,
      code_id: codeId,
      year,
      month,
      amount,
    });
    // A unique-violation means a concurrent run claimed this slot first.
    if (logError) {
      if ((logError as any).code === "23505") return false;
      throw new Error(logError.message);
    }
    return true;
  };

  if (leaveRules.length > 0) {
    const codeIds = [
      ...new Set(leaveRules.map((r: any) => r.code_id as string)),
    ];
    for (const emp of activeEmployees) {
      for (const codeId of codeIds) {
        const resolved = resolveLeaveRule(leaveRules, codeId, emp.team_id);
        if (!resolved || resolved.monthly_allowance <= 0) continue;

        const claimed = await claimAccrualSlot(
          emp.id,
          codeId,
          resolved.monthly_allowance,
        );
        if (!claimed) {
          skipped += 1;
          continue;
        }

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
        }
        count += 1;
      }
    }
  } else {
    const { data: clCode } = await db
      .from("attendance_codes")
      .select("id")
      .eq("short_code", "CL")
      .maybeSingle();
    const codeId = clCode?.id as string | undefined;
    if (!codeId) {
      return { processed: 0, skipped: 0 };
    }

    const { data: salaryRule } = await db
      .from("salary_rules")
      .select("cl_monthly_allowance")
      .is("team_id", null)
      .maybeSingle();
    const allowance =
      salaryRule?.cl_monthly_allowance != null
        ? Number(salaryRule.cl_monthly_allowance)
        : 1;

    for (const emp of activeEmployees) {
      const claimed = await claimAccrualSlot(emp.id, codeId, allowance);
      if (!claimed) {
        skipped += 1;
        continue;
      }

      const balance = await getOrInitializeLeaveBalance(
        db,
        emp.id,
        year,
        codeId,
      );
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

  return { processed: count, skipped };
}

/**
 * Credits a comp-off leave day to an employee's leave balance if they
 * worked on a scheduled week-off or a mandatory company holiday.
 *
 * F29:
 * - Eligibility is derived from the marked code's configured Payroll
 *   Treatment ("paid_working"), not a hard-coded `["P", "WFH", "OD"]`
 *   list — a custom paid-working code HR adds later is picked up
 *   automatically, exactly like payroll's own treatment-driven logic (F1).
 * - Double-crediting is now prevented by a real UNIQUE(employee_id, date)
 *   constraint (`comp_off_credits`, migration 0040) inserted *before* the
 *   balance is touched, not a check-then-act read of an `audit_logs`
 *   marker: two concurrent calls for the same employee/date race the same
 *   INSERT, and the loser gets a 23505 back instead of also crediting.
 * - The destination code is the one HR has explicitly flagged
 *   `is_comp_off_credit_target` (migration 0040 backfills CCL), not
 *   "whichever of CCL/CO the query happens to return first".
 */
export async function creditCompOffIfEligible(
  db: Db,
  params: {
    employeeId: string;
    date: string;
    codeShortCode: string;
  },
): Promise<{ credited: boolean; reason?: string }> {
  const { data: markedCode } = await db
    .from("attendance_codes")
    .select("id, short_code, payroll_treatment")
    .eq("short_code", params.codeShortCode.toUpperCase())
    .maybeSingle();

  if (!markedCode || markedCode.payroll_treatment !== "paid_working") {
    return { credited: false, reason: "not_working_code" };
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

  // The single HR-configured comp-off credit destination code.
  const { data: targetCode } = await db
    .from("attendance_codes")
    .select("id")
    .eq("is_comp_off_credit_target", true)
    .maybeSingle();
  const compOffCodeId = targetCode?.id as string | undefined;
  if (!compOffCodeId) {
    return { credited: false, reason: "no_comp_off_code_configured" };
  }

  // Claim the (employee, date) credit slot atomically. A unique-constraint
  // violation here means a concurrent call already credited this day.
  const { error: claimError } = await db.from("comp_off_credits").insert({
    employee_id: params.employeeId,
    date: params.date,
    code_id: compOffCodeId,
  });
  if (claimError) {
    if ((claimError as any).code === "23505") {
      return { credited: false, reason: "already_credited" };
    }
    throw new Error(claimError.message);
  }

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

  // Record audit log (informational; comp_off_credits is now the source of
  // truth for dedup, not this).
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(db, {
    actorUserId: emp?.user_id ?? "00000000-0000-0000-0000-000000000000",
    entityType: "comp_off_credit",
    entityId: `${params.employeeId}:${params.date}`,
    action: "comp_off_accrued",
    metadata: {
      date: params.date,
      code: params.codeShortCode,
      holiday: holiday ? holiday.name : null,
    },
  });

  return { credited: true };
}
