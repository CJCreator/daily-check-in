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
 * Migrations 0152 and 0153 add two set-based functions. The generated types do not list them yet,
 * so the calls go through this type.
 */
type UntypedRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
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

/**
 * WP 4.7: comp-off needs at least this many worked minutes on the day
 * (4 hours, a half day) before a credit is raised.
 */
export const COMP_OFF_MIN_MINUTES = 240;

/** WP 4.7: a comp-off credit lapses this many days after the worked day. */
export const COMP_OFF_EXPIRY_DAYS = 90;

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
    // Ticket 09: Comp-Off balances enforce a strict 0-day carry-forward cap across annual rollover
    return 0;
  }

  const { data: rules, error: rulesError } = await db
    .from("leave_rules")
    .select("code_id, team_id, max_carry_forward")
    .eq("code_id", codeId);
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const resolved = resolveLeaveRule(rules ?? [], codeId, teamId ?? null);
  if (resolved) return resolved.max_carry_forward;

  // No leave_rules row for this code at all (e.g. general CL fallback)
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
    // IST is UTC+05:30.
    const recordedYear = new Date(
      recorded.getTime() + 330 * 60_000,
    ).getUTCFullYear();
    if (recordedYear > startYear) floorYear = startYear + 1;
  }
  return year - 1 >= floorYear;
}

/** Employee columns read by the carry-over rules. service_start_date and rehired_at arrive with migration 0130, so the generated types may lack them. */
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

  // Calculate opening balance from the previous year's closing balance for
  // this same code only — never from a different leave type's row.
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
      // Rehire: nothing comes across from the earlier period of service.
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

/** True for the first or second half of a day (a Half-Day Leave slot). */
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

/** Two slots on the same day overlap unless they are different halves. */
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
 * yet (the rollover will compute it then). Exported for unit tests.
 */
