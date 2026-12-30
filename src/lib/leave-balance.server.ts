/**
 * Server-side leave balance ledger and annual rollover engine.
 * Tracks cumulative balances across the Calendar Year (Jan–Dec)
 * with capped rollover (e.g., up to N days max_cl_carry_forward).
 */

import { prorateMonthlyAllowance } from "@/lib/leave-proration";
import { holidaysForEmployee } from "@/lib/holidays";
import { getMajorityDateForSession } from "@/lib/worktime";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/server-utils.server";
import { fetchAll } from "@/lib/fetch-all";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];
type Db = AdminClient;

type LeaveBalanceRecord = {
  id: string;
  employee_id: string;
  year: number;
  carried_forward_days: number;
  accrued_days: number;
  used_days: number;
  closing_balance: number;
};

/**
 * True only when the database does not have `fn` yet (migration not applied). PostgREST reports
 * that as PGRST202. Code 42883 alone is not enough: it also appears when something inside the
 * function is missing, and a fallback then would hide a fault.
 */
function isRpcMissing(
  error: { code?: string; message?: string } | null,
  fn: string,
): boolean {
  if (!error) return false;
  if (error.code === "PGRST202") return true;
  const message = typeof error.message === "string" ? error.message : "";
  return (
    message.includes(fn) &&
    /could not find|does not exist|unknown function/i.test(message)
  );
}

export const COMP_OFF_MIN_MINUTES = 240;

export const COMP_OFF_EXPIRY_DAYS = 90;

/** Resolve `max_carry_forward` from per-code `leave_rules` (org default, then team), before `salary_rules`. */
async function resolveCarryForwardCapForCode(
  db: Db,
  codeId: string,
  teamId?: string | null,
): Promise<number> {
  const { data: targetCode, error: targetError } = await db
    .from("attendance_codes")
    .select("id, short_code, is_comp_off_credit_target")
    .eq("id", codeId)
    .maybeSingle();
  if (targetError) throw dbError(targetError, "Could not load leave codes.");

  if (
    targetCode?.is_comp_off_credit_target ||
    targetCode?.short_code === "CCL"
  ) {
    return 0;
  }

  const { data: rules, error: rulesError } = await db
    .from("leave_rules")
    .select("code_id, team_id, max_carry_forward")
    .eq("code_id", codeId);
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const resolved = resolveLeaveRule(rules ?? [], codeId, teamId ?? null);
  if (resolved) return resolved.max_carry_forward;

  const { data: salaryRule, error: salaryError } = await db
    .from("salary_rules")
    .select("max_cl_carry_forward")
    .is("team_id", null)
    .maybeSingle();
  if (salaryError) throw dbError(salaryError, "Could not load salary rules.");
  return salaryRule?.max_cl_carry_forward != null
    ? Number(salaryRule.max_cl_carry_forward)
    : 3;
}

/**
 * Rehire carry-forward floor. Leave from an earlier period of service was settled (encashed or
 * lapsed) at that exit, so nothing may be carried into a year from a year before the current
 * period of service: carry into `year` is allowed only when `year - 1` is on or after the year of
 * `employees.service_start_date` (migration 0130). A NULL service start (never rehired) or a
 * missing column (before 0130) means no floor, as before.
 *
 * Backdated rehire (owner decision): when the rehire was recorded (`employees.rehired_at`, IST) in
 * a later calendar year than the service start, the start year holds both stints and was not
 * reset, so nothing is carried out of that mixed year either. HR can add days by hand.
 */
export function carryAllowedIntoYear(
  year: number,
  serviceStartDate: string | null | undefined,
  rehiredAt?: string | null,
): boolean {
  const start = String(serviceStartDate ?? "");
  if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return true;
  const startYear = Number(start.slice(0, 4));
  let floorYear = startYear;
  const recorded = rehiredAt ? new Date(rehiredAt) : null;
  if (recorded && !Number.isNaN(recorded.getTime())) {
    const recordedYear = new Date(
      recorded.getTime() + 330 * 60_000,
    ).getUTCFullYear();
    if (recordedYear > startYear) floorYear = startYear + 1;
  }
  return year - 1 >= floorYear;
}

type EmployeeCarryFields = {
  team_id?: string | null;
  service_start_date?: string | null;
  rehired_at?: string | null;
};

