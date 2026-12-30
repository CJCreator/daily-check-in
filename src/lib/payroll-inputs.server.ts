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
  PAYROLL_TREATMENTS,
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
 * A requested day (or half) that attendance says was worked uses nothing.
 * Days earned leave out monthly and comp-off credits for later dates; a balance HR typed in has no
 * date and always counts. Before `from`, the period's first day, leave counts as used only up to
 * what had been earned by then: a day already taken as Loss of Pay does not use up later credits. Codes are the ones that draw on casual-leave-category days.
 * `employeeIds` narrows the read; leave it out to read everyone (a payroll run).
 */
export async function loadLeavePools(
  db: AdminClient,
  args: {
    codes: readonly CodeRow[];
    codeTreatmentMap: CodeTreatmentMap;
    year: number;
    from: string;
    asOf: string;
    employeeIds?: readonly string[];
  },
): Promise<{ pools: LeavePools; shortCodeById: Map<string, string> }> {
  const { codes, codeTreatmentMap, year, from, asOf, employeeIds } = args;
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
  const accrued = new Map<string, number>();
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
    accrued.set(`${b.employee_id}|${b.code_id}`, Number(b.accrued_days ?? 0));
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
    const uses = new Map<string, { date: string; days: number }[]>();
    const countUse = (
      row: { employee_id: string; code_id: string; date: string },
      days: number,
    ) => {
      if (row.date < (serviceStart.get(row.employee_id) ?? "")) return;
      const key = `${row.employee_id}|${row.code_id}`;
      const list = uses.get(key) ?? [];
      list.push({ date: row.date, days });
      uses.set(key, list);
    };
    const weightOf = (row: { code_id: string; slot?: string | null }) => {
      const weight = leaveSlotWeight(
        codeWeightById.get(row.code_id) ?? 1.0,
        row.slot,
      );
      return weight;
    };

    const requests = await readDatedLeave("leave_requests");
    const workedOn = await loadWorkedSlots(db, {
      codes,
      codeTreatmentMap,
      requests: requests.filter((r) =>
        pools.get(r.employee_id)?.has(r.code_id),
      ),
    });
    const requested = new Map<string, { slot: string; weight: number }[]>();
    for (const row of requests) {
      const weight = weightOf(row);
      const worked = workedOn.get(`${row.employee_id}|${row.date}`);
      let free = 1;
      if (worked) {
        free -= worked.reduce((sum, w) => sum + w.weight, 0);
        const half = row.slot && row.slot !== "full_day" ? row.slot : null;
        if (half && worked.some((w) => w.slot === half)) free = 0;
      }
      countUse(row, Math.max(0, Math.min(weight, free)));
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
    const earnedBy = await loadEarnedAsOf(db, { year, employeeIds, teamOf });
    const ends = monthEndsBefore(from, year);
    for (const [employeeId, perCode] of pools) {
      for (const [codeId, pool] of perCode) {
        const list = uses.get(`${employeeId}|${codeId}`) ?? [];
        const sumBetween = (after: string, upTo: string) =>
          list.reduce(
            (sum, u) => (u.date > after && u.date <= upTo ? sum + u.days : sum),
            0,
          );
        const earnedOn = (date: string) =>
          earnedBy(
            employeeId,
            codeId,
            pool.totalEarned,
            date,
            accrued.get(`${employeeId}|${codeId}`) ?? 0,
          );
        let used = 0;
        let previous = "";
        for (const end of ends) {
          used += Math.min(
            sumBetween(previous, end),
            Math.max(0, earnedOn(end) - used),
          );
          previous = end;
        }
        pool.used = used + sumBetween(previous, asOf);
        pool.totalEarned = earnedOn(asOf);
      }
    }
  }

  return { pools, shortCodeById };
}

/** A filter goes into the request address, so each one is kept well under the server's limit. */
const FILTER_CHARS = 6000;

/** `or` filters that together match exactly each person's own requested dates. */
function requestedDayFilters(
  requests: readonly { employee_id: string; date: string }[],
): string[] {
  const datesOf = new Map<string, Set<string>>();
  for (const { employee_id, date } of requests) {
    const dates = datesOf.get(employee_id) ?? new Set();
    dates.add(date);
    datesOf.set(employee_id, dates);
  }
  const filters: string[] = [];
  let current = "";
  for (const [employeeId, dates] of datesOf) {
    const clause = `and(employee_id.eq.${employeeId},date.in.(${[...dates].join(",")}))`;
    if (current && current.length + clause.length >= FILTER_CHARS) {
      filters.push(current);
      current = "";
    }
    current += current ? `,${clause}` : clause;
  }
  if (current) filters.push(current);
  return filters;
}

/** Per employee and date, the approved attendance that says they worked, and how much of the day. */
async function loadWorkedSlots(
  db: AdminClient,
  args: {
    codes: readonly CodeRow[];
    codeTreatmentMap: CodeTreatmentMap;
    requests: readonly { employee_id: string; date: string }[];
  },
) {
  const { codes, codeTreatmentMap, requests } = args;
  const weightById = new Map(
    codes
      .filter(
        (c) => codeTreatmentMap[c.short_code]?.treatment === "paid_working",
      )
      .map((c) => [c.id, Number(c.day_weight ?? 1)]),
  );
  const out = new Map<string, { slot: string; weight: number }[]>();
  if (weightById.size === 0) return out;
  const rows: {
    employee_id: string;
    date: string;
    code_id: string;
    slot?: string | null;
  }[] = [];
  for (const filter of requestedDayFilters(requests)) {
    rows.push(
      ...(await fetchAll<(typeof rows)[number]>((rangeFrom, rangeTo) =>
        db
          .from("attendance_entries")
          .select("employee_id, date, code_id, slot")
          .in("code_id", [...weightById.keys()])
          .eq("approval_state", "approved")
          .or(filter)
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo),
      )),
    );
  }
  for (const row of rows) {
    const key = `${row.employee_id}|${row.date}`;
    const list = out.get(key) ?? [];
    const slot = row.slot ?? "full_day";
    const weight = weightById.get(row.code_id) ?? 1;
    list.push({
      slot,
      weight: slot === "full_day" ? weight : Math.min(0.5, weight),
    });
    out.set(key, list);
  }
  return out;
}

