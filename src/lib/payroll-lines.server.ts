/**
 * One-Time Earnings and Payroll Adjustments (CONTEXT.md), stored in payroll_one_time_lines
 * (migration 0122). Service-role client only.
 *
 * A line is a bonus, arrears, incentive or adjustment. It is a credit (paid on top of gross,
 * taxable) or a deduction (recovered from net pay), with an INR amount and a required reason.
 *
 *  - On a DRAFT run HR adds lines directly; they can be removed while the run is a draft.
 *  - On a PUBLISHED run HR raises a Payroll Adjustment. It is stored pending against the
 *    employee (payroll_run_id NULL) and claimed by the next draft run calculated for that
 *    employee: the claim sets payroll_run_id to that run, only where it is still NULL, so one
 *    adjustment is applied in exactly one run. Recalculating the same run finds it already
 *    claimed and applies it once. Deleting the draft run releases it back to pending.
 *
 * Before migration 0122 the table is missing: every reader treats that as "no lines", so runs
 * calculate exactly as before, and adding a line is refused with ONE_TIME_LINES_UNAVAILABLE.
 * Any other database error is thrown, so a blip never silently pays a run without its lines.
 *
 * `db` is typed loosely because the new table isn't in the generated Supabase types yet.
 */
import { round2 } from "@/lib/fnf";
import {
  ONE_TIME_KIND_LABELS,
  sumOneTimeLines,
  validateOneTimeLineInput,
  type OneTimeLine,
  type OneTimeLineDirection,
  type OneTimeLineKind,
} from "@/lib/payroll";

/** The error fields the mappers read from a PostgREST result. */
type DbError = { code?: string | null; message?: string | null } | null;

/** One row of payroll_one_time_lines as PostgREST returns it (the table is not in the generated types). */
type LineRow = {
  id?: unknown;
  employee_id?: unknown;
  kind?: unknown;
  direction?: unknown;
  amount?: unknown;
  reason?: unknown;
  payroll_run_id?: string | null;
  source_run_id?: string | null;
  claimed_at?: string | null;
  created_by?: unknown;
  created_at?: unknown;
};

/** The chainable query builder for the calls this file makes. */
interface OneTimeQuery extends PromiseLike<{
  data: LineRow[] | null;
  error: DbError;
}> {
  select(columns: string): OneTimeQuery;
  eq(column: string, value: unknown): OneTimeQuery;
  in(column: string, values: readonly unknown[]): OneTimeQuery;
  is(column: string, value: null): OneTimeQuery;
  not(column: string, operator: string, value: unknown): OneTimeQuery;
  order(column: string, options?: { ascending?: boolean }): OneTimeQuery;
  range(from: number, to: number): OneTimeQuery;
  insert(values: Record<string, unknown>): OneTimeQuery;
  update(values: Record<string, unknown>): OneTimeQuery;
  delete(): OneTimeQuery;
  maybeSingle(): PromiseLike<{ data: LineRow | null; error: DbError }>;
  single(): PromiseLike<{ data: LineRow; error: DbError }>;
}

/** The service-role client (or a test double) the store reads and writes through. */
type Db = { from(table: string): unknown };

/** The same client, with the query builder typed for the calls this file makes. */
type LooseDb = { from(table: string): OneTimeQuery };

const ONE_TIME_LINES_TABLE = "payroll_one_time_lines";

export const ONE_TIME_LINES_UNAVAILABLE =
  "One-time earnings are switched off until the database update for them (migration 0122) is applied. Ask your administrator to apply it.";
export const ONE_TIME_RUN_LOCKED =
  "This run is finalized. Lines can only be added to a draft run. Once it is published you can raise a Payroll Adjustment for the next run.";
export const ONE_TIME_LINE_LOCKED =
  "This line belongs to a finalized or published run and cannot be removed.";
export const ONE_TIME_NOT_IN_RUN =
  "This employee has no payslip in this run. Calculate the run first, then add the line.";
const ONE_TIME_LINE_NOT_FOUND = "This line no longer exists.";
const ONE_TIME_DENIED = "Only HR / Admin can do this.";

const COLUMNS =
  "id, employee_id, kind, direction, amount, reason, payroll_run_id, source_run_id, claimed_at, created_by, created_at";