/** team_id and service_start_date for one employee. select("*") so it works before 0130. */
async function carryContext(
  db: Db,
  employeeId: string,
): Promise<{
  teamId: string | null;
  serviceStartDate: string | null;
  rehiredAt: string | null;
}> {
  const { data: employee, error } = await db
    .from("employees")
    .select("*")
    .eq("id", employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  const row: EmployeeCarryFields | null = employee;
  return {
    teamId: row?.team_id ?? null,
    serviceStartDate: row?.service_start_date ?? null,
    rehiredAt: row?.rehired_at ?? null,
  };
}

/**
 * Reads or initializes the `(employee_id, code_id, year)` row (composite key,
 * migration 0039), carrying forward from the prior year's row for the same code only.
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

  const readExisting = async () => {
    const { data, error } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("year", year)
      .eq("code_id", codeId)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load leave balances.");
    return data;
  };

  const existing = await readExisting();
  if (existing) return toBalanceRecord(existing);

  let carriedForward = 0;
  const { data: prevYear, error: prevError } = await db
    .from("leave_balances")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("year", year - 1)
    .eq("code_id", codeId)
    .maybeSingle();
  if (prevError) throw dbError(prevError, "Could not load leave balances.");

  if (prevYear) {
    const prevClosing =
      Number(prevYear.carried_forward_days ?? 0) +
      Number(prevYear.accrued_days ?? 0) -
      Number(prevYear.used_days ?? 0);

    if (prevClosing > 0) {
      const ctx = await carryContext(db, employeeId);
      if (carryAllowedIntoYear(year, ctx.serviceStartDate, ctx.rehiredAt)) {
        const maxCarryForward = await resolveCarryForwardCapForCode(
          db,
          codeId,
          ctx.teamId,
        );
        carriedForward = Math.min(prevClosing, maxCarryForward);
      }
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

  if (error) {
    // Two first-time reads raced: the other one created the row first
    // (unique on employee_id, code_id, year). Use the row it created.
    if ((error as { code?: string }).code === "23505") {
      const winner = await readExisting();
      if (winner) return toBalanceRecord(winner);
    }
    throw dbError(error, "Could not load leave balances.");
  }

  return toBalanceRecord(inserted);
}

function toBalanceRecord(row: {
  id: string;
  employee_id: string;
  year: number;
  carried_forward_days?: number | string | null;
  accrued_days?: number | string | null;
  used_days?: number | string | null;
}): LeaveBalanceRecord {
  const carried_forward_days = Number(row.carried_forward_days ?? 0);
  const accrued_days = Number(row.accrued_days ?? 0);
  const used_days = Number(row.used_days ?? 0);
  return {
    id: row.id,
    employee_id: row.employee_id,
    year: row.year,
    carried_forward_days,
    accrued_days,
    used_days,
    closing_balance: carried_forward_days + accrued_days - used_days,
  };
}

function isHalfDaySlot(slot: string | null | undefined): boolean {
  return slot === "first_half" || slot === "second_half";
}

/**
 * Days of leave balance one request costs. A full-day slot costs the code's
 * own weight (1, or 0.5 for a half-day code such as HCL). A half-day slot
 * costs 0.5, never more than the code's weight. Same rule as the database
 * function leave_code_weight(code, slot) (migration 0135).
 */
export function leaveSlotWeight(
  codeWeight: number,
  slot: string | null | undefined,
): number {
  return isHalfDaySlot(slot) ? Math.min(codeWeight, 0.5) : codeWeight;
}

function slotsOverlap(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const sa = a ?? "full_day";
  const sb = b ?? "full_day";
  if (sa === "full_day" || sb === "full_day") return true;
  return sa === sb;
}

/**
 * Days already asked for by pending requests of this code in this year,
 * counted per slot (a half-day request counts 0.5). Pending requests on the
 * request's own dates and slots are left out, so a request is never counted
 * against itself; a request for the other half of one of those days still
 * counts, because it is a separate request.
 */
export async function pendingLeaveDays(
  db: Db,
  params: {
    employeeId: string;
    codeId: string;
    year: number;
    codeWeight: number;
    ownDates?: string[];
    ownSlot?: string | null;
    excludeRequestIds?: string[];
  },
): Promise<number> {
  const { data, error } = await db
    .from("leave_requests")
    .select("id, date, slot")
    .eq("employee_id", params.employeeId)
    .eq("code_id", params.codeId)
    .eq("status", "pending");
  if (error) throw dbError(error, "Could not load leave requests.");
  const ownDates = new Set(params.ownDates ?? []);
  const excluded = new Set(params.excludeRequestIds ?? []);
  let total = 0;
  for (const row of (data ?? []) as {
    id: string;
    date: string;
    slot?: string | null;
  }[]) {
    if (!String(row.date).startsWith(String(params.year))) continue;
    if (excluded.has(row.id)) continue;
    if (ownDates.has(row.date) && slotsOverlap(row.slot, params.ownSlot))
      continue;
    total += leaveSlotWeight(params.codeWeight, row.slot);
  }
  return total;
}

/**
 * After leave in `year` changes (usually December, after the year-end rollover
 * has already created next year's row), bring next year's carried-forward
 * days back in line: min(closing balance of `year`, the code's carry cap).
 * Carry-forward changes next year's closing balance too, so this keeps going
 * while later years exist. Does nothing when next year's row doesn't exist
 * yet (the rollover will compute it then). `atRollover` is set by the year-end run only. Exported
 * for unit tests.
 */
export async function recalculateCarryForward(
  db: Db,
  employeeId: string,
  codeId: string,
  year: number,
  atRollover = false,
): Promise<void> {
  const ctx = await carryContext(db, employeeId);
  const cap = await resolveCarryForwardCapForCode(db, codeId, ctx.teamId);

  let fromYear = year;
  for (let hop = 0; hop < 10; hop++) {
    // Rehire: a change in a year before the current period of service never reaches the
    // carry of a year inside it. Leave that year's carry as it is (the rehire reset set it to 0).
    if (
      !carryAllowedIntoYear(fromYear + 1, ctx.serviceStartDate, ctx.rehiredAt)
    )
      return;

    const { data: from, error: fromErr } = await db
      .from("leave_balances")
      .select("carried_forward_days, accrued_days, used_days")
      .eq("employee_id", employeeId)
      .eq("code_id", codeId)
      .eq("year", fromYear)
      .maybeSingle();
    if (fromErr) throw dbError(fromErr, "Could not load leave balances.");
    if (!from) return;

    const { data: next, error: nextErr } = await db
      .from("leave_balances")
      // "*" so this works before 0172 adds carry_limit.
      .select("*")
      .eq("employee_id", employeeId)
      .eq("code_id", codeId)
      .eq("year", fromYear + 1)
      .maybeSingle();
    if (nextErr) throw dbError(nextErr, "Could not load leave balances.");
    if (!next) return;

    const closing =
      Number(from.carried_forward_days ?? 0) +
      Number(from.accrued_days ?? 0) -
      Number(from.used_days ?? 0);
    const current = toHundredths(Number(next.carried_forward_days ?? 0));
    const wanted = carriedDays(
      closing,
      carryLimit(next, cap, current, fromYear + 1, atRollover),
    );
    if (wanted === current) return;

    const { error: updErr } = await db
      .from("leave_balances")
      .update({
        carried_forward_days: wanted,
        updated_at: new Date().toISOString(),
      })
      .eq("id", next.id);
    if (updErr) throw dbError(updErr, "Could not update leave balances.");
    // Owner decision: the recalculation overwrites next year's carry (even a hand edit), but HR
    // is told so a deliberate edit is never lost silently.
    await notifyHrCarryForwardChanged(db, {
      employeeId,
      codeId,
      year: fromYear + 1,
      oldValue: current,
      newValue: wanted,
    });
    fromYear += 1;
  }
}

const toHundredths = (n: number) => Math.round(n * 100) / 100;

/**
 * The most `year` may carry. Before it begins, today's limit. Afterwards a new rule or team changes
 * nothing: the limit recorded at the rollover holds. With no record the figure never rises, except
 * at the rollover itself.
 */
function carryLimit(
  row: object,
  cap: number,
  current: number,
  year: number,
  atRollover: boolean,
): number {
  if (getTodayInIst() < `${year}-01-01`) return cap;
  // Absent before 0172 and in the generated types; NULL on a row not yet recorded.
  const recorded = (row as { carry_limit?: number | string | null })
    .carry_limit;
  if (recorded != null) return Number(recorded);
  return atRollover ? cap : current;
}

/** What a year should carry from last year's closing balance. */
function carriedDays(closing: number, limit: number): number {
  return toHundredths(Math.min(Math.max(0, closing), limit));
}

/** Writes today's limit on the new year's rows that have none. Does nothing before 0172. */
async function recordCarryLimits(db: Db, year: number): Promise<void> {
  const rows = await fetchAll((from, to) =>
    db
      .from("leave_balances")
      .select("*")
      .eq("year", year)
      .order("id")
      .range(from, to),
  );
  const open = rows.filter(
    (r) =>
      "carry_limit" in r &&
      (r as { carry_limit?: unknown }).carry_limit == null,
  );
  if (open.length === 0) return;

  const employees = await fetchAll<{ id: string; team_id: string | null }>(
    (from, to) =>
      db.from("employees").select("id, team_id").order("id").range(from, to),
  );
  const teamOf = new Map(employees.map((e) => [e.id, e.team_id]));
  const caps = new Map<string, number>();
  const byLimit = new Map<number, string[]>();
  for (const row of open) {
    if (!row.code_id) continue;
    const teamId = teamOf.get(row.employee_id) ?? null;
    const key = `${row.code_id}|${teamId}`;
    let cap = caps.get(key);
    if (cap === undefined) {
      cap = await resolveCarryForwardCapForCode(db, row.code_id, teamId);
      caps.set(key, cap);
    }
    byLimit.set(cap, [...(byLimit.get(cap) ?? []), row.id]);
  }
  for (const [limit, ids] of byLimit) {
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await db
        .from("leave_balances")
        .update({ carry_limit: limit } as never)
        .in("id", ids.slice(i, i + 100))
        .is("carry_limit" as never, null);
      if (error) throw dbError(error, "Could not save leave balances.");
    }
  }
}

/**
 * For callers whose own change is already saved: a failure to update next year's carry is logged,
 * not reported as a failed decision. repairCarryForward puts it right in January and February.
 */
