/**
 * Payslip inputs shared by a regular payroll run (calculatePayrollRunCore) and the exit month of a
 * Full & Final Settlement (calculateFnfDraftCore): the leave balance each leave code has going into
 * the period, and the dated attendance (with half-day slots) computePayslip prices. One copy, so a
 * leaver's exit month is priced exactly like any other month.
 */
import {
  casualWeightByCodeFromSlots,
  computeAvailableLeaveBalance,
} from "@/lib/payroll";
import { leaveSlotWeight, resolveLeaveRule } from "@/lib/leave-balance.server";
import {
  summarize,
  type AttendanceSlot,
  type CodeTreatmentMap,
} from "@/lib/attendance";
import { fetchAll } from "@/lib/fetch-all";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

type CodeRow = {
  id: string;
  short_code: string;
  day_weight?: number | string | null;
};

/** employee id -> leave code id -> days earned this year and used up to the cut-off. */
type LeavePools = Map<
  string,
  Map<string, { totalEarned: number; used: number }>
>;

/**
 * Each leave code's pool for the year as it stood on `asOf`. Days used are counted from approved
 * leave requests and from leave marked straight onto attendance, dated on or before `asOf` (not
 * leave_balances.used_days, a whole-year total that also holds leave approved for later months).
 * Days earned leave out monthly and comp-off credits for later dates; a balance HR typed in has no
 * date and always counts. Codes are the ones that draw on casual-leave-category days.
 * `employeeIds` narrows the read; leave it out to read everyone (a payroll run).
 */
export async function loadLeavePools(
  db: AdminClient,
  args: {
    codes: readonly CodeRow[];
    codeTreatmentMap: CodeTreatmentMap;
    year: number;
    asOf: string;
    employeeIds?: readonly string[];
  },
): Promise<{ pools: LeavePools; shortCodeById: Map<string, string> }> {
  const { codes, codeTreatmentMap, year, asOf, employeeIds } = args;
  const balanceRows = await fetchAll<{
    employee_id: string;
    carried_forward_days: number | string | null;
    accrued_days: number | string | null;
    used_days: number | string | null;
    code_id: string | null;
  }>((rangeFrom, rangeTo) => {
    let q = db
      .from("leave_balances")
      .select(
        "employee_id, carried_forward_days, accrued_days, used_days, code_id",
      )
      .eq("year", year);
    if (employeeIds) q = q.in("employee_id", [...employeeIds]);
    return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
  });

  const leaveCodeIds = codes
    .filter((c) => summarize([c.short_code], codeTreatmentMap).casual_leave > 0)
    .map((c) => c.id);
  const leaveCodeSet = new Set(leaveCodeIds);
  const shortCodeById = new Map<string, string>(
    codes.map((c) => [c.id, c.short_code]),
  );
  const codeWeightById = new Map<string, number>(
    codes.map((c) => [
      c.id,
      c.day_weight !== null && c.day_weight !== undefined
        ? Number(c.day_weight)
        : c.short_code === "HCL" || c.short_code === "INC"
          ? 0.5
          : 1.0,
    ]),
  );

  const pools: LeavePools = new Map();
  for (const b of balanceRows ?? []) {
    if (!b.code_id || !leaveCodeSet.has(b.code_id)) continue;
    let perCode = pools.get(b.employee_id);
    if (!perCode) {
      perCode = new Map();
      pools.set(b.employee_id, perCode);
    }
    const totalEarned =
      Number(b.carried_forward_days ?? 0) + Number(b.accrued_days ?? 0);
    perCode.set(b.code_id, { totalEarned, used: 0 });
  }

  if (leaveCodeIds.length > 0 && (!employeeIds || employeeIds.length > 0)) {
    const yearStart = `${year}-01-01`;
    const readDatedLeave = (table: "leave_requests" | "attendance_entries") =>
      fetchAll<{
        employee_id: string;
        date: string;
        code_id: string;
        slot?: string | null;
      }>((rangeFrom, rangeTo) => {
        // The two tables name their "approved" column differently.
        let q = (db as any)
          .from(table)
          .select("employee_id, date, code_id, slot")
          .in("code_id", leaveCodeIds)
          .gte("date", yearStart)
          .lte("date", asOf);
        q =
          table === "leave_requests"
            ? q.eq("status", "approved")
            : q.eq("approval_state", "approved");
        if (employeeIds) q = q.in("employee_id", [...employeeIds]);
        return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
      });
    // Every column, so this also works before 0130 adds service_start_date.
    const people = await fetchAll<{
      id: string;
      team_id: string | null;
      service_start_date?: string | null;
    }>((rangeFrom, rangeTo) => {
      let q = db.from("employees").select("*");
      if (employeeIds) q = q.in("id", [...employeeIds]);
      return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
    });
    const serviceStart = new Map(
      people.map((e) => [e.id, e.service_start_date ?? ""]),
    );
    // Balances were reset on rehire, so leave from an earlier stint is not charged to them.
    const countUse = (
      row: { employee_id: string; code_id: string; date: string },
      days: number,
    ) => {
      if (row.date < (serviceStart.get(row.employee_id) ?? "")) return;
      const bal = pools.get(row.employee_id)?.get(row.code_id);
      if (bal) bal.used += days;
    };
    const weightOf = (row: { code_id: string; slot?: string | null }) => {
      const weight = leaveSlotWeight(
        codeWeightById.get(row.code_id) ?? 1.0,
        row.slot,
      );
      return weight;
    };

    const requested = new Map<string, { slot: string; weight: number }[]>();
    for (const row of await readDatedLeave("leave_requests")) {
      const weight = weightOf(row);
      countUse(row, weight);
      const day = `${row.employee_id}|${row.date}`;
      const slots = requested.get(day) ?? [];
      slots.push({ slot: row.slot ?? "full_day", weight });
      requested.set(day, slots);
    }

    // An approved leave also has attendance rows; only what no request covers is added.
    for (const row of await readDatedLeave("attendance_entries")) {
      const slots = requested.get(`${row.employee_id}|${row.date}`) ?? [];
      const slot = row.slot ?? "full_day";
      let weight = weightOf(row);
      if (slot === "full_day")
        weight -= slots.reduce((sum, r) => sum + r.weight, 0);
      else if (slots.some((r) => r.slot === "full_day" || r.slot === slot))
        weight = 0;
      if (weight > 0) countUse(row, weight);
    }

    const teamOf = new Map(people.map((e) => [e.id, e.team_id]));
    await removeCreditsAfter(db, pools, { year, asOf, employeeIds, teamOf });
  }

  return { pools, shortCodeById };
}

