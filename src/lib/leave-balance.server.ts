/**
 * Server-side leave balance ledger and annual rollover engine.
 * Tracks cumulative balances across the Calendar Year (Jan–Dec)
 * with capped rollover (e.g., up to N days max_cl_carry_forward).
 */

type AdminClient = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];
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
): Promise<LeaveBalanceRecord> {
  const { data: existing } = await db
    .from("leave_balances")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("year", year)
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

  // Calculate opening balance from previous year closing balance
  let carriedForward = 0;
  const { data: prevYear } = await db
    .from("leave_balances")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("year", year - 1)
    .maybeSingle();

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
        rules?.max_cl_carry_forward != null ? Number(rules.max_cl_carry_forward) : 3;

      carriedForward = Math.min(prevClosing, maxCarryForward);
    }
  }

  const { data: inserted, error } = await db
    .from("leave_balances")
    .insert({
      employee_id: employeeId,
      year,
      carried_forward_days: carriedForward,
      accrued_days: 0,
      used_days: 0,
    })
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
 */
export async function recordLeaveConsumption(
  db: Db,
  employeeId: string,
  year: number,
  days: number,
): Promise<void> {
  const record = await getOrInitializeLeaveBalance(db, employeeId, year);
  const newUsed = record.used_days + days;

  const { error } = await db
    .from("leave_balances")
    .update({ used_days: newUsed, updated_at: new Date().toISOString() })
    .eq("id", record.id);

  if (error) throw new Error(error.message);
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
    rules?.max_cl_carry_forward != null ? Number(rules.max_cl_carry_forward) : 3;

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