export async function refreshCarryForward(
  db: Db,
  employeeId: string,
  codeId: string,
  year: number,
): Promise<void> {
  try {
    await recalculateCarryForward(db, employeeId, codeId, year);
  } catch (err) {
    console.error("Could not update next year's carried-forward leave:", err);
  }
}

/** Row ids whose carried days an HR adjustment (or balance import) set by hand. */
async function handEditedCarryRows(
  db: Db,
  rowIds: string[],
): Promise<Set<string>> {
  const edited = new Set<string>();
  for (let i = 0; i < rowIds.length; i += 100) {
    const { data, error } = await db
      .from("audit_logs")
      .select("entity_id, metadata")
      .eq("action", "leave_balance_adjusted")
      .in("entity_id", rowIds.slice(i, i + 100));
    if (error) throw dbError(error, "Could not load the balance history.");
    for (const row of data ?? []) {
      const { before, after } = (row.metadata ?? {}) as {
        before?: { carried_forward_days?: unknown };
        after?: { carried_forward_days?: unknown };
      };
      if (
        row.entity_id &&
        Number(before?.carried_forward_days) !==
          Number(after?.carried_forward_days)
      ) {
        edited.add(row.entity_id);
      }
    }
  }
  return edited;
}

/** True unless both times are known and the first is not later. */
function changedAfter(
  updated: string | null | undefined,
  created: string | null | undefined,
): boolean {
  if (!updated || !created) return true;
  return new Date(updated).getTime() > new Date(created).getTime();
}

/**
 * Brings `year`'s carried-forward days back in line for rows that drifted with no event to fix
 * them: created early by a leave application, or rolled over before December leave was decided.
 * The nightly run leaves a number HR set by hand alone. The year-end run does not: there the
 * recalculated figure wins, and HR is told.
 */
export async function repairCarryForward(
  db: Db,
  year: number,
  atRollover = false,
): Promise<{ repaired: number }> {
  type Row = {
    id: string;
    employee_id: string;
    code_id: string;
    carried_forward_days: number | string | null;
    accrued_days: number | string | null;
    used_days: number | string | null;
    created_at?: string | null;
    updated_at?: string | null;
  };
  const rowsOf = (y: number) =>
    fetchAll<Row>((from, to) =>
      db
        .from("leave_balances")
        // "*" so this works before 0172 adds carry_limit.
        .select("*")
        .eq("year", y)
        .order("id")
        .range(from, to),
    );
  const [previous, current, employees] = await Promise.all([
    rowsOf(year - 1),
    rowsOf(year),
    fetchAll<{ id: string; team_id: string | null }>((from, to) =>
      db
        .from("employees")
        .select("id, team_id")
        .eq("active", true)
        .order("id")
        .range(from, to),
    ),
  ]);
  const teamOf = new Map(employees.map((e) => [e.id, e.team_id]));
  const before = new Map(
    previous.map((r) => [`${r.employee_id}|${r.code_id}`, r]),
  );

  const caps = new Map<string, number>();
  const drifted: Row[] = [];
  for (const row of current) {
    const prev = before.get(`${row.employee_id}|${row.code_id}`);
    if (!prev || !teamOf.has(row.employee_id)) continue;
    // Only a change to last year made after the carry was taken can leave it wrong.
    if (!changedAfter(prev.updated_at, row.created_at)) continue;
    const teamId = teamOf.get(row.employee_id) ?? null;
    const capKey = `${row.code_id}|${teamId}`;
    let cap = caps.get(capKey);
    if (cap === undefined) {
      cap = await resolveCarryForwardCapForCode(db, row.code_id, teamId);
      caps.set(capKey, cap);
    }
    const closing =
      Number(prev.carried_forward_days ?? 0) +
      Number(prev.accrued_days ?? 0) -
      Number(prev.used_days ?? 0);
    const current = toHundredths(Number(row.carried_forward_days ?? 0));
    const limit = carryLimit(row, cap, current, year, atRollover);
    if (carriedDays(closing, limit) !== current) drifted.push(row);
  }
  if (drifted.length === 0) return { repaired: 0 };

  const handEdited = atRollover
    ? new Set<string>()
    : await handEditedCarryRows(
        db,
        drifted.map((r) => r.id),
      );
  const toRepair = drifted.filter((r) => !handEdited.has(r.id));
  for (const row of toRepair) {
    // Applies the rehire rule too, and tells HR about each number it changes.
    await recalculateCarryForward(
      db,
      row.employee_id,
      row.code_id,
      year - 1,
      atRollover,
    );
  }
  return { repaired: toRepair.length };
}

