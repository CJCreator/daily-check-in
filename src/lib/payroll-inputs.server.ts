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
import { leaveSlotWeight } from "@/lib/leave-balance.server";
import {
  summarize,
  type AttendanceSlot,
  type CodeTreatmentMap,
} from "@/lib/attendance";
import { fetchAll } from "@/lib/fetch-all";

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
 * L1 / F50: each leave code's pool for the year, with the days used counted from approved leave
 * requests dated on or before `asOf` (not leave_balances.used_days, a whole-year total that also
 * holds leave approved for later months). Codes are the ones that draw on casual-leave-category
 * days. `employeeIds` narrows the read; leave it out to read everyone (a payroll run).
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
    const approvedLeaveRows = await fetchAll<{
      employee_id: string;
      date: string;
      code_id: string;
      slot?: string | null;
    }>((rangeFrom, rangeTo) => {
      let q = db
        .from("leave_requests")
        .select("employee_id, date, code_id, slot")
        .in("code_id", leaveCodeIds)
        .eq("status", "approved")
        .gte("date", yearStart)
        .lte("date", asOf);
      if (employeeIds) q = q.in("employee_id", [...employeeIds]);
      return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
    });
    for (const row of approvedLeaveRows) {
      const bal = pools.get(row.employee_id)?.get(row.code_id);
      if (!bal) continue;
      // Bug 6: a half-day request uses 0.5 (leaveSlotWeight), the same as the period's slots.
      const weight = leaveSlotWeight(
        codeWeightById.get(row.code_id) ?? 1.0,
        row.slot,
      );
      bal.used += weight;
    }
  }

  return { pools, shortCodeById };
}

/**
 * L1: available balance per leave code (short code) for one employee, after the leave this
 * period's attendance uses. A code with no balance row is left out, so computePayslip falls back
 * to the rule's monthly allowance for it.
 */
export function leaveAvailableForEmployee(args: {
  pools: LeavePools;
  employeeId: string;
  /** The period's approved and implicit codes for this employee. */
  codes: readonly string[];
  /**
   * Bug 6: the same period as dated slots. When given, a half-day leave slot counts 0.5 against
   * the pool (the weighting computePayslip charges); `codes` is then ignored for the count.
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