/** Takes back monthly and comp-off credits dated after `asOf`, so a late run sees what had been earned. */
async function removeCreditsAfter(
  db: AdminClient,
  pools: LeavePools,
  args: {
    year: number;
    asOf: string;
    employeeIds?: readonly string[] | undefined;
    teamOf: ReadonlyMap<string, string | null>;
  },
): Promise<void> {
  const { year, asOf, employeeIds, teamOf } = args;
  const logRows = await fetchAll<{
    employee_id: string;
    code_id: string;
    month: number;
    amount: number | string;
  }>((rangeFrom, rangeTo) => {
    let q = db
      .from("leave_accrual_log")
      .select("employee_id, code_id, month, amount")
      .eq("year", year);
    if (employeeIds) q = q.in("employee_id", [...employeeIds]);
    return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
  });

  const logged = new Map<
    string,
    { employeeId: string; codeId: string; total: number; later: number }
  >();
  for (const row of logRows) {
    const key = `${row.employee_id}|${row.code_id}`;
    const sum = logged.get(key) ?? {
      employeeId: row.employee_id,
      codeId: row.code_id,
      total: 0,
      later: 0,
    };
    sum.total += Number(row.amount);
    if (`${year}-${String(row.month).padStart(2, "0")}-01` > asOf)
      sum.later += Number(row.amount);
    logged.set(key, sum);
  }

  const takeBack = (employeeId: string, codeId: string, days: number) => {
    const bal = pools.get(employeeId)?.get(codeId);
    if (bal) bal.totalEarned = Math.max(0, bal.totalEarned - days);
  };

  const later = [...logged.values()].filter((s) => s.later > 0);
  if (later.length > 0) {
    const { data: rules, error: rulesError } = await db
      .from("leave_rules")
      .select("code_id, team_id, monthly_allowance, annual_quota");
    if (rulesError)
      throw dbError(rulesError, "Could not load the leave rules.");
    for (const sum of later) {
      const quota = resolveLeaveRule(
        (rules ?? []) as Parameters<typeof resolveLeaveRule>[0],
        sum.codeId,
        teamOf.get(sum.employeeId),
      )?.annual_quota;
      // Credits above the yearly limit were never added to the balance.
      const capped = quota == null ? 0 : Math.max(0, sum.total - quota);
      takeBack(sum.employeeId, sum.codeId, Math.max(0, sum.later - capped));
    }
  }

  const compOffs = await fetchAll<{
    employee_id: string;
    code_id: string;
  }>((rangeFrom, rangeTo) => {
    let q = db
      .from("comp_off_credits")
      .select("employee_id, code_id")
      .eq("status", "approved")
      .gt("date", asOf)
      .lte("date", `${year}-12-31`);
    if (employeeIds) q = q.in("employee_id", [...employeeIds]);
    return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
  });
  for (const credit of compOffs)
    takeBack(credit.employee_id, credit.code_id, 1);
}

