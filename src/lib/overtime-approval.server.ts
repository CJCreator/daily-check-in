/**
 * Overtime Allowance approval (CONTEXT.md): hours over the daily or weekly threshold become
 * pending overtime; a manager approves or rejects them from the approvals inbox; payroll pays
 * approved hours only. Sessions that were checked out automatically never produce overtime.
 *
 * Migration 0124 adds `overtime_requests`. Before it runs the table is missing, and every reader
 * here treats that as "nothing approved", so payroll pays NO overtime until the migration is
 * applied and managers approve. That is the deliberate, safe-for-money choice.
 *
 * Pending rows are created and refreshed by `syncOvertimeRequests`, which runs when a manager
 * opens the approvals inbox and when HR calculates a payroll run. A decided row is never changed
 * by the sync.
 */

import { hasPermission, type UserClient } from "@/lib/authz.server";
import {
  overtimeByDay,
  weekStartOf,
  type DailyOvertime,
  type WorkSession,
} from "@/lib/worktime";
import type { RuleParams } from "@/lib/payroll";

export type OvertimeStatus = "pending" | "approved" | "rejected";

export type OvertimeRow = {
  id: string;
  employee_id: string;
  work_date: string;
  hours: number;
  worked_minutes: number;
  status: OvertimeStatus;
  approved_hours: number | null;
};