/** True when an error says payroll_one_time_lines doesn't exist (migration 0122 not applied). */
export function isOneTimeLinesTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes(ONE_TIME_LINES_TABLE) &&
    /does not exist|could not find/i.test(message)
  );
}

function toLine(row: LineRow): OneTimeLine {
  return {
    id: String(row.id),
    employee_id: String(row.employee_id),
    kind: row.kind as OneTimeLineKind,
    direction: row.direction === "deduction" ? "deduction" : "credit",
    amount: round2(Number(row.amount ?? 0)),
    reason: String(row.reason ?? ""),
    payroll_run_id: row.payroll_run_id ?? null,
    source_run_id: row.source_run_id ?? null,
    claimed_at: row.claimed_at ?? null,
    created_by: String(row.created_by ?? ""),
    created_at: String(row.created_at ?? ""),
  };
}

function failed(what: string, error: DbError): never {
  console.error(
    `[one-time-lines] ${what} failed code=${error?.code ?? "none"}`,
  );
  throw new Error(`Could not ${what}. Try again.`);
}

/** Where one-time lines are kept. The service-role implementation is below; tests use a double. */
export interface OneTimeLineStore {
  /** Lines paid or recovered in a run. `available: false` before migration 0122. */
  listForRun(
    runId: string,
  ): Promise<{ available: boolean; lines: OneTimeLine[] }>;
  /** Lines of several runs (for year-to-date tax). Empty before migration 0122. */
  listForRuns(runIds: string[]): Promise<OneTimeLine[]>;
  /** Pending Payroll Adjustments, optionally only for some employees. */
  listPending(
    employeeIds?: string[],
  ): Promise<{ available: boolean; lines: OneTimeLine[] }>;
  get(id: string): Promise<OneTimeLine | null>;
  insert(input: {
    employeeId: string;
    kind: OneTimeLineKind;
    direction: OneTimeLineDirection;
    amount: number;
    reason: string;
    payrollRunId: string | null;
    sourceRunId: string | null;
    createdBy: string;
  }): Promise<OneTimeLine>;
  /** Deletes a line. Returns false when it was already gone. */
  remove(id: string): Promise<boolean>;
  /** Claims pending adjustments (still unclaimed) into a run. Returns how many were claimed. */
  claim(ids: string[], runId: string): Promise<number>;
  /** Puts adjustments claimed by a run back to pending. */
  release(ids: string[], runId: string): Promise<void>;
  /** Period end of runs, to pick only adjustments raised against earlier runs. */
  runPeriodEnds(runIds: string[]): Promise<Map<string, string>>;
}