async function notifyHrCarryForwardChanged(
  db: Db,
  change: {
    employeeId: string;
    codeId: string;
    year: number;
    oldValue: number;
    newValue: number;
  },
): Promise<void> {
  try {
    const [{ data: emp }, { data: code }] = await Promise.all([
      db
        .from("employees")
        .select("name")
        .eq("id", change.employeeId)
        .maybeSingle(),
      db
        .from("attendance_codes")
        .select("short_code, label")
        .eq("id", change.codeId)
        .maybeSingle(),
    ]);
    const employeeName = emp?.name ?? "An employee";
    const leaveType = code?.label ?? code?.short_code ?? "leave";
    const fmt = (n: number) =>
      n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const { notify, usersWithRole } = await import("@/lib/notify.server");
    // HR's notice. Admins hear it only when there is no active HR person.
    const hr = await usersWithRole(db, "hr_admin");
    const { data: hrPeople, error: hrError } = await db
      .from("employees")
      .select("user_id, status, active")
      .in("user_id", hr);
    if (hrError) throw dbError(hrError, "Could not load the HR people.");
    const activeHr = (hrPeople ?? [])
      .filter((p) => p.active && p.status === "active")
      .map((p) => p.user_id as string);
    const recipients = activeHr.length
      ? activeHr
      : await usersWithRole(db, "admin");
    await notify(
      db,
      recipients.map((userId) => ({
        userId,
        type: "leave_carry_forward_changed",
        entityType: "employee",
        entityId: change.employeeId,
        message: `${employeeName}: ${leaveType} carried into ${change.year} changed from ${fmt(change.oldValue)} to ${fmt(change.newValue)} day(s) because last year's balance changed. Any hand edit to this number was replaced.`,
      })),
    );
  } catch (err) {
    console.warn("Could not notify HR about a carry-forward change:", err);
  }
}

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

    if (error) throw dbError(error, "Could not load leave balances.");
    if (data && data.length > 0) {
      await recalculateCarryForward(db, employeeId, codeId, year);
      return;
    }
  }
  throw new Error(
    "Concurrent modification: failed to record leave consumption after retries",
  );
}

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

    if (error) throw dbError(error, "Could not load leave balances.");
    if (data && data.length > 0) {
      await recalculateCarryForward(db, employeeId, codeId, year);
      return;
    }
  }
  throw new Error(
    "Concurrent modification: failed to restore leave consumption after retries",
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs `run` for each item. An item that throws is retried once, after the
 * rest of the batch, and any item that still fails is returned with its error.
 * Nothing retries a monthly or yearly job later, so this is the only second chance.
 *
 * In a long outage each item can take many seconds to fail. The host would then kill
 * the job before its failure is recorded, so it gives up once nothing has worked for
 * OUTAGE_MS and OUTAGE_EMPLOYEES different people have failed in that time. Items not
 * reached are returned as failed. One employee's bad data never stops the rest.
 */
const OUTAGE_EMPLOYEES = 5;
const OUTAGE_MS = 60_000;

function failedEmployees(ids: string[]): string {
  const unique = [...new Set(ids)];
  const more = unique.length > 10 ? ` and ${unique.length - 10} more` : "";
  return `Employees: ${unique.slice(0, 10).join(", ")}${more}.`;
}

async function runWithOneRetry<T>(
  items: readonly T[],
  employeeOf: (item: T) => string,
  run: (item: T) => Promise<void>,
): Promise<{ item: T; error: unknown }[]> {
  let failingSince: number | null = null;
  const failing = new Set<string>();
  let gaveUp = false;
  const attempt = async (batch: readonly T[]) => {
    const failed: { item: T; error: unknown }[] = [];
    for (const [index, item] of batch.entries()) {
      const itemStartedAt = Date.now();
      try {
        await run(item);
        failingSince = null;
        failing.clear();
      } catch (error) {
        failed.push({ item, error });
        failingSince ??= itemStartedAt;
        failing.add(employeeOf(item));
        if (
          failing.size >= OUTAGE_EMPLOYEES &&
          Date.now() - failingSince > OUTAGE_MS
        ) {
          gaveUp = true;
          for (const rest of batch.slice(index + 1))
            failed.push({ item: rest, error });
          break;
        }
      }
    }
    return failed;
  };
  const failed = await attempt(items);
  if (failed.length === 0 || gaveUp) return failed;
  // The second chance starts afresh, so failures from the first pass cannot cut it short.
  failingSince = null;
  failing.clear();
  return attempt(failed.map((f) => f.item));
}

/**
 * Bulk annual rollover per `(employee_id, code_id, toYear)` row.
 * Reads all `fromYear` rows per employee (PostgREST `.maybeSingle()` errors on >1 row).
 * Insert-only so re-runs never overwrite already-accrued target-year balances.
 */
export async function rolloverAnnualBalances(
  db: Db,
  fromYear: number,
  toYear: number,
): Promise<{ processed: number }> {
  // One statement (migration 0153). Until it is applied, the per-employee path below runs.
  const { data: created, error: rpcError } = await db.rpc(
    "rollover_leave_balances",
    {
      p_from_year: fromYear,
      p_to_year: toYear,
    },
  );
  const settleCarry = async () => {
    await repairCarryForward(db, toYear, true);
    await recordCarryLimits(db, toYear);
  };
  if (!rpcError) {
    await settleCarry();
    return { processed: Number(created) };
  }
  if (!isRpcMissing(rpcError, "rollover_leave_balances")) {
    throw dbError(rpcError, "Could not save leave balances.");
  }

  const activeEmployees = await fetchAll((from, to) =>
    db
      .from("employees")
      .select("*")
      .eq("active", true)
      .order("id")
      .range(from, to),
  );

  let count = 0;
  const rollEmployee = async (emp: (typeof activeEmployees)[number]) => {
    const carryFields: EmployeeCarryFields = emp;
    const carryAllowed = carryAllowedIntoYear(
      toYear,
      carryFields.service_start_date ?? null,
      carryFields.rehired_at ?? null,
    );
    const { data: prevRows, error: prevError } = await db
      .from("leave_balances")
      .select("*")
      .eq("employee_id", emp.id)
      .eq("year", fromYear);
    if (prevError) throw dbError(prevError, "Could not load leave balances.");

    for (const prev of prevRows ?? []) {
      if (!prev.code_id) continue; // pre-migration stray row; nothing to roll forward by code

      const { data: already, error: alreadyError } = await db
        .from("leave_balances")
        .select("id")
        .eq("employee_id", emp.id)
        .eq("code_id", prev.code_id)
        .eq("year", toYear)
        .maybeSingle();
      if (alreadyError)
        throw dbError(alreadyError, "Could not load leave balances.");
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
      const carriedForward = carryAllowed
        ? Math.min(Math.max(0, prevClosing), maxCarryForward)
        : 0;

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
      if (insertError && insertError.code !== "23505") {
        throw dbError(insertError, "Could not save leave balances.");
      }
      count += 1;
    }
  };

  const failed = await runWithOneRetry(
    activeEmployees,
    (emp) => emp.id,
    rollEmployee,
  );
  if (failed.length > 0) {
    throw new Error(
      `Leave rollover: ${failed.length} of ${activeEmployees.length} employees failed. First error: ${errorText(failed[0]!.error)} ${failedEmployees(failed.map((f) => f.item.id))}`,
    );
  }

  await settleCarry();
  return { processed: count };
}

type ResolvedLeaveRule = {
  monthly_allowance: number;
  annual_quota: number | null;
  max_carry_forward: number;
  requires_balance_check: boolean;
  policy_warning_threshold: number | null;
  sandwich_rule_enabled: boolean;
};

export type LeaveRuleInput = {
  code_id: string;
  team_id: string | null;
  monthly_allowance?: number | string | null;
  annual_quota?: number | string | null;
  max_carry_forward?: number | string | null;
  requires_balance_check?: boolean | null;
  policy_warning_threshold?: number | string | null;
  sandwich_rule_enabled?: boolean | null;
};

export function resolveLeaveRule(
  rules: readonly LeaveRuleInput[] | null,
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
    sandwich_rule_enabled: Boolean(rule.sandwich_rule_enabled),
  };
}

/**
 * Monthly accrual job (`leave_rules` code+team, org fallback, else `salary_rules` CL fallback).
 * `leave_accrual_log` (migration 0039) prevents duplicate monthly credits; caller supplies IST
 * `month`/`year` (ADR-0009). Claim and balance update are atomic via `accrue_leave_slot` (0080).
 * Mid-month joiners/leavers are prorated via `leave-proration.ts`.
 */