export async function recalculateCarryForward(
  db: Db,
  employeeId: string,
  codeId: string,
  year: number,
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
      .select("id, carried_forward_days")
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
    const wanted = Math.min(Math.max(0, closing), cap);
    const current = Number(next.carried_forward_days ?? 0);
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

/** Tells HR and Admin users that a carried-forward balance was changed. Never throws. */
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
    const hr = await usersWithRole(db, "hr_admin");
    const admins = await usersWithRole(db, "admin");
    const recipients = [...new Set([...hr, ...admins])];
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

/** Text of a thrown value, for the summary message of a failed batch. */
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

/** Who failed, for the summary message; the list is cut short to keep it readable. */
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
  // Since the last success.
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
  // One statement (migration 0153). Until it is applied, the per-employee path below runs.
  const { data: created, error: rpcError } = await (
    db as unknown as UntypedRpc
  ).rpc("rollover_leave_balances", {
    p_from_year: fromYear,
    p_to_year: toYear,
  });
  if (!rpcError) return { processed: Number(created) };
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

      // F16: skip if this (employee, code, toYear) row already exists —
      // never overwrite a year that may already have accrual posted to it.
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
      // Rehire: nothing is carried from before the current period of service.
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

  // One employee's failure must not cost the others their rollover.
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

/**
 * Resolve effective leave rule for an attendance code and team,
 * falling back to org-wide rule (team_id === null).
 */
/** The leave_rules columns that resolveLeaveRule reads. */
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
 * Monthly accrual job crediting active employees' leave balances based on
 * configured leave_rules (code+team, org fallback), or the salary_rules CL
 * fallback when no leave_rules exist at all.
 *
 * F16: each (employee, code, year, month) credit is recorded in
 * `leave_accrual_log` (unique, migration 0039), and a month already
 * recorded there is skipped rather than credited again. `month` must be
 * supplied by the caller (the cron route derives it from
 * `getCurrentMonthInIst`/`getCurrentYearInIst`, not server UTC — ADR-0009
 * requires IST for date-boundary decisions).
 *
 * L9 / WP 4.7: the claim and the balance update run in one SQL function
 * (`accrue_leave_slot`, migration 0080). A failed balance update rolls the
 * claim back with it, so the month is retried on the next run instead of
 * being lost.
 *
 * WP 4.7 proration: an employee who joined or left during the month is
 * credited only for the days they were employed (see leave-proration.ts).
 */
export async function accrueMonthlyLeaveBalances(
  db: Db,
  year: number,
  month: number,
): Promise<{ processed: number; skipped: number }> {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("accrueMonthlyLeaveBalances requires month 1-12.");
  }

  const activeEmployees = await fetchAll((from, to) =>
    db
      .from("employees")
      .select("id, team_id, join_date, last_working_day, exit_date")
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

  /** Last working day, or the exit date when that is not set. */
  const endDateOf = (emp: {
    last_working_day?: string | null;
    exit_date?: string | null;
  }) => emp.last_working_day ?? emp.exit_date ?? null;

  /**
   * Make sure the balance row exists first (carry-forward is applied when it
   * is created), then claim and credit the month in one call. Returns false
   * when this month was already credited.
   */
  const creditSlot = async (
    employeeId: string,
    codeId: string,
    amount: number,
    annualQuota: number | null,
  ): Promise<boolean> => {
    await getOrInitializeLeaveBalance(db, employeeId, year, codeId);
    const { data, error } = await db.rpc("accrue_leave_slot", {
      p_employee_id: employeeId,
      p_code_id: codeId,
      p_year: year,
      p_month: month,
      p_amount: amount,
      // NULL means "no annual quota": accrue_leave_slot handles it (migration 0080).
      // The generated type declares this arg non-null, so the cast is needed.
      p_annual_quota: annualQuota as number,
    });
    if (error) throw dbError(error, "Could not process leave rules.");
    return data === true;
  };

  // Every shared read happens here, before any write, so a failed read stops the job untouched.
  type Slot = {
    employeeId: string;
    codeId: string;
    amount: number;
    quota: number | null;
  };
  const slots: Slot[] = [];
  if (leaveRules.length > 0) {
    const codeIds = [...new Set(leaveRules.map((r) => r.code_id))];
    for (const emp of activeEmployees) {
      for (const codeId of codeIds) {
        const resolved = resolveLeaveRule(leaveRules, codeId, emp.team_id);
        if (!resolved || resolved.monthly_allowance <= 0) continue;

        const amount = prorateMonthlyAllowance(
          resolved.monthly_allowance,
          year,
          month,
          emp.join_date,
          endDateOf(emp),
        );
        if (amount <= 0) continue;
        slots.push({
          employeeId: emp.id,
          codeId,
          amount,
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

    for (const emp of activeEmployees) {
      const amount = prorateMonthlyAllowance(
        allowance,
        year,
        month,
        emp.join_date,
        endDateOf(emp),
      );
      if (amount <= 0) continue;
      slots.push({ employeeId: emp.id, codeId, amount, quota: null });
    }
  }

  const failed = await runWithOneRetry(
    slots,
    (slot) => slot.employeeId,
    async (slot) => {
      const credited = await creditSlot(
        slot.employeeId,
        slot.codeId,
        slot.amount,
        slot.quota,
      );
      if (credited) count += 1;
      else skipped += 1;
    },
  );
  if (failed.length > 0) {
    throw new Error(
      `Leave accrual: ${failed.length} of ${slots.length} credits failed (${count} credited, ${skipped} already done). First error: ${errorText(failed[0]!.error)} ${failedEmployees(failed.map((f) => f.item.employeeId))}`,
    );
  }

  return { processed: count, skipped };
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

  // Same code and allowance selection as accrueMonthlyLeaveBalances.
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

  // Replace, never add to: drop the previous stint's rows for this year.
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

/** Add whole days to an ISO calendar date (YYYY-MM-DD). */
function addDaysToIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Raises a comp-off credit for an employee who worked on a scheduled
 * week-off or a mandatory company holiday. The credit is created as
 * `pending` and adds nothing to the balance until HR approves it
 * (`approveCompOffCredit`).
 *
 * WP 4.7 rules:
 * - Needs approval: the balance moves only on approval.
 * - Minimum hours: the employee needs at least COMP_OFF_MIN_MINUTES worked
 *   on that date, from `work_sessions`. Below that, nothing is raised.
 * - Expiry: the credit lapses COMP_OFF_EXPIRY_DAYS after the worked day.
 *   Approval is refused after that date.
 *
 * F29:
 * - Eligibility is derived from the marked code's configured Payroll
 *   Treatment ("paid_working"), not a hard-coded `["P", "WFH", "OD"]`
 *   list — a custom paid-working code HR adds later is picked up
 *   automatically, exactly like payroll's own treatment-driven logic (F1).
 * - Double-crediting is prevented by UNIQUE(employee_id, date) on
 *   `comp_off_credits` (migration 0040), inserted before anything else is
 *   written: two concurrent calls race the same INSERT and the loser gets
 *   23505 back.
 * - The destination code is the one HR has explicitly flagged
 *   `is_comp_off_credit_target` (migration 0040 backfills CCL).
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

  // Determine attribution date based on majority hours rule (Ticket 06 / ADR 0031)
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
    .select("id, check_in_at, check_out_at, worked_minutes")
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

  // 1. Check if evaluationDate is a mandatory company holiday
  // WP 6.8: the employee's own calendar (all-location rows plus their location).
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

  // 2. If not a holiday, check if it is a week-off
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

  // The single HR-configured comp-off credit destination code.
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

  // 3. Minimum worked hours on that date.
  let workedMinutes = 0;
  if (params.checkInAt && params.checkOutAt) {
    const maj = getMajorityDateForSession(
      params.checkInAt,
      params.checkOutAt,
      params.date,
    );
    workedMinutes = maj.startMinutes + maj.endMinutes;
  }
  if (workedMinutes === 0 && sessionList.length > 0) {
    workedMinutes = sessionList.reduce(
      (sum, s) => sum + Number(s.worked_minutes ?? 0),
      0,
    );
  } else if (workedMinutes === 0) {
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
  if (workedMinutes < COMP_OFF_MIN_MINUTES) {
    return { credited: false, reason: "below_min_hours" };
  }

  // 4. Raise the pending credit. A unique-constraint violation here means a
  // concurrent call already raised this day.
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

  // The balance row must exist before the SQL function credits it.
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
  /** Required: every manual adjustment says why. Kept in the audit row. */
  reason: string;
  /** Leave a value out to keep what the row holds now. */
  accruedDays?: number;
  carriedForwardDays?: number;
  usedDays?: number;
  /** Extra audit metadata, for example the import batch id. */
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

  const { data: locked, error: lockError } = await (
    db as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{
        data: {
          id: string;
          carried_forward_days: number | string;
          accrued_days: number | string;
          used_days: number | string;
        } | null;
        error: { message: string } | null;
      }>;
    }
  ).rpc("lock_leave_balance", {
    _employee_id: params.employeeId,
    _code_id: params.codeId,
    _year: params.year,
  });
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

  return { balanceId: locked.id, created: !existing, before, after };
}

/**
 * Nightly scheduled sweep for rolling comp-off token validity (Ticket 09 / ADR-0031):
 * Inspects comp_off_credits and expires unavailed tokens older than 90 days.
 *
 * Rules:
 * - Credits maintain an individual 90-day validity window (expires_on).
 * - FIFO: The oldest approved credits are deemed availed first up to `used_days` on the balance.
 * - Remaining unavailed approved credits that have passed their expiry date (expires_on < today)
 *   are marked status = 'expired' and deducted from leave_balances.accrued_days.
 * - Pending credits that have passed their expiry date are marked status = 'expired'.
 */
export async function expireStaleCompOffCredits(
  db: Db,
  asOfDate?: string,
): Promise<{ expiredCount: number; decrementedDays: number }> {
  const today = asOfDate ?? getTodayInIst();

  // One transaction (migration 0152). Until it is applied, the per-credit path below runs.
  const { data: swept, error: rpcError } = await (
    db as unknown as UntypedRpc
  ).rpc("expire_stale_comp_off_credits", { p_today: today });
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

  // 1. Fetch all pending credits that expired without ever being approved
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

  // 2. Fetch all approved credits to evaluate unavailed tokens
  // Paged, and ordered by id for stable pages; each group is sorted by date below.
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

  // Group approved credits by (employee_id, code_id, year)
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

    // Get current balance
    const { data: balance, error: balErr } = await db
      .from("leave_balances")
      .select("id, accrued_days, used_days, carried_forward_days")
      .eq("employee_id", employeeId)
      .eq("code_id", codeId)
      .eq("year", year)
      .maybeSingle();

    if (balErr) throw dbError(balErr, "Could not load leave balances.");

    // Sort credits chronologically (FIFO)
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
        // Fully used: already consumed, does not expire unavailed
        continue;
      }
      const credit = credits[i];
      if (!credit) continue;
      const exp =
        credit.expires_on ??
        addDaysToIsoDate(credit.date, COMP_OFF_EXPIRY_DAYS);
      if (exp < today) {
        // Token expired unavailed!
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