/**
 * Available balance per leave code (short code) for one employee, after the leave this period's
 * attendance uses. A code with no balance row is left out, so computePayslip falls back to the
 * rule's monthly allowance for it.
 */
export function leaveAvailableForEmployee(args: {
  pools: LeavePools;
  employeeId: string;
  /** The period's approved and implicit codes for this employee. */
  codes: readonly string[];
  /**
   * The same period as dated slots. When given, a half-day leave slot counts 0.5 against the pool
   * (the weighting computePayslip charges); `codes` is then ignored for the count.
   */
  datedAttendance?: readonly { code: string; slot?: string | null }[];
  codeTreatmentMap: CodeTreatmentMap;
  shortCodeById: Map<string, string>;
}): Record<string, number> {
  const leaveAvailableByCode: Record<string, number> = {};
  const empPools = args.pools.get(args.employeeId);
  if (!empPools) return leaveAvailableByCode;
  let currentRunUsed: Map<string, number>;
  if (args.datedAttendance) {
    currentRunUsed = casualWeightByCodeFromSlots(
      args.datedAttendance,
      args.codeTreatmentMap,
    );
  } else {
    currentRunUsed = new Map<string, number>();
    for (const c of args.codes) {
      const w = summarize([c], args.codeTreatmentMap).casual_leave;
      if (w > 0) currentRunUsed.set(c, (currentRunUsed.get(c) ?? 0) + w);
    }
  }
  for (const [codeId, pool] of empPools) {
    const shortCode = args.shortCodeById.get(codeId);
    if (!shortCode) continue;
    leaveAvailableByCode[shortCode] = computeAvailableLeaveBalance({
      totalEarned: pool.totalEarned,
      usedAsOfPeriodEnd: pool.used,
      currentPeriodUsed: currentRunUsed.get(shortCode) ?? 0,
    });
  }
  return leaveAvailableByCode;
}

type DatedAttendance = {
  date: string;
  code: string;
  slot?: AttendanceSlot;
};

/**
 * One employee's dated attendance for computePayslip: approved entries with their half-day slot,
 * then the implicit holiday (PH) and week-off (WO) days that nothing else marks, within
 * start..countUntil.
 */
export function datedAttendanceForEmployee(args: {
  employeeId: string;
  entries: readonly {
    employee_id: string;
    date: string;
    code_id: string;
    approval_state: string;
    slot?: string | null;
  }[];
  shortById: Map<string, string>;
  holidayDates: Set<string>;
  markedDates: Set<string>;
  periodDates: readonly string[];
  start: string;
  countUntil: string;
  isWeekOff: (date: string) => boolean;
}): DatedAttendance[] {
  const out: DatedAttendance[] = [];
  for (const entry of args.entries) {
    if (
      entry.employee_id !== args.employeeId ||
      entry.approval_state !== "approved"
    )
      continue;
    const code = args.shortById.get(entry.code_id);
    if (code)
      out.push({
        date: entry.date,
        code,
        slot: (entry.slot ?? "full_day") as AttendanceSlot,
      });
  }
  for (const hDate of args.holidayDates) {
    if (
      hDate >= args.start &&
      hDate <= args.countUntil &&
      !args.markedDates.has(hDate)
    ) {
      out.push({ date: hDate, code: "PH" });
    }
  }
  for (const d of args.periodDates) {
    if (d < args.start || d > args.countUntil) continue;
    if (
      !args.markedDates.has(d) &&
      !args.holidayDates.has(d) &&
      args.isWeekOff(d)
    ) {
      out.push({ date: d, code: "WO" });
    }
  }
  return out;
}