export async function accrueMonthlyLeaveBalances(
  db: Db,
  year: number,
  month: number,
): Promise<{ processed: number; skipped: number }> {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("accrueMonthlyLeaveBalances requires month 1-12.");
  }

  // select("*") so this works before 0130 adds service_start_date.
  const activeEmployees = await fetchAll((from, to) =>
    db
      .from("employees")
      .select("*")
      .eq("active", true)
      .order("id")
      .range(from, to),
  );
  if (activeEmployees.length === 0) {
    return { processed: 0, skipped: 0 };
  }

  const { data: rules, error: rulesError } = await db
    .from("leave_rules")
    .select("*");
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const leaveRules = rules ?? [];

  let count = 0;
  let skipped = 0;

  const endDateOf = (emp: {
    last_working_day?: string | null;
    exit_date?: string | null;
  }) => emp.last_working_day ?? emp.exit_date ?? null;

  /**
   * Make sure the balance row exists first (carry-forward is applied when it
   * is created), then claim and credit the month in one call. Returns false
   * when this month was already credited.
   */
  const creditSlot = async (slot: Slot): Promise<boolean> => {
    const { employeeId, codeId, amount, quota: annualQuota } = slot;
    const balance = await getOrInitializeLeaveBalance(
      db,
      employeeId,
      slot.year,
      codeId,
    );
    // accrue_leave_slot caps the whole balance at the quota, which would cut a higher number HR
    // set. At or above the quota, claim the month and add nothing.
    const full = annualQuota !== null && balance.accrued_days >= annualQuota;
    const { data, error } = await db.rpc("accrue_leave_slot", {
      p_employee_id: employeeId,
      p_code_id: codeId,
      p_year: slot.year,
      p_month: slot.month,
      p_amount: full ? 0 : amount,
      // NULL means "no annual quota": accrue_leave_slot handles it (migration 0080).
      // The generated type declares this arg non-null, so the cast is needed.
      p_annual_quota: (full ? null : annualQuota) as number,
    });
    if (error) throw dbError(error, "Could not process leave rules.");
    return data === true;
  };
  const credited = new Set<string>();

  // Every shared read happens here, before any write, so a failed read stops the job untouched.
  type Slot = {
    employeeId: string;
    codeId: string;
    amount: number;
    quota: number | null;
    year: number;
    month: number;
  };
  const slots: Slot[] = [];
  const lastMonth =
    month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const startOf = (emp: {
    service_start_date?: string | null;
    join_date?: string | null;
  }) => emp.service_start_date ?? emp.join_date ?? null;
  /** This month, and last month too for someone who started in it: they may be added late. */
  const addSlots = (
    emp: (typeof activeEmployees)[number],
    codeId: string,
    allowance: number,
    quota: number | null,
  ) => {
    const start = startOf(emp);
    const lastKey = `${lastMonth.year}-${String(lastMonth.month).padStart(2, "0")}`;
    const periods = start?.startsWith(lastKey)
      ? [lastMonth, { year, month }]
      : [{ year, month }];
    for (const period of periods) {
      const amount = prorateMonthlyAllowance(
        allowance,
        period.year,
        period.month,
        start,
        endDateOf(emp),
      );
      if (amount <= 0) continue;
      slots.push({ employeeId: emp.id, codeId, amount, quota, ...period });
    }
  };
  if (leaveRules.length > 0) {
    const codeIds = [...new Set(leaveRules.map((r) => r.code_id))];
    for (const emp of activeEmployees) {
      for (const codeId of codeIds) {
        const resolved = resolveLeaveRule(leaveRules, codeId, emp.team_id);
        if (!resolved || resolved.monthly_allowance <= 0) continue;

        addSlots(
          emp,
          codeId,
          resolved.monthly_allowance,
          resolved.annual_quota,
        );
      }
    }
  } else {
    const { data: clCode, error: clError } = await db
      .from("attendance_codes")
      .select("id")
      .eq("short_code", "CL")
      .maybeSingle();
    if (clError) throw dbError(clError, "Could not load attendance codes.");
    const codeId = clCode?.id as string | undefined;
    if (!codeId) {
      return { processed: 0, skipped: 0 };
    }

    const { data: salaryRule, error: salaryError } = await db
      .from("salary_rules")
      .select("cl_monthly_allowance")
      .is("team_id", null)
      .maybeSingle();
    if (salaryError) throw dbError(salaryError, "Could not load salary rules.");
    const allowance =
      salaryRule?.cl_monthly_allowance != null
        ? Number(salaryRule.cl_monthly_allowance)
        : 1;

    for (const emp of activeEmployees) addSlots(emp, codeId, allowance, null);
  }

  // Rows next year already has (a January leave application made early), and in January the rows
  // of this year, which a late December credit changes.
  const rowsAfter = async (y: number) => {
    const rows = await fetchAll<{ employee_id: string; code_id: string }>(
      (from, to) =>
        db
          .from("leave_balances")
          .select("employee_id, code_id")
          .eq("year", y + 1)
          .order("id")
          .range(from, to),
    );
    return new Set(rows.map((r) => `${r.employee_id}|${r.code_id}`));
  };
  const hasNextYear = new Map<number, Set<string>>();
  for (const y of new Set(slots.map((s) => s.year))) {
    hasNextYear.set(y, await rowsAfter(y));
  }
  await markMonthsCredited(db, await typedBalancesSince(db, year));

  const failed = await runWithOneRetry(
    slots,
    (slot) => slot.employeeId,
    async (slot) => {
      const pair = `${slot.employeeId}|${slot.codeId}`;
      const key = `${pair}|${slot.year}-${slot.month}`;
      const fresh = await creditSlot(slot);
      if (fresh) {
        count += 1;
        credited.add(key);
      } else if (!credited.has(key)) {
        skipped += 1;
      }
      // Only after a real credit, so a daily re-run never rewrites a number HR set.
      if (credited.has(key) && hasNextYear.get(slot.year)?.has(pair)) {
        await recalculateCarryForward(
          db,
          slot.employeeId,
          slot.codeId,
          slot.year,
        );
      }
    },
  );
  if (failed.length > 0) {
    throw new Error(
      `Leave accrual: ${failed.length} of ${slots.length} credits failed (${count} credited, ${skipped} already done). First error: ${errorText(failed[0]!.error)} ${failedEmployees(failed.map((f) => f.item.employeeId))}`,
    );
  }

  // The rollover may have run before December leave was decided.
  if (month <= 2) await repairCarryForward(db, year);

  return { processed: count, skipped };
}

type TypedBalance = {
  employee_id: string;
  code_id: string;
  year: number;
  /** When HR imported or typed it. */
  at: Date;
};

/**
 * A balance HR imports or types already includes its month, so that month and every earlier one of
 * the year are recorded as credited, with nothing added. In January that covers last December too.
 */
async function markMonthsCredited(
  db: Db,
  typed: TypedBalance[],
): Promise<void> {
  const rows = new Map<
    string,
    {
      employee_id: string;
      code_id: string;
      year: number;
      month: number;
      amount: number;
    }
  >();
  for (const t of typed) {
    const ist = new Date(t.at.getTime() + 330 * 60_000);
    const [year, month] = [ist.getUTCFullYear(), ist.getUTCMonth() + 1];
    const months: [number, number][] = [];
    const last = t.year < year ? 12 : t.year === year ? month : 0;
    for (let m = 1; m <= last; m++) months.push([t.year, m]);
    if (t.year === year && month === 1) months.push([year - 1, 12]);
    for (const [y, m] of months) {
      rows.set(`${t.employee_id}|${t.code_id}|${y}|${m}`, {
        employee_id: t.employee_id,
        code_id: t.code_id,
        year: y,
        month: m,
        amount: 0,
      });
    }
  }
  const all = [...rows.values()];
  for (let i = 0; i < all.length; i += 500) {
    const { error } = await db
      .from("leave_accrual_log")
      .upsert(all.slice(i, i + 500), {
        onConflict: "employee_id,code_id,year,month",
        ignoreDuplicates: true,
      });
    if (error) throw dbError(error, "Could not record the credited months.");
  }
}

type Days = { carried_forward_days?: unknown; accrued_days?: unknown };

/**
 * Whether an adjustment counts as typing the balance: an import always does; on the balance
 * screen only a change to the earned or carried days does, not one to the used days alone.
 */
function typedTheBalance(change: {
  source?: unknown;
  before?: Days;
  after?: Days;
}): boolean {
  if (change.source === "opening_balance_import") return true;
  const { before, after } = change;
  return (
    Number(before?.accrued_days) !== Number(after?.accrued_days) ||
    Number(before?.carried_forward_days) !== Number(after?.carried_forward_days)
  );
}

/** For a balance HR imports that already holds the number: nothing changes, its month counts. */
export async function markTypedBalance(
  db: Db,
  balance: Omit<TypedBalance, "at">,
): Promise<void> {
  await markMonthsCredited(db, [{ ...balance, at: new Date() }]);
}

/**
 * Balances typed since last December, read from the audit log. This covers entries made before
 * months were marked as they were typed, so the first nightly run adds nothing on top of them.
 */