/**
 * For one person, leave type and date: the days earned by then, and the days payroll counts as used,
 * where a day already taken as Loss of Pay does not use up later credits. Leave in the date's own
 * month counts in full. Null when there is no balance for that year.
 */
export async function leaveUsedAgainstBalance(
  db: AdminClient,
  args: { employeeId: string; codeId: string; year: number; date: string },
): Promise<{ earned: number; used: number } | null> {
  const { data, error } = await db
    .from("attendance_codes")
    .select("id, short_code, payroll_treatment, day_weight");
  if (error) throw dbError(error, "Could not load the attendance codes.");
  const codes = (data ?? []) as (CodeRow & {
    payroll_treatment: string | null;
  })[];
  const codeTreatmentMap: CodeTreatmentMap = {};
  for (const c of codes) {
    const treatment = PAYROLL_TREATMENTS.find((t) => t === c.payroll_treatment);
    codeTreatmentMap[c.short_code] = {
      treatment: treatment ?? "unpaid_loss_of_pay",
    };
  }
  const { pools } = await loadLeavePools(db, {
    codes,
    codeTreatmentMap,
    year: args.year,
    from: `${args.date.slice(0, 7)}-01`,
    asOf: args.date,
    employeeIds: [args.employeeId],
  });
  const pool = pools.get(args.employeeId)?.get(args.codeId);
  return pool ? { earned: pool.totalEarned, used: pool.used } : null;
}

/** The last day of each pay month of the year before the period that starts on `from`. */
function monthEndsBefore(from: string, year: number): string[] {
  const [y, m, d] = from.split("-").map(Number) as [number, number, number];
  const ends: string[] = [];
  for (let back = 0; ; back++) {
    const end = new Date(Date.UTC(y, m - 1 - back, d - 1))
      .toISOString()
      .slice(0, 10);
    if (end < `${year}-01-01`) return ends;
    ends.unshift(end);
  }
}

/**
 * What a leave balance had reached on a date: today's figure less the monthly and comp-off credits
 * dated later. An imported or typed balance has no date, so it is there from 1 January.
 */
async function loadEarnedAsOf(
  db: AdminClient,
  args: {
    year: number;
    employeeIds?: readonly string[] | undefined;
    teamOf: ReadonlyMap<string, string | null>;
  },
) {
  const { year, employeeIds, teamOf } = args;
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
  const compOffs = await fetchAll<{
    employee_id: string;
    code_id: string;
    date: string;
  }>((rangeFrom, rangeTo) => {
    let q = db
      .from("comp_off_credits")
      .select("employee_id, code_id, date")
      .eq("status", "approved")
      .gte("date", `${year}-01-01`)
      .lte("date", `${year}-12-31`);
    if (employeeIds) q = q.in("employee_id", [...employeeIds]);
    return q.order("id", { ascending: true }).range(rangeFrom, rangeTo);
  });
  let rules: Parameters<typeof resolveLeaveRule>[0] = [];
  if (logRows.length > 0) {
    const { data, error } = await db
      .from("leave_rules")
      .select("code_id, team_id, monthly_allowance, annual_quota");
    if (error) throw dbError(error, "Could not load the leave rules.");
    rules = (data ?? []) as typeof rules;
  }

  const byKey = <T extends { employee_id: string; code_id: string }>(
    rows: readonly T[],
  ) => {
    const out = new Map<string, T[]>();
    for (const row of rows) {
      const key = `${row.employee_id}|${row.code_id}`;
      const list = out.get(key) ?? [];
      list.push(row);
      out.set(key, list);
    }
    return out;
  };
  const logs = byKey(logRows);
  const offs = byKey(compOffs);

  const monthly = (employeeId: string, codeId: string, date: string) => {
    let total = 0;
    let later = 0;
    for (const row of logs.get(`${employeeId}|${codeId}`) ?? []) {
      total += Number(row.amount);
      if (`${year}-${String(row.month).padStart(2, "0")}-01` > date)
        later += Number(row.amount);
    }
    const quota = resolveLeaveRule(
      rules,
      codeId,
      teamOf.get(employeeId),
    )?.annual_quota;
    return { total, later, quota };
  };
  const compOffsAfter = (employeeId: string, codeId: string, date: string) =>
    (offs.get(`${employeeId}|${codeId}`) ?? []).filter((c) => c.date > date)
      .length;
  /** `today` and `accruedDays` are the balance as it stands now. */
  return function earnedBy(
    employeeId: string,
    codeId: string,
    today: number,
    date: string,
    accruedDays: number,
  ): number {
    const { total, later, quota } = monthly(employeeId, codeId, date);
    const compOff = compOffsAfter(employeeId, codeId, date);
    // At the limit with less than that credited here, part of the balance was imported and there
    // is no telling which credits the limit swallowed, so none are taken back.
    if (quota != null && accruedDays >= quota && total < quota)
      return Math.max(0, today - compOff);
    // Credits above the yearly limit were never added to the balance.
    const swallowed = quota == null ? 0 : Math.max(0, total - quota);
    return Math.max(0, today - Math.max(0, later - swallowed) - compOff);
  };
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