/** The service-role implementation of OneTimeLineStore. */
export function supabaseOneTimeLineStore(client: Db): OneTimeLineStore {
  const db: LooseDb = {
    from: (table) => client.from(table) as OneTimeQuery,
  };
  return {
    async listForRun(runId) {
      const { data, error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .select(COLUMNS)
        .eq("payroll_run_id", runId)
        .order("created_at", { ascending: true });
      if (error) {
        if (isOneTimeLinesTableMissing(error))
          return { available: false, lines: [] };
        failed("read the one-time lines", error);
      }
      return { available: true, lines: (data ?? []).map(toLine) };
    },

    async listForRuns(runIds) {
      if (runIds.length === 0) return [];
      // Paged: Supabase returns at most 1,000 rows per request, and a year of runs (Form 16, 24Q)
      // can hold more one-time lines than that. Ordered by id so pages never overlap or skip.
      const PAGE = 1000;
      const out: OneTimeLine[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from(ONE_TIME_LINES_TABLE)
          .select(COLUMNS)
          .in("payroll_run_id", runIds)
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          if (isOneTimeLinesTableMissing(error)) return [];
          failed("read the one-time lines", error);
        }
        const rows = data ?? [];
        out.push(...rows.map(toLine));
        if (rows.length < PAGE) break;
      }
      return out;
    },

    async listPending(employeeIds) {
      if (employeeIds && employeeIds.length === 0)
        return { available: true, lines: [] };
      let query = db
        .from(ONE_TIME_LINES_TABLE)
        .select(COLUMNS)
        .is("payroll_run_id", null);
      if (employeeIds) query = query.in("employee_id", employeeIds);
      const { data, error } = await query.order("created_at", {
        ascending: true,
      });
      if (error) {
        if (isOneTimeLinesTableMissing(error))
          return { available: false, lines: [] };
        failed("read the pending payroll adjustments", error);
      }
      return { available: true, lines: (data ?? []).map(toLine) };
    },

    async get(id) {
      const { data, error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .select(COLUMNS)
        .eq("id", id)
        .maybeSingle();
      if (error) {
        if (isOneTimeLinesTableMissing(error))
          throw new Error(ONE_TIME_LINES_UNAVAILABLE);
        failed("read the one-time line", error);
      }
      return data ? toLine(data) : null;
    },

    async insert(input) {
      const { data, error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .insert({
          employee_id: input.employeeId,
          kind: input.kind,
          direction: input.direction,
          amount: input.amount,
          reason: input.reason,
          payroll_run_id: input.payrollRunId,
          source_run_id: input.sourceRunId,
          created_by: input.createdBy,
        })
        .select(COLUMNS)
        .single();
      if (error) {
        if (isOneTimeLinesTableMissing(error))
          throw new Error(ONE_TIME_LINES_UNAVAILABLE);
        // The guard trigger refuses a line on a run that is no longer a draft.
        if (
          /draft payroll run|published payroll run/i.test(error.message ?? "")
        )
          throw new Error(ONE_TIME_RUN_LOCKED);
        failed("save the one-time line", error);
      }
      return toLine(data);
    },

    async remove(id) {
      const { data, error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .delete()
        .eq("id", id)
        .select("id");
      if (error) {
        if (isOneTimeLinesTableMissing(error))
          throw new Error(ONE_TIME_LINES_UNAVAILABLE);
        if (/locked payroll run/i.test(error.message ?? ""))
          throw new Error(ONE_TIME_LINE_LOCKED);
        failed("remove the one-time line", error);
      }
      return Array.isArray(data) && data.length > 0;
    },

    async claim(ids, runId) {
      if (ids.length === 0) return 0;
      const { data, error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .update({
          payroll_run_id: runId,
          claimed_at: new Date().toISOString(),
        })
        .in("id", ids)
        .is("payroll_run_id", null)
        .select("id");
      if (error) {
        if (isOneTimeLinesTableMissing(error)) return 0;
        failed("pick up the pending payroll adjustments", error);
      }
      return Array.isArray(data) ? data.length : 0;
    },

    async release(ids, runId) {
      if (ids.length === 0) return;
      const { error } = await db
        .from(ONE_TIME_LINES_TABLE)
        .update({ payroll_run_id: null, claimed_at: null })
        .in("id", ids)
        .eq("payroll_run_id", runId)
        .not("source_run_id", "is", null);
      if (error) {
        if (isOneTimeLinesTableMissing(error)) return;
        failed("release the payroll adjustments", error);
      }
    },

    async runPeriodEnds(runIds) {
      const out = new Map<string, string>();
      if (runIds.length === 0) return out;
      const { data, error } = await db
        .from("payroll_runs")
        .select("id, period_end")
        .in("id", runIds);
      if (error) failed("read the payroll runs", error);
      for (const r of (data ?? []) as { id: string; period_end: string }[])
        out.set(r.id, r.period_end);
      return out;
    },
  };
}

/* -------------------------------------------------- run calculation */

type RunOneTimeLines = {
  /** False before migration 0122. */
  available: boolean;
  lines: OneTimeLine[];
  byEmployee: Map<string, OneTimeLine[]>;
  /** Digest of the run's lines for the input fingerprint. Empty when there are none. */
  fingerprint: string;
};

function groupByEmployee(
  lines: readonly OneTimeLine[],
): Map<string, OneTimeLine[]> {
  const out = new Map<string, OneTimeLine[]>();
  for (const line of lines) {
    const list = out.get(line.employee_id);
    if (list) list.push(line);
    else out.set(line.employee_id, [line]);
  }
  return out;
}

/**
 * Text for the run's input fingerprint, so a line added or removed after calculation forces a
 * recalculation before finalize. Empty when there are no lines, so runs without lines (and runs
 * calculated before migration 0122) keep the same fingerprint as before.
 */
export function oneTimeLinesFingerprint(lines: readonly OneTimeLine[]): string {
  if (lines.length === 0) return "";
  return lines
    .map(
      (l) =>
        `${l.id}|${l.employee_id}|${l.direction}|${round2(Number(l.amount)).toFixed(2)}`,
    )
    .sort()
    .join("\n");
}

/** Adds the lines' digest to the tax fingerprint string passed to computeInputFingerprint. */
export function withOneTimeFingerprint(
  taxFingerprint: string,
  linesFingerprint: string,
): string {
  return linesFingerprint
    ? `${taxFingerprint}\u0000one-time-lines\u0000${linesFingerprint}`
    : taxFingerprint;
}

function packRunLines(
  available: boolean,
  lines: OneTimeLine[],
): RunOneTimeLines {
  return {
    available,
    lines,
    byEmployee: groupByEmployee(lines),
    fingerprint: oneTimeLinesFingerprint(lines),
  };
}

/** A run's lines, read only (finalize, publish, payslip edits). */
export async function loadRunOneTimeLines(
  store: OneTimeLineStore,
  runId: string,
): Promise<RunOneTimeLines> {
  const { available, lines } = await store.listForRun(runId);
  return packRunLines(available, lines);
}

/**
 * Used by calculate. Picks up pending Payroll Adjustments for the employees in scope (only those
 * raised against a run that ended before this run starts), puts back adjustments this run had
 * claimed for employees who are no longer in scope, then returns the run's lines.
 *
 * Safe to call on every recalculation: an adjustment already claimed by this run is not pending
 * any more, so it is neither claimed again nor applied twice.
 */
export async function prepareRunOneTimeLines(
  store: OneTimeLineStore,
  run: { id: string; period_start: string },
  employeeIds: string[],
): Promise<RunOneTimeLines> {
  const current = await store.listForRun(run.id);
  if (!current.available) return packRunLines(false, []);

  const inScope = new Set(employeeIds);
  const dropped = current.lines
    .filter((l) => l.source_run_id && !inScope.has(l.employee_id))
    .map((l) => l.id);
  await store.release(dropped, run.id);

  const pending = await store.listPending(employeeIds);
  if (pending.lines.length > 0) {
    const ends = await store.runPeriodEnds([
      ...new Set(pending.lines.map((l) => l.source_run_id!).filter(Boolean)),
    ]);
    const eligible = pending.lines
      .filter((l) => {
        const end = l.source_run_id ? ends.get(l.source_run_id) : undefined;
        return !!end && end < run.period_start;
      })
      .map((l) => l.id);
    await store.claim(eligible, run.id);
  }

  if (dropped.length === 0 && pending.lines.length === 0)
    return packRunLines(true, current.lines);
  const { lines } = await store.listForRun(run.id);
  return packRunLines(true, lines);
}

/**
 * Used before a draft run is deleted: removes the lines added to it and puts the adjustments it
 * had claimed back to pending, so the next run picks them up. A no-op before migration 0122.
 */
export async function releaseRunOneTimeLines(
  store: OneTimeLineStore,
  runId: string,
): Promise<{ removed: number; released: number }> {
  const { available, lines } = await store.listForRun(runId);
  if (!available || lines.length === 0) return { removed: 0, released: 0 };
  const adjustments = lines.filter((l) => l.source_run_id).map((l) => l.id);
  await store.release(adjustments, runId);
  let removed = 0;
  for (const line of lines) {
    if (line.source_run_id) continue;
    if (await store.remove(line.id)) removed += 1;
  }
  return { removed, released: adjustments.length };
}

/**
 * Employees whose deduction lines do not fit in their pay: the stored net pay is lower than
 * gross + credits - deduction lines - statutory deductions + reimbursements. Finalize refuses
 * while any exist, so a recovery is never silently cut short.
 */
export function oneTimeShortfalls(
  payslips: readonly {
    employee_id: string;
    employee_name?: string | null;
    gross_pay: number | string | null;
    total_deductions?: number | string | null;
    deductions?: number | string | null;
    reimbursements?: number | string | null;
    net_pay: number | string | null;
  }[],
  byEmployee: Map<string, OneTimeLine[]>,
): { employeeId: string; employeeName: string; shortBy: number }[] {
  const out: { employeeId: string; employeeName: string; shortBy: number }[] =
    [];
  for (const p of payslips) {
    const lines = byEmployee.get(p.employee_id);
    if (!lines || lines.length === 0) continue;
    const { credits, deductions } = sumOneTimeLines(lines);
    const expected = round2(
      Number(p.gross_pay ?? 0) +
        credits -
        deductions -
        Number(p.total_deductions ?? p.deductions ?? 0) +
        Number(p.reimbursements ?? 0),
    );
    const shortBy = round2(expected - Number(p.net_pay ?? 0));
    if (Math.abs(shortBy) >= 0.01)
      out.push({
        employeeId: p.employee_id,
        employeeName: p.employee_name ?? p.employee_id,
        shortBy,
      });
  }
  return out;
}

export function describeShortfalls(
  shortfalls: { employeeName: string }[],
): string {
  const names = shortfalls.map((s) => s.employeeName).join(", ");
  return `Recalculate the run before finalizing. The one-time lines for ${names} do not match their net pay; if a recovery is larger than the pay left, reduce or remove it first.`;
}

/* ----------------------------------------------------------- cores */

type AuditEntry = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata?: Record<string, unknown>;
};

export type OneTimeDeps = {
  store: () => Promise<OneTimeLineStore>;
  /** The run's id, status and period. Throws when it does not exist. */
  loadRun: (runId: string) => Promise<{
    id: string;
    status: string;
    period_start: string;
    period_end: string;
  }>;
  /** The employee's payslip in the run, or null. */
  payslip: (
    runId: string,
    employeeId: string,
  ) => Promise<{
    employee_name: string;
    net_pay: number;
    reimbursements: number;
  } | null>;
  /** Writes a critical audit row; a failure refuses the action. */
  audit: (entry: AuditEntry) => Promise<void>;
};

type UserClient = import("@/lib/authz.server").UserClient;

/** The caller context. The supabase client is typed where the cores check the permission. */
type Ctx = { supabase: unknown; userId: string };
type AuthedCtx = { supabase: UserClient; userId: string };

async function requirePayrollRun(context: AuthedCtx) {
  const { requirePermission } = await import("@/lib/authz.server");
  await requirePermission(context.supabase, "payroll.run", ONE_TIME_DENIED);
}

type OneTimeLineView = OneTimeLine & { kindLabel: string };

function view(line: OneTimeLine): OneTimeLineView {
  return { ...line, kindLabel: ONE_TIME_KIND_LABELS[line.kind] ?? line.kind };
}

/**
 * Lines of a run, and the Payroll Adjustments raised against it that are still pending.
 * Payroll permission only.
 */
export async function listRunOneTimeLinesCore(
  data: { runId: string },
  context: Ctx,
  deps: Pick<OneTimeDeps, "store">,
): Promise<{
  available: boolean;
  lines: OneTimeLineView[];
  pendingFromThisRun: OneTimeLineView[];
}> {
  await requirePayrollRun(context as AuthedCtx);
  if (!data?.runId) throw new Error("Choose a payroll run.");
  const store = await deps.store();
  const { available, lines } = await store.listForRun(data.runId);
  if (!available) return { available, lines: [], pendingFromThisRun: [] };
  const pending = await store.listPending();
  return {
    available,
    lines: lines.map(view),
    pendingFromThisRun: pending.lines
      .filter((l) => l.source_run_id === data.runId)
      .map(view),
  };
}

/**
 * Adds a line. On a draft run it is paid or recovered in that run. On a published run it is a
 * Payroll Adjustment, pending against the employee until the next draft run is calculated.
 * Refused on a finalized run. Payroll permission only; audit-logged.
 */
export async function addOneTimeLineCore(
  data: {
    runId: string;
    employeeId: string;
    kind: string;
    direction: string;
    amount: number;
    reason: string;
  },
  context: Ctx,
  deps: OneTimeDeps,
): Promise<OneTimeLineView> {
  await requirePayrollRun(context as AuthedCtx);
  if (!data?.runId) throw new Error("Choose a payroll run.");
  if (!data.employeeId) throw new Error("Choose an employee.");
  const clean = validateOneTimeLineInput(data);
  const run = await deps.loadRun(data.runId);

  let payrollRunId: string | null;
  let sourceRunId: string | null;
  let kind = clean.kind;
  if (run.status === "draft") {
    payrollRunId = run.id;
    sourceRunId = null;
  } else if (run.status === "published") {
    // A Payroll Adjustment: corrects a published run in the next draft run.
    payrollRunId = null;
    sourceRunId = run.id;
    kind = "adjustment";
  } else {
    throw new Error(ONE_TIME_RUN_LOCKED);
  }

  const payslip = await deps.payslip(run.id, data.employeeId);
  if (!payslip) throw new Error(ONE_TIME_NOT_IN_RUN);

  const store = await deps.store();
  if (run.status === "draft" && clean.direction === "deduction") {
    // Refuse a recovery larger than the pay left (net pay without reimbursements). Credits added
    // later only add room; a later recalculation re-checks and finalize refuses a shortfall.
    const room = round2(
      Number(payslip.net_pay ?? 0) - Number(payslip.reimbursements ?? 0),
    );
    if (clean.amount > room)
      throw new Error(
        `This recovery (${formatInrPlain(clean.amount)}) is more than the pay left for ${payslip.employee_name} in this run (${formatInrPlain(Math.max(0, room))}).`,
      );
  }

  const line = await store.insert({
    employeeId: data.employeeId,
    kind,
    direction: clean.direction,
    amount: clean.amount,
    reason: clean.reason,
    payrollRunId,
    sourceRunId,
    createdBy: context.userId,
  });

  await deps.audit({
    actorUserId: context.userId,
    action: sourceRunId ? "raise_payroll_adjustment" : "add_one_time_line",
    entityType: "payroll_one_time_lines",
    entityId: line.id,
    metadata: {
      runId: run.id,
      employeeId: line.employee_id,
      kind: line.kind,
      direction: line.direction,
      amount: line.amount,
      reason: line.reason,
      pending: payrollRunId === null,
    },
  });
  return view(line);
}

/**
 * Removes a line from a draft run, or cancels a pending Payroll Adjustment. Refused once the run
 * it is paid in is finalized or published. Payroll permission only; audit-logged.
 */
export async function removeOneTimeLineCore(
  data: { lineId: string },
  context: Ctx,
  deps: Pick<OneTimeDeps, "store" | "loadRun" | "audit">,
): Promise<{ ok: true }> {
  await requirePayrollRun(context as AuthedCtx);
  if (!data?.lineId) throw new Error("Choose a line to remove.");
  const store = await deps.store();
  const line = await store.get(data.lineId);
  if (!line) throw new Error(ONE_TIME_LINE_NOT_FOUND);
  if (line.payroll_run_id) {
    const run = await deps.loadRun(line.payroll_run_id);
    if (run.status !== "draft") throw new Error(ONE_TIME_LINE_LOCKED);
  }
  const removed = await store.remove(line.id);
  if (!removed) throw new Error(ONE_TIME_LINE_NOT_FOUND);
  await deps.audit({
    actorUserId: context.userId,
    action: "remove_one_time_line",
    entityType: "payroll_one_time_lines",
    entityId: line.id,
    metadata: {
      runId: line.payroll_run_id,
      sourceRunId: line.source_run_id,
      employeeId: line.employee_id,
      kind: line.kind,
      direction: line.direction,
      amount: line.amount,
      reason: line.reason,
    },
  });
  return { ok: true };
}

/** "₹1,23,456.00" without depending on a browser helper. */
function formatInrPlain(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/* ---------------------------------------------- service-role wiring */

async function adminDb() {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Production dependencies for the cores above (service role, critical audit). */
export function defaultOneTimeDeps(): OneTimeDeps {
  return {
    store: async () => supabaseOneTimeLineStore(await adminDb()),
    loadRun: async (runId) => {
      const db = await adminDb();
      const { data, error } = await db
        .from("payroll_runs")
        .select("id, status, period_start, period_end")
        .eq("id", runId)
        .maybeSingle();
      if (error) failed("read the payroll run", error);
      if (!data) throw new Error("Payroll run not found.");
      return data;
    },
    payslip: async (runId, employeeId) => {
      const db = await adminDb();
      const { data, error } = await db
        .from("payslips")
        .select("employee_name, net_pay, reimbursements")
        .eq("payroll_run_id", runId)
        .eq("employee_id", employeeId)
        .maybeSingle();
      if (error) failed("read the payslip", error);
      return data
        ? {
            employee_name: String(data.employee_name ?? ""),
            net_pay: Number(data.net_pay ?? 0),
            reimbursements: Number(data.reimbursements ?? 0),
          }
        : null;
    },
    audit: async (entry) => {
      const { recordCriticalAudit } = await import("@/lib/audit-events.server");
      await recordCriticalAudit(await adminDb(), entry);
    },
  };
}