async function typedBalancesSince(
  db: Db,
  year: number,
): Promise<TypedBalance[]> {
  const rows = await fetchAll<{
    metadata: unknown;
    created_at: string;
  }>((from, to) =>
    db
      .from("audit_logs")
      .select("metadata, created_at")
      .eq("action", "leave_balance_adjusted")
      .gte("created_at", `${year - 1}-12-01`)
      .order("id")
      .range(from, to),
  );
  return rows.flatMap((row) => {
    const m = (row.metadata ?? {}) as Partial<TypedBalance> &
      Parameters<typeof typedTheBalance>[0];
    return m.employee_id && m.code_id && m.year && typedTheBalance(m)
      ? [
          {
            employee_id: m.employee_id,
            code_id: m.code_id,
            year: m.year,
            at: new Date(row.created_at),
          },
        ]
      : [];
  });
}

/**
 * Rehire: the person's leave balances for the current leave year start fresh and are
 * pro-rated from the new service start date, exactly like a new joiner (the same rules and
 * `prorateMonthlyAllowance` the monthly accrual uses, with the service start as the join date).
 *
 * Balances and accrual-log rows left from the previous stint for the current year are removed
 * (replaced, never added to) and nothing is carried forward. The months credited here are
 * written to `leave_accrual_log`, so the monthly job does not credit them a second time.
 * Does nothing when the new service starts in a later year; the monthly job handles that year.
 *
 * Codes without a monthly allowance get no row here; when one is created later
 * (getOrInitializeLeaveBalance) or rolled over, the service-start floor (carryAllowedIntoYear)
 * keeps the earlier stint's balance out, and recalculateCarryForward never pushes an old-year
 * change into the rehire year.
 */