/** Before migration 0124 the table does not exist. Only that error means "no overtime yet". */
export function isOvertimeTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = String(e.message ?? "");
  return (
    /overtime_requests/i.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ pure rules */

export type OvertimeSyncPlan = {
  inserts: {
    employee_id: string;
    work_date: string;
    hours: number;
    worked_minutes: number;
  }[];
  updates: { id: string; hours: number; worked_minutes: number }[];
  deletes: string[];
};

/**
 * What to write so the pending rows match the sessions, for the given employees and dates
 * [from, to]. Pending rows follow the sessions (new, changed or gone). Approved and rejected rows
 * are never touched: a decision stays as the manager made it.
 */
export function planOvertimeSync(params: {
  existing: OvertimeRow[];
  computed: Map<string, DailyOvertime[]>;
  employeeIds: string[];
  from: string;
  to: string;
}): OvertimeSyncPlan {
  const { existing, computed, from, to } = params;
  const inScope = new Set(params.employeeIds);
  const plan: OvertimeSyncPlan = { inserts: [], updates: [], deletes: [] };

  const existingByKey = new Map<string, OvertimeRow>();
  for (const row of existing) {
    if (!inScope.has(row.employee_id)) continue;
    if (row.work_date < from || row.work_date > to) continue;
    existingByKey.set(`${row.employee_id}|${row.work_date}`, row);
  }

  const seen = new Set<string>();
  for (const employeeId of params.employeeIds) {
    for (const day of computed.get(employeeId) ?? []) {
      if (day.date < from || day.date > to) continue;
      const key = `${employeeId}|${day.date}`;
      seen.add(key);
      const row = existingByKey.get(key);
      if (!row) {
        plan.inserts.push({
          employee_id: employeeId,
          work_date: day.date,
          hours: r2(day.hours),
          worked_minutes: Math.max(0, Math.round(day.workedMinutes)),
        });
      } else if (
        row.status === "pending" &&
        (r2(Number(row.hours)) !== r2(day.hours) ||
          Number(row.worked_minutes) !== Math.round(day.workedMinutes))
      ) {
        plan.updates.push({
          id: row.id,
          hours: r2(day.hours),
          worked_minutes: Math.max(0, Math.round(day.workedMinutes)),
        });
      }
    }
  }
  for (const [key, row] of existingByKey) {
    if (!seen.has(key) && row.status === "pending") plan.deletes.push(row.id);
  }
  return plan;
}

/**
 * Hours payroll pays for one employee: the sum over approved days of the approved hours, never
 * more than the sessions show for that day now (a session corrected down after approval pays
 * the lower figure). Pending and rejected hours are never paid.
 */
export function payableOvertimeHours(
  rows: OvertimeRow[],
  currentByDate: Map<string, number>,
): number {
  let total = 0;
  for (const row of rows) {
    if (row.status !== "approved") continue;
    const approved = Number(row.approved_hours ?? 0);
    const now = currentByDate.get(row.work_date) ?? 0;
    total += Math.max(0, Math.min(approved, now));
  }
  return r2(total);
}

/** Pending hours, for the "waiting for approval" note on a run. */
export function pendingOvertimeHours(rows: OvertimeRow[]): number {
  return r2(
    rows
      .filter((r) => r.status === "pending")
      .reduce((s, r) => s + Number(r.hours ?? 0), 0),
  );
}

/** Stable text of the approved overtime, so an approval after calculation marks the run stale. */
export function overtimeFingerprint(rows: OvertimeRow[]): string {
  return rows
    .filter((r) => r.status === "approved")
    .map(
      (r) =>
        `${r.employee_id}|${r.work_date}|${r2(Number(r.approved_hours ?? 0))}`,
    )
    .sort()
    .join(";");
}

/**
 * Appends the overtime part to the run fingerprint, always (even when nothing is approved). A
 * draft calculated before this change paid overtime straight from the sessions; its stored hash
 * no longer matches, so it must be recalculated before it can be finalized.
 */
export function withOvertimeFingerprint(
  base: string,
  overtime: string,
): string {
  return `${base}\u0000overtime\u0000${overtime}`;
}

/** Checks a decision before it is written. Returns the problem in plain English, or null. */
export function overtimeDecisionError(params: {
  row: Pick<OvertimeRow, "employee_id" | "status" | "hours"> | null;
  callerEmployeeId: string | null;
  mayApprove: boolean;
  action: "approve" | "reject";
  comment: string | null;
  expectedHours: number | null;
}): string | null {
  const { row } = params;
  if (!row) return "This overtime was not found. Reload and try again.";
  if (row.status !== "pending")
    return "This overtime has already been decided.";
  if (params.callerEmployeeId && params.callerEmployeeId === row.employee_id)
    return "You can't approve or reject your own overtime.";
  if (!params.mayApprove)
    return "You can't approve or reject overtime for this employee.";
  if (params.action === "reject" && !params.comment?.trim())
    return "A reason is required to reject overtime.";
  if (
    params.expectedHours !== null &&
    r2(params.expectedHours) !== r2(Number(row.hours))
  )
    return "The overtime hours changed since you opened this. Reload and check again.";
  return null;
}

/* ------------------------------------------------------------------ database */

/**
 * The part of the service-role client these reads use. The generated database types do not know
 * the 0124 table yet, so each query is typed here by hand (see `table`).
 */
interface Db {
  from(table: string): unknown;
}

/** A PostgREST error as the client returns it. */
interface DbError {
  code?: string;
  message: string;
}

/** The query builder calls used here, resolving to rows of type T. */
interface DbQuery<T = unknown> extends PromiseLike<{
  data: T[] | null;
  error: DbError | null;
}> {
  select(columns: string): DbQuery<T>;
  upsert(
    values: unknown,
    options: { onConflict: string; ignoreDuplicates: boolean },
  ): DbQuery<T>;
  update(values: Record<string, unknown>): DbQuery<T>;
  delete(): DbQuery<T>;
  eq(column: string, value: unknown): DbQuery<T>;
  in(column: string, values: unknown[]): DbQuery<T>;
  gte(column: string, value: string): DbQuery<T>;
  lte(column: string, value: string): DbQuery<T>;
  order(column: string, options?: { ascending: boolean }): DbQuery<T>;
  range(from: number, to: number): DbQuery<T>;
  limit(count: number): DbQuery<T>;
  maybeSingle(): PromiseLike<{ data: T | null; error: DbError | null }>;
}

/** Starts a query on a table the generated types may not know, typed as rows of T. */
function table<T = unknown>(db: Db, name: string): DbQuery<T> {
  return db.from(name) as DbQuery<T>;
}

/** An overtime_requests row as selected by ROW_COLUMNS. */
interface OvertimeDbRow {
  id: string;
  employee_id: string;
  work_date: string;
  hours: number | string | null;
  worked_minutes: number | string | null;
  status: string;
  approved_hours: number | string | null;
}

/** An employees row as selected by the approvals inbox. */
interface EmployeeNameRow {
  id: string;
  name: string | null;
  team_id: string | null;
  exit_date: string | null;
}

const ROW_COLUMNS =
  "id, employee_id, work_date, hours, worked_minutes, status, approved_hours";

function mapRows(data: OvertimeDbRow[] | null): OvertimeRow[] {
  return (data ?? []).map((r) => ({
    id: String(r.id),
    employee_id: String(r.employee_id),
    work_date: String(r.work_date),
    hours: Number(r.hours ?? 0),
    worked_minutes: Number(r.worked_minutes ?? 0),
    status: r.status as OvertimeStatus,
    approved_hours:
      r.approved_hours === null || r.approved_hours === undefined
        ? null
        : Number(r.approved_hours),
  }));
}

/** Carries the raw database error out of fetchAll, so "table missing" can still be told apart. */
class OvertimeReadError extends Error {
  override cause: unknown;
  constructor(cause: unknown) {
    super("overtime read failed");
    this.cause = cause;
  }
}

async function readRows(
  db: Db,
  employeeIds: string[],
  from: string,
  to: string,
): Promise<{ available: boolean; rows: OvertimeRow[] }> {
  if (employeeIds.length === 0) return { available: true, rows: [] };
  const { fetchAll } = await import("@/lib/fetch-all.server");
  const rows: OvertimeRow[] = [];
  const chunk = 200;
  for (let i = 0; i < employeeIds.length; i += chunk) {
    const ids = employeeIds.slice(i, i + chunk);
    try {
      // Paged and ordered, so a large period never stops silently at the 1,000-row cap.
      const data = await fetchAll<OvertimeDbRow>(async (rangeFrom, rangeTo) => {
        const result = await table<OvertimeDbRow>(db, "overtime_requests")
          .select(ROW_COLUMNS)
          .in("employee_id", ids)
          .gte("work_date", from)
          .lte("work_date", to)
          .order("id")
          .range(rangeFrom, rangeTo);
        if (result.error) throw new OvertimeReadError(result.error);
        return result;
      });
      rows.push(...mapRows(data));
    } catch (e) {
      const cause = e instanceof OvertimeReadError ? e.cause : e;
      if (isOvertimeTableMissing(cause)) return { available: false, rows: [] };
      throw new Error(
        `Could not load overtime: ${(cause as { message?: string } | null)?.message ?? String(cause)}`,
      );
    }
  }
  return { available: true, rows };
}

async function loadSessions(
  db: Db,
  employeeIds: string[],
  from: string,
  to: string,
): Promise<Map<string, WorkSession[]>> {
  const out = new Map<string, WorkSession[]>();
  if (employeeIds.length === 0) return out;
  const { fetchAll } = await import("@/lib/fetch-all.server");
  // From the Monday of the first week (weekly totals), one day either side for night shifts.
  const fetchFrom = addDays(weekStartOf(from), -1);
  const fetchTo = addDays(to, 1);
  const chunk = 200;
  for (let i = 0; i < employeeIds.length; i += chunk) {
    const ids = employeeIds.slice(i, i + chunk);
    const rows = await fetchAll<WorkSession>((rangeFrom, rangeTo) =>
      table<WorkSession>(db, "work_sessions")
        .select(
          "id, employee_id, date, check_in_at, check_out_at, auto_checked_out, worked_minutes, break_minutes, note",
        )
        .in("employee_id", ids)
        .gte("date", fetchFrom)
        .lte("date", fetchTo)
        .order("id")
        .range(rangeFrom, rangeTo),
    );
    for (const s of rows) {
      const list = out.get(s.employee_id);
      if (list) list.push(s);
      else out.set(s.employee_id, [s]);
    }
  }
  return out;
}

/**
 * Brings the pending overtime rows for these employees and dates in line with their sessions and
 * returns what the sessions show now, per employee and day. `available` is false before 0124.
 */
export async function syncOvertimeRequests(
  db: Db,
  params: {
    employees: { id: string; team_id: string | null }[];
    from: string;
    to: string;
    ruleFor: (teamId: string | null) => Partial<RuleParams>;
  },
): Promise<{
  available: boolean;
  rows: OvertimeRow[];
  computed: Map<string, DailyOvertime[]>;
}> {
  const { employees, from, to } = params;
  const employeeIds = employees.map((e) => e.id);
  const existing = await readRows(db, employeeIds, from, to);
  // Before 0124 nothing is paid anyway, so skip reading the sessions.
  if (!existing.available)
    return { available: false, rows: [], computed: new Map() };

  const sessions = await loadSessions(db, employeeIds, from, to);
  const computed = new Map<string, DailyOvertime[]>();
  for (const employee of employees) {
    const days = overtimeByDay(
      sessions.get(employee.id) ?? [],
      params.ruleFor(employee.team_id),
    ).filter((d) => d.date >= from && d.date <= to);
    if (days.length > 0) computed.set(employee.id, days);
  }

  const plan = planOvertimeSync({
    existing: existing.rows,
    computed,
    employeeIds,
    from,
    to,
  });
  if (plan.inserts.length > 0) {
    // ignoreDuplicates: a sync running at the same moment may have inserted the same day.
    const { error } = await table(db, "overtime_requests").upsert(
      plan.inserts,
      {
        onConflict: "employee_id,work_date",
        ignoreDuplicates: true,
      },
    );
    if (error) throw new Error(`Could not save overtime: ${error.message}`);
  }
  for (const u of plan.updates) {
    // Only while still pending: a decision made in between is left alone.
    const { error } = await table(db, "overtime_requests")
      .update({ hours: u.hours, worked_minutes: u.worked_minutes })
      .eq("id", u.id)
      .eq("status", "pending");
    if (error) throw new Error(`Could not update overtime: ${error.message}`);
  }
  if (plan.deletes.length > 0) {
    const { error } = await table(db, "overtime_requests")
      .delete()
      .in("id", plan.deletes)
      .eq("status", "pending");
    if (error) throw new Error(`Could not update overtime: ${error.message}`);
  }

  const fresh = await readRows(db, employeeIds, from, to);
  return { available: fresh.available, rows: fresh.rows, computed };
}

export type RunOvertime = {
  available: boolean;
  /** Approved, payable hours per employee (0 when nothing is approved). */
  approvedHoursByEmployee: Map<string, number>;
  pendingHoursByEmployee: Map<string, number>;
  fingerprint: string;
};

function summariseRunOvertime(
  available: boolean,
  rows: OvertimeRow[],
  computed: Map<string, DailyOvertime[]>,
): RunOvertime {
  const rowsByEmployee = new Map<string, OvertimeRow[]>();
  for (const row of rows) {
    const list = rowsByEmployee.get(row.employee_id);
    if (list) list.push(row);
    else rowsByEmployee.set(row.employee_id, [row]);
  }
  const approvedHoursByEmployee = new Map<string, number>();
  const pendingHoursByEmployee = new Map<string, number>();
  for (const [employeeId, list] of rowsByEmployee) {
    const now = new Map(
      (computed.get(employeeId) ?? []).map((d) => [d.date, d.hours]),
    );
    const paid = payableOvertimeHours(list, now);
    if (paid > 0) approvedHoursByEmployee.set(employeeId, paid);
    const pending = pendingOvertimeHours(list);
    if (pending > 0) pendingHoursByEmployee.set(employeeId, pending);
  }
  return {
    available,
    approvedHoursByEmployee,
    pendingHoursByEmployee,
    fingerprint: overtimeFingerprint(rows),
  };
}

/** Payroll calculation: refresh pending rows for the period, then read what may be paid. */
export async function prepareRunOvertime(
  db: Db,
  params: {
    employees: { id: string; team_id: string | null }[];
    periodStart: string;
    periodEnd: string;
    ruleFor: (teamId: string | null) => Partial<RuleParams>;
  },
): Promise<RunOvertime> {
  const synced = await syncOvertimeRequests(db, {
    employees: params.employees,
    from: params.periodStart,
    to: params.periodEnd,
    ruleFor: params.ruleFor,
  });
  return summariseRunOvertime(synced.available, synced.rows, synced.computed);
}

/**
 * Finalize: read only. The staleness fingerprint, and how many days in the period still wait for
 * a manager. Overtime approved after a run is finalized would never be paid (each run reads only
 * its own period), so finalize refuses while any day is pending.
 */
export async function runOvertimeAtFinalize(
  db: Db,
  employeeIds: string[],
  periodStart: string,
  periodEnd: string,
): Promise<{ fingerprint: string; pendingDays: number }> {
  const { rows } = await readRows(db, employeeIds, periodStart, periodEnd);
  return {
    fingerprint: overtimeFingerprint(rows),
    pendingDays: rows.filter((r) => r.status === "pending").length,
  };
}

/** The finalize refusal while overtime is still waiting for a decision. */
export function pendingOvertimeFinalizeError(
  pendingDays: number,
): string | null {
  if (pendingDays <= 0) return null;
  return `${pendingDays} day(s) of overtime in this period are waiting for a manager's decision. Ask the manager to approve or reject them in Approvals, recalculate the run, then finalize.`;
}

/* ------------------------------------------------------------------ approvals inbox */

export type OvertimeContext = { supabase: UserClient; userId: string };

export type OvertimeToApprove = {
  id: string;
  employee_id: string;
  employee_name: string;
  work_date: string;
  hours: number;
  worked_minutes: number;
};

/** How far back the inbox looks for overtime that has not been decided yet. */
export const OVERTIME_LOOKBACK_DAYS = 45;

async function admin(): Promise<Db> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function liveRuleLookup(
  db: Db,
): Promise<(teamId: string | null) => Partial<RuleParams>> {
  const { buildSnapshot, ruleFor, salaryRuleFromRow } =
    await import("@/lib/payroll");
  const { data: rules } = await table<Record<string, unknown>>(
    db,
    "salary_rules",
  ).select("*");
  const snapshot = buildSnapshot(
    (rules ?? []).map((r) => salaryRuleFromRow(r)),
  );
  return (teamId) => ruleFor(snapshot, teamId);
}

/** The employees, out of `ids`, the signed-in user may approve requests for. */
async function authorizedEmployeeIds(
  supabase: UserClient,
  ids: string[],
): Promise<Set<string>> {
  const allowed = new Set<string>();
  await Promise.all(
    ids.map(async (id) => {
      if (await hasPermission(supabase, "request.approve", id)) allowed.add(id);
    }),
  );
  return allowed;
}

async function callerEmployeeId(
  supabase: UserClient,
  userId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("employees")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/**
 * Pending overtime the signed-in user may decide (request.approve over the employee), never their
 * own. Refreshes the pending rows for the last OVERTIME_LOOKBACK_DAYS days up to yesterday (IST)
 * first. Before 0124: `available` is false and the list is empty.
 */
export async function listOvertimeToApproveCore(
  context: OvertimeContext,
): Promise<{ available: boolean; items: OvertimeToApprove[] }> {
  const db = await admin();
  const { getTodayInIst, addDaysIso } = await import("@/lib/timezone");
  const today = getTodayInIst();
  const to = addDaysIso(today, -1);
  const from = addDaysIso(today, -OVERTIME_LOOKBACK_DAYS);

  const { data: employeeRows, error: employeeError } =
    await table<EmployeeNameRow>(db, "employees").select(
      "id, name, team_id, exit_date",
    );
  if (employeeError)
    throw new Error(`Could not load employees: ${employeeError.message}`);
  const employees = (employeeRows ?? []).filter(
    (e) => !e.exit_date || e.exit_date >= from,
  );
  const names = new Map<string, string>(
    employees.map((e) => [e.id, e.name ?? "Employee"]),
  );

  const synced = await syncOvertimeRequests(db, {
    employees: employees.map((e) => ({
      id: e.id as string,
      team_id: (e.team_id ?? null) as string | null,
    })),
    from,
    to,
    ruleFor: await liveRuleLookup(db),
  });
  if (!synced.available) return { available: false, items: [] };

  // Also show older pending rows (raised by a payroll calculation for an earlier period).
  const { data: pendingData, error: pendingError } = await table<OvertimeDbRow>(
    db,
    "overtime_requests",
  )
    .select(ROW_COLUMNS)
    .eq("status", "pending")
    .order("work_date", { ascending: true })
    .limit(1000);
  if (pendingError) {
    if (isOvertimeTableMissing(pendingError))
      return { available: false, items: [] };
    throw new Error(`Could not load overtime: ${pendingError.message}`);
  }
  const me = await callerEmployeeId(context.supabase, context.userId);
  const pending = mapRows(pendingData).filter((r) => r.employee_id !== me);
  const allowed = await authorizedEmployeeIds(context.supabase, [
    ...new Set(pending.map((r) => r.employee_id)),
  ]);
  return {
    available: true,
    items: pending
      .filter((r) => allowed.has(r.employee_id))
      .map((r) => ({
        id: r.id,
        employee_id: r.employee_id,
        employee_name: names.get(r.employee_id) ?? "Employee",
        work_date: r.work_date,
        hours: r.hours,
        worked_minutes: r.worked_minutes,
      })),
  };
}

/**
 * Approve or reject one day's pending overtime. The server checks request.approve over the
 * employee, refuses the caller's own overtime, takes the actor from the session, writes only while
 * the row is still pending with the hours the approver saw, and records a critical audit row.
 */
export async function decideOvertimeCore(
  data: {
    id: string;
    action: "approve" | "reject";
    comment: string | null;
    expectedHours: number | null;
  },
  context: OvertimeContext,
): Promise<{ ok: true; status: "approved" | "rejected" }> {
  const db = await admin();
  const { data: rowData, error: rowError } = await table<OvertimeDbRow>(
    db,
    "overtime_requests",
  )
    .select(ROW_COLUMNS)
    .eq("id", data.id)
    .maybeSingle();
  if (rowError) {
    if (isOvertimeTableMissing(rowError))
      throw new Error("Overtime approval is not switched on yet.");
    throw new Error(`Could not load overtime: ${rowError.message}`);
  }
  const row = rowData ? (mapRows([rowData])[0] ?? null) : null;
  const me = await callerEmployeeId(context.supabase, context.userId);
  const mayApprove = row
    ? await hasPermission(context.supabase, "request.approve", row.employee_id)
    : false;
  const problem = overtimeDecisionError({
    row,
    callerEmployeeId: me,
    mayApprove,
    action: data.action,
    comment: data.comment,
    expectedHours: data.expectedHours,
  });
  if (problem || !row) throw new Error(problem ?? "Overtime not found.");

  const status = data.action === "approve" ? "approved" : "rejected";
  const { data: updated, error: updateError } = await table(
    db,
    "overtime_requests",
  )
    .update({
      status,
      approved_hours: status === "approved" ? row.hours : null,
      decided_by_user_id: context.userId,
      decided_at: new Date().toISOString(),
      decision_comment: data.comment,
    })
    .eq("id", row.id)
    .eq("status", "pending")
    .eq("hours", row.hours)
    .select("id");
  if (updateError)
    throw new Error(`Could not save the decision: ${updateError.message}`);
  if (!updated || updated.length === 0)
    throw new Error(
      "This overtime changed or was decided by someone else. Reload and check again.",
    );

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: context.userId,
      action: status === "approved" ? "overtime_approved" : "overtime_rejected",
      entityType: "overtime_requests",
      entityId: row.id,
      metadata: {
        employeeId: row.employee_id,
        workDate: row.work_date,
        hours: row.hours,
        comment: data.comment,
      },
    },
    { critical: true },
  );
  return { ok: true, status };
}