export async function resetLeaveBalancesForRehire(
  db: Db,
  employeeId: string,
  serviceStartDate: string,
  today: { year: number; month: number } = {
    year: Number(getTodayInIst().slice(0, 4)),
    month: Number(getTodayInIst().slice(5, 7)),
  },
): Promise<{ year: number; codes: number }> {
  const year = today.year;
  const startYear = Number(serviceStartDate.slice(0, 4));
  if (startYear > year) return { year, codes: 0 };
  const startMonth =
    startYear < year ? 1 : Number(serviceStartDate.slice(5, 7));
  const lastMonth = Math.max(today.month, startMonth);

  const { data: rules, error: rulesError } = await db
    .from("leave_rules")
    .select("*");
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const leaveRules = rules ?? [];
  const { data: emp, error: empError } = await db
    .from("employees")
    .select("team_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (empError) throw dbError(empError, "Could not load employee details.");

  const slots: { codeId: string; allowance: number; quota: number | null }[] =
    [];
  if (leaveRules.length > 0) {
    for (const codeId of new Set(leaveRules.map((r) => r.code_id as string))) {
      const resolved = resolveLeaveRule(leaveRules, codeId, emp?.team_id);
      if (resolved && resolved.monthly_allowance > 0) {
        slots.push({
          codeId,
          allowance: resolved.monthly_allowance,
          quota: resolved.annual_quota,
        });
      }
    }
  } else {
    const { data: clCode, error: clError } = await db
      .from("attendance_codes")
      .select("id")
      .eq("short_code", "CL")
      .maybeSingle();
    if (clError) throw dbError(clError, "Could not load attendance codes.");
    if (clCode?.id) {
      const { data: salaryRule, error: salaryError } = await db
        .from("salary_rules")
        .select("cl_monthly_allowance")
        .is("team_id", null)
        .maybeSingle();
      if (salaryError)
        throw dbError(salaryError, "Could not load salary rules.");
      slots.push({
        codeId: clCode.id as string,
        allowance:
          salaryRule?.cl_monthly_allowance != null
            ? Number(salaryRule.cl_monthly_allowance)
            : 1,
        quota: null,
      });
    }
  }

  const { error: delBal } = await db
    .from("leave_balances")
    .delete()
    .eq("employee_id", employeeId)
    .eq("year", year);
  if (delBal) throw dbError(delBal, "Could not reset leave balances.");
  const { error: delLog } = await db
    .from("leave_accrual_log")
    .delete()
    .eq("employee_id", employeeId)
    .eq("year", year);
  if (delLog) throw dbError(delLog, "Could not reset leave balances.");

  for (const slot of slots) {
    let accrued = 0;
    const logRows: {
      employee_id: string;
      code_id: string;
      year: number;
      month: number;
      amount: number;
    }[] = [];
    for (let m = startMonth; m <= lastMonth; m++) {
      let amount = prorateMonthlyAllowance(
        slot.allowance,
        year,
        m,
        serviceStartDate,
        null,
      );
      if (slot.quota != null) amount = Math.min(amount, slot.quota - accrued);
      amount = Math.max(0, amount);
      accrued += amount;
      if (amount > 0 || m === startMonth) {
        logRows.push({
          employee_id: employeeId,
          code_id: slot.codeId,
          year,
          month: m,
          amount,
        });
      }
    }
    const { error: insBal } = await db.from("leave_balances").insert({
      employee_id: employeeId,
      code_id: slot.codeId,
      year,
      carried_forward_days: 0,
      accrued_days: accrued,
      used_days: 0,
    });
    if (insBal) throw dbError(insBal, "Could not save leave balances.");
    if (logRows.length > 0) {
      const { error: insLog } = await db
        .from("leave_accrual_log")
        .insert(logRows);
      if (insLog) throw dbError(insLog, "Could not save leave balances.");
    }
  }
  return { year, codes: slots.length };
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Raises a pending comp-off credit when an employee works a week-off or mandatory holiday
 * for at least COMP_OFF_MIN_MINUTES. Eligibility follows payroll treatment "paid_working";
 * UNIQUE(employee_id, date) on `comp_off_credits` (0040) prevents concurrent duplicates;
 * target code is flagged `is_comp_off_credit_target`. Credit lapses after COMP_OFF_EXPIRY_DAYS.
 */
export async function creditCompOffIfEligible(
  db: Db,
  params: {
    employeeId: string;
    date: string;
    codeShortCode: string;
    checkInAt?: string | null;
    checkOutAt?: string | null;
    majorityDate?: string | null;
  },
): Promise<{
  credited: boolean;
  reason?: string;
  creditId?: string | undefined;
}> {
  const { data: markedCode, error: markedError } = await db
    .from("attendance_codes")
    .select("id, short_code, payroll_treatment")
    .eq("short_code", params.codeShortCode.toUpperCase())
    .maybeSingle();
  if (markedError)
    throw dbError(markedError, "Could not load attendance codes.");

  if (!markedCode || markedCode.payroll_treatment !== "paid_working") {
    return { credited: false, reason: "not_working_code" };
  }

  const { data: emp, error: empError } = await db
    .from("employees")
    .select("id, user_id, team_id, location_id")
    .eq("id", params.employeeId)
    .maybeSingle();
  if (empError) throw dbError(empError, "Could not load employee details.");

  // Majority-hours attribution date (ADR 0031).
  let evaluationDate = params.majorityDate ?? null;
  if (!evaluationDate && params.checkInAt && params.checkOutAt) {
    evaluationDate = getMajorityDateForSession(
      params.checkInAt,
      params.checkOutAt,
      params.date,
    ).majorityDate;
  }

  const { data: sessions, error: sessionsError } = await db
    .from("work_sessions")
    .select("id, check_in_at, check_out_at, worked_minutes, break_minutes")
    .eq("employee_id", params.employeeId)
    .eq("date", params.date);
  if (sessionsError)
    throw dbError(sessionsError, "Could not load work sessions.");

  const sessionList = sessions ?? [];
  if (!evaluationDate) {
    for (const s of sessionList) {
      if (s.check_in_at && s.check_out_at) {
        const maj = getMajorityDateForSession(
          s.check_in_at,
          s.check_out_at,
          params.date,
        );
        if (maj.isCrossMidnight) {
          evaluationDate = maj.majorityDate;
          break;
        }
      }
    }
  }
  evaluationDate = evaluationDate ?? params.date;

  // Employee's own calendar (all-location rows plus their location).
  const { data: holidayRows, error: holidayError } = await db
    .from("company_holidays")
    .select("id, name, is_optional, date, location_id")
    .eq("date", evaluationDate)
    .eq("is_optional", false);
  if (holidayError)
    throw dbError(holidayError, "Could not load company holidays.");
  const holiday = holidaysForEmployee(
    holidayRows ?? [],
    emp?.location_id ?? null,
  )[0];

  let isEligibleDay = Boolean(holiday);

  if (!isEligibleDay) {
    const { data: rules, error: rulesError } = await db
      .from("salary_rules")
      .select("*");
    if (rulesError) throw dbError(rulesError, "Could not load salary rules.");
    const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
    const snapshot = buildSnapshot(
      (rules ?? []).map((r) => ({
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
      isWeekOff(
        evaluationDate,
        rule.week_off_pattern,
        rule.custom_week_off_days,
      )
    ) {
      isEligibleDay = true;
    }
  }

  if (!isEligibleDay) {
    return { credited: false, reason: "regular_workday" };
  }

  const { data: targetCode, error: targetError } = await db
    .from("attendance_codes")
    .select("id")
    .eq("is_comp_off_credit_target", true)
    .maybeSingle();
  if (targetError)
    throw dbError(targetError, "Could not load attendance codes.");
  const compOffCodeId = targetCode?.id as string | undefined;
  if (!compOffCodeId) {
    return { credited: false, reason: "no_comp_off_code_configured" };
  }

  // Net minutes, as the rest of worktime counts them: the stored figure already leaves out
  // breaks. Clock times are used only when nothing is stored, less any recorded break.
  let workedMinutes = sessionList.reduce(
    (sum, s) => sum + Number(s.worked_minutes ?? 0),
    0,
  );
  if (!sessionList.some((s) => s.worked_minutes != null)) {
    if (params.checkInAt && params.checkOutAt) {
      const maj = getMajorityDateForSession(
        params.checkInAt,
        params.checkOutAt,
        params.date,
      );
      const breaks = sessionList.reduce(
        (sum, s) => sum + Number(s.break_minutes ?? 0),
        0,
      );
      workedMinutes = maj.startMinutes + maj.endMinutes - breaks;
    } else if (sessionList.length === 0) {
      const { data: evalSessions, error: evalError } = await db
        .from("work_sessions")
        .select("worked_minutes")
        .eq("employee_id", params.employeeId)
        .eq("date", evaluationDate);
      if (evalError) throw dbError(evalError, "Could not load work sessions.");
      workedMinutes = (evalSessions ?? []).reduce(
        (sum, s) => sum + Number(s.worked_minutes ?? 0),
        0,
      );
    }
  }
  if (workedMinutes < COMP_OFF_MIN_MINUTES) {
    return { credited: false, reason: "below_min_hours" };
  }

  // UNIQUE(employee_id, date) race means a concurrent call already raised this day.
  const creditId = crypto.randomUUID();
  const { error: claimError } = await db.from("comp_off_credits").insert({
    id: creditId,
    employee_id: params.employeeId,
    date: evaluationDate,
    code_id: compOffCodeId,
    status: "pending",
    worked_minutes: workedMinutes,
    expires_on: addDaysToIsoDate(evaluationDate, COMP_OFF_EXPIRY_DAYS),
  });
  if (claimError) {
    if (claimError.code === "23505") {
      return { credited: false, reason: "already_credited" };
    }
    throw dbError(claimError, "Could not save comp off credits.");
  }

  return { credited: false, reason: "pending_approval", creditId };
}

/**
 * Approves a pending comp-off credit and adds the day to the balance. The
 * status change and the balance update run in one SQL function
 * (`approve_comp_off_credit`, migration 0080). Refuses an expired credit.
 */
export async function approveCompOffCredit(
  db: Db,
  params: { creditId: string; approverUserId: string },
): Promise<{ approved: true }> {
  const { data: credit, error: readError } = await db
    .from("comp_off_credits")
    .select("id, employee_id, date, code_id")
    .eq("id", params.creditId)
    .maybeSingle();
  if (readError) throw dbError(readError, "Could not load comp off credits.");
  if (!credit) throw new Error("Comp-off credit not found.");

  const year = parseInt(String(credit.date).slice(0, 4), 10);
  await getOrInitializeLeaveBalance(
    db,
    credit.employee_id,
    year,
    credit.code_id,
  );

  const { error } = await db.rpc("approve_comp_off_credit", {
    p_credit_id: params.creditId,
    p_approver_user_id: params.approverUserId,
  });
  if (error) throw dbError(error, "Could not process comp off credits.");

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: params.approverUserId,
      entityType: "comp_off_credit",
      entityId: params.creditId,
      action: "comp_off_approved",
      metadata: { date: credit.date, employee_id: credit.employee_id },
    },
    { critical: true },
  );

  return { approved: true };
}

export type AdjustLeaveBalanceParams = {
  employeeId: string;
  codeId: string;
  year: number;
  actorUserId: string;
  reason: string;
  accruedDays?: number;
  carriedForwardDays?: number;
  usedDays?: number;
  metadata?: Record<string, unknown>;
};

export type AdjustLeaveBalanceResult = {
  balanceId: string;
  created: boolean;
  before: {
    carried_forward_days: number;
    accrued_days: number;
    used_days: number;
  };
  after: {
    carried_forward_days: number;
    accrued_days: number;
    used_days: number;
  };
};

/**
 * The one audited path for changing a leave balance by hand (the Leave Balances panel and the
 * opening-balance import both call it). It requires a reason, takes the row through
 * `lock_leave_balance` (which creates it the way an accrual would when it is missing), updates
 * only if the row still holds the values it just read, writes a `critical` audit row with the
 * before and after values, and puts the old values back when the audit row cannot be written, so
 * there is no change without an audit trail. The audit row is the balance-change history.
 */
export async function adjustLeaveBalance(
  db: Db,
  params: AdjustLeaveBalanceParams,
): Promise<AdjustLeaveBalanceResult> {
  const reason = params.reason?.trim() ?? "";
  if (!reason)
    throw new Error("A reason is required for a balance adjustment.");
  if (reason.length > 500) {
    throw new Error("The reason must be 500 characters or fewer.");
  }

  const { data: existing, error: existingError } = await db
    .from("leave_balances")
    .select("id")
    .eq("employee_id", params.employeeId)
    .eq("code_id", params.codeId)
    .eq("year", params.year)
    .maybeSingle();
  if (existingError)
    throw dbError(existingError, "Could not load leave balances.");

  const { data: locked, error: lockError } = await db.rpc(
    "lock_leave_balance",
    {
      _employee_id: params.employeeId,
      _code_id: params.codeId,
      _year: params.year,
    },
  );
  if (lockError) throw dbError(lockError, "Could not process leave balances.");
  if (!locked) throw new Error("Leave balance not found.");

  const before = {
    carried_forward_days: Number(locked.carried_forward_days),
    accrued_days: Number(locked.accrued_days),
    used_days: Number(locked.used_days),
  };
  const after = {
    carried_forward_days:
      params.carriedForwardDays ?? before.carried_forward_days,
    accrued_days: params.accruedDays ?? before.accrued_days,
    used_days: params.usedDays ?? before.used_days,
  };

  const { data: updated, error: updateError } = await db
    .from("leave_balances")
    .update({ ...after, updated_at: new Date().toISOString() })
    .eq("id", locked.id)
    .eq("carried_forward_days", before.carried_forward_days)
    .eq("accrued_days", before.accrued_days)
    .eq("used_days", before.used_days)
    .select("id");
  if (updateError) throw dbError(updateError, "Could not load leave balances.");
  if (!updated || updated.length === 0) {
    throw new Error(
      "The balance changed while it was being updated. Try again.",
    );
  }

  try {
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: params.actorUserId,
        entityType: "leave_balance",
        entityId: locked.id,
        action: "leave_balance_adjusted",
        metadata: {
          ...(params.metadata ?? {}),
          reason,
          employee_id: params.employeeId,
          code_id: params.codeId,
          year: params.year,
          before,
          after,
        },
      },
      { critical: true },
    );
  } catch (err) {
    // No audit row, no change: put the old values back.
    const { error: undoError } = await db
      .from("leave_balances")
      .update({ ...before, updated_at: new Date().toISOString() })
      .eq("id", locked.id);
    // The original error is what the caller needs; the undo failure is for the logs.
    if (undoError) {
      console.error(
        "Could not restore a leave balance after a failed audit write:",
        undoError,
      );
    }
    throw err;
  }

  if (typedTheBalance({ source: params.metadata?.["source"], before, after })) {
    try {
      await markMonthsCredited(db, [
        {
          employee_id: params.employeeId,
          code_id: params.codeId,
          year: params.year,
          at: new Date(),
        },
      ]);
    } catch (err) {
      // The change is saved and audited; the nightly credit reads the audit entry and marks it.
      console.error("Could not record the credited months:", err);
    }
  }
  await refreshCarryForward(db, params.employeeId, params.codeId, params.year);
  return { balanceId: locked.id, created: !existing, before, after };
}

/**
 * Nightly sweep expiring comp-off credits past their 90-day `expires_on` window (ADR-0031).
 * Approved credits are consumed FIFO up to `used_days`; remaining expired approved credits
 * are deducted from `leave_balances.accrued_days`. Pending expired credits are marked expired.
 */
export async function expireStaleCompOffCredits(
  db: Db,
  asOfDate?: string,
): Promise<{ expiredCount: number; decrementedDays: number }> {
  const today = asOfDate ?? getTodayInIst();

  // One transaction (migration 0152). Until it is applied, the per-credit path below runs.
  const { data: swept, error: rpcError } = await db.rpc(
    "expire_stale_comp_off_credits",
    { p_today: today },
  );
  if (!rpcError) {
    const result = swept as { expiredCount: number; decrementedDays: number };
    return {
      expiredCount: Number(result.expiredCount),
      decrementedDays: Number(result.decrementedDays),
    };
  }
  if (!isRpcMissing(rpcError, "expire_stale_comp_off_credits")) {
    throw dbError(rpcError, "Could not process comp off credits.");
  }

  const pendingCredits = await fetchAll((from, to) =>
    db
      .from("comp_off_credits")
      .select("id, date, expires_on")
      .eq("status", "pending")
      .order("id")
      .range(from, to),
  );

  let expiredCount = 0;
  for (const c of pendingCredits ?? []) {
    const exp = c.expires_on ?? addDaysToIsoDate(c.date, COMP_OFF_EXPIRY_DAYS);
    if (exp < today) {
      const { error: expireError } = await db
        .from("comp_off_credits")
        .update({ status: "expired" })
        .eq("id", c.id);
      if (expireError)
        throw dbError(expireError, "Could not update comp off credits.");
      expiredCount++;
    }
  }

  // Ordered by id for stable pagination; each group is sorted by date below.
  const approvedCredits = await fetchAll((from, to) =>
    db
      .from("comp_off_credits")
      .select("id, employee_id, code_id, date, expires_on, created_at")
      .eq("status", "approved")
      .order("id")
      .range(from, to),
  );

  if (!approvedCredits || approvedCredits.length === 0) {
    return { expiredCount, decrementedDays: 0 };
  }

  type GroupKey = string;
  const groups = new Map<GroupKey, typeof approvedCredits>();
  for (const credit of approvedCredits) {
    const year = Number(credit.date.slice(0, 4));
    const key = `${credit.employee_id}:${credit.code_id}:${year}`;
    const list = groups.get(key) ?? [];
    list.push(credit);
    groups.set(key, list);
  }

  let decrementedDays = 0;

  for (const [key, credits] of groups.entries()) {
    const parts = key.split(":");
    const employeeId = parts[0];
    const codeId = parts[1];
    const yearStr = parts[2];
    if (!employeeId || !codeId || !yearStr) continue;
    const year = Number(yearStr);

    const { data: balance, error: balErr } = await db
      .from("leave_balances")
      .select("id, accrued_days, used_days, carried_forward_days")
      .eq("employee_id", employeeId)
      .eq("code_id", codeId)
      .eq("year", year)
      .maybeSingle();

    if (balErr) throw dbError(balErr, "Could not load leave balances.");

    credits.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.created_at ?? "").localeCompare(b.created_at ?? "");
    });

    // Each credit is worth one day. Usage can be a half day (0.5), so a credit
    // may be partly used: only its unused part is lost when it expires.
    let usageLeft = Number(balance?.used_days ?? 0);
    let unavailedExpiredInGroup = 0;

    for (let i = 0; i < credits.length; i++) {
      const consumed = Math.min(1, Math.max(0, usageLeft));
      usageLeft -= consumed;
      if (consumed >= 1) {
        continue;
      }
      const credit = credits[i];
      if (!credit) continue;
      const exp =
        credit.expires_on ??
        addDaysToIsoDate(credit.date, COMP_OFF_EXPIRY_DAYS);
      if (exp < today) {
        const { error: updErr } = await db
          .from("comp_off_credits")
          .update({ status: "expired" })
          .eq("id", credit.id);
        if (updErr) throw dbError(updErr, "Could not update comp off credits.");

        expiredCount++;
        unavailedExpiredInGroup += 1 - consumed;
      }
    }

    if (unavailedExpiredInGroup > 0 && balance) {
      const currentAccrued = Number(balance.accrued_days ?? 0);
      const newAccrued = Math.max(0, currentAccrued - unavailedExpiredInGroup);
      const { error: balUpdErr } = await db
        .from("leave_balances")
        .update({
          accrued_days: newAccrued,
          updated_at: new Date().toISOString(),
        })
        .eq("id", balance.id);
      if (balUpdErr)
        throw dbError(balUpdErr, "Could not update leave balances.");

      decrementedDays += unavailedExpiredInGroup;
    }
  }

  return { expiredCount, decrementedDays };
}
