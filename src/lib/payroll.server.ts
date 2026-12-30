/**
 * Payroll server Cores. Each `*Core` function holds the body of one
 * server function from payroll.functions.ts; the wrappers there are adapters.
 */

import { monthLabel } from "@/lib/month";
import {
  alumniWindowOpen,
  DEFAULT_FNF_SETTINGS,
  isArchivedStatus,
  round2,
} from "@/lib/fnf";
import {
  buildCodeTreatmentsSnapshot,
  buildCompanyProfileSnapshot,
  payslipProfile,
  workingDatesInScope,
  buildLeaveRulesSnapshot,
  buildSnapshot,
  computePeriodForMonth,
  computePayslip,
  esiContractualWageFor,
  appliedItemizedDeductions,
  isWeekOff,
  requestedDeductions,
  resolveSalarySubPeriods,
  salaryRuleFromRow,
  ruleFor,
  sumOneTimeLines,
  type RuleSnapshot,
} from "@/lib/payroll";
import {
  PAYROLL_TREATMENTS,
  type CodeTreatmentMap,
  type PayrollTreatment,
} from "@/lib/attendance";
import {
  assertPayrollRunAction,
  assertPayrollRunCalculated,
  computeInputFingerprint,
} from "@/lib/payroll-run";
import {
  hasPermission,
  requirePermission,
  type UserClient,
} from "@/lib/authz.server";
import { epfWageCeilingFor, pfCoverageMandatory } from "@/lib/epf-ceiling";
import { fetchAll } from "@/lib/fetch-all";
import { formatInr } from "@/lib/format";
import { collectInChunks, inChunks } from "@/lib/in-chunks";
import { netPayWithReimbursements } from "@/lib/reimbursements";
import { currentServiceStartDate } from "@/lib/onboarding.server";
import {
  holidayDatesForEmployee,
  holidayFingerprintEntries,
  payrollCalendarForEmployee,
} from "@/lib/holidays";
import { dbError } from "@/lib/server-utils.server";

type PayrollContext = { supabase: UserClient; userId: string };

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

function dayCount(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/** Before migration 0136 `reimbursement_claims.taxable` does not exist. */
function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  return /column .* does not exist|could not find .* column/i.test(
    String(e.message ?? ""),
  );
}

/**
 * Taxable reimbursement claims (Claim Category flag, migration 0136) are taxable pay, so TDS
 * applies to them. Returns the taxable part of the claims this run pays, per employee, and the
 * taxable claim ids. Claims paid by earlier runs this financial year are in the year-to-date gross
 * (taxableClaimsByRunAndEmployee in tax-payroll.server.ts), so they are not loaded here.
 * Before 0136 the column is missing and every claim is non-taxable, exactly as before.
 */
async function loadTaxableClaimTotals(
  db: AdminClient,
  byEmployee: Map<string, { items: { claim_id: string; amount: number }[] }>,
): Promise<{
  thisRun: Map<string, number>;
  taxableIds: Set<string>;
}> {
  const thisRun = new Map<string, number>();
  const taxableIds = new Set<string>();

  const claimIds: string[] = [];
  for (const entry of byEmployee.values())
    for (const item of entry.items) claimIds.push(String(item.claim_id));
  if (claimIds.length > 0) {
    const { data, error } = await inChunks(claimIds, (ids) =>
      (db as any)
        .from("reimbursement_claims")
        .select("id, taxable")
        .in("id", ids),
    );
    if (error) {
      if (isMissingColumnError(error)) return { thisRun, taxableIds };
      throw dbError(error, "Could not load reimbursement claims.");
    }
    for (const row of (data ?? []) as any[])
      if (row.taxable === true) taxableIds.add(String(row.id));
    for (const [employeeId, entry] of byEmployee) {
      const sum = entry.items
        .filter((i) => taxableIds.has(String(i.claim_id)))
        .reduce((s, i) => s + Number(i.amount ?? 0), 0);
      if (sum > 0) thisRun.set(employeeId, round2(sum));
    }
  }

  return { thisRun, taxableIds };
}

async function payPeriodConflictsFor(db: AdminClient, runId: string) {
  const { findPayPeriodConflicts } = await import("@/lib/payroll-overlap");
  const { data: run, error: runErr } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, team_id, status")
    .eq("id", runId)
    .maybeSingle();
  if (runErr) throw dbError(runErr, "Could not load the payroll run.");
  if (!run) return [];
  const { data: others, error: othersErr } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, team_id, status")
    .lte("period_start", run.period_end)
    .gte("period_end", run.period_start);
  if (othersErr) throw dbError(othersErr, "Could not load payroll runs.");
  const ids = (others ?? []).map((r) => r.id);
  const slips = await collectInChunks(ids, (chunk) =>
    fetchAll<any>((from, to) =>
      db
        .from("payslips")
        .select(
          "payroll_run_id, employee_id, employee_name, period_start, period_end",
        )
        .in("payroll_run_id", chunk)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  );
  return findPayPeriodConflicts(run, others ?? [], slips);
}

async function assertNoPayPeriodConflicts(db: AdminClient, runId: string) {
  const conflicts = await payPeriodConflictsFor(db, runId);
  if (conflicts.length) {
    const { describeConflicts } = await import("@/lib/payroll-overlap");
    throw new Error(describeConflicts(conflicts));
  }
}

/** HR-only: conflicting pay periods for a run, shown before finalize/publish. */
export async function listPayPeriodConflictsCore(
  data: { runId: string },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  return payPeriodConflictsFor(await admin(), data.runId);
}

export async function listBaseSalariesCore(context: PayrollContext) {
  await requirePermission(
    context.supabase,
    "salary.view",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const { data, error } = await db.from("employees").select("id, base_salary");
  if (error) throw dbError(error, "Could not load the base salaries.");
  const map: Record<string, number | null> = {};
  for (const row of (data ?? []) as {
    id: string;
    base_salary: number | null;
  }[]) {
    map[row.id] = row.base_salary === null ? null : Number(row.base_salary);
  }

  // base_salary is statutory-adjacent PII; every bulk read is logged.
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(db, {
    actorUserId: context.userId,
    action: "read_base_salaries",
    entityType: "employee",
    entityId: null,
    metadata: { count: Object.keys(map).length },
  });

  return map;
}

async function scopeEmployees(
  db: AdminClient,
  teamId: string | null,
  periodStart?: string,
  periodEnd?: string,
) {
  const mod = await import("@/lib/blockers.server");
  return mod.scopeEmployees(db, teamId, periodStart, periodEnd);
}

async function loadRun(db: AdminClient, runId: string) {
  const { data, error } = await db
    .from("payroll_runs")
    .select("*")
    .eq("id", runId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load the payroll run.");
  if (!data) throw new Error("Payroll run not found.");
  return data as any;
}

export const NEEDS_RECALC_MESSAGE =
  "Something changed since this run was calculated, or it was reopened. Recalculate first.";

/**
 * The finalize refusal for a run marked "needs recalculation" (migration 0134). Before 0134 the
 * column is missing, `needs_recalc` is undefined, and there is nothing to refuse.
 */
export function needsRecalcFinalizeError(run: {
  needs_recalc?: boolean | null;
}): string | null {
  return run.needs_recalc === true ? NEEDS_RECALC_MESSAGE : null;
}

/**
 * Called just before a recalculation reads attendance. Clears the flag only when it is
 * set, and says whether it was. A correction saved while the calculation runs sets the flag again,
 * and nothing clears it after the calculation, so that correction is never lost. Its own update,
 * so a missing column (before migration 0134) or any failure here never breaks the recalculation:
 * it reads as "was not set".
 */
export async function clearNeedsRecalc(
  db: AdminClient,
  runId: string,
): Promise<boolean> {
  try {
    const { data, error } = await db
      .from("payroll_runs")
      .update({ needs_recalc: false })
      .eq("id", runId)
      .eq("needs_recalc", true)
      .select("id");
    if (error) {
      console.warn("Could not clear needs_recalc:", error.message);
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (err) {
    console.warn("Could not clear needs_recalc:", err);
    return false;
  }
}

/** A recalculation that cleared the flag and then failed puts it back, so finalize still refuses. */
export async function restoreNeedsRecalc(
  db: AdminClient,
  runId: string,
): Promise<void> {
  try {
    const { error } = await db
      .from("payroll_runs")
      .update({ needs_recalc: true })
      .eq("id", runId);
    if (error) console.warn("Could not restore needs_recalc:", error.message);
  } catch (err) {
    console.warn("Could not restore needs_recalc:", err);
  }
}

async function blockersFor(
  db: AdminClient,
  run: any,
  preloadedEmployees?: any[],
) {
  const mod = await import("@/lib/blockers.server");
  return mod.runBlockers(db, run, preloadedEmployees);
}

export { computePeriodForMonth };

export async function createPayrollRunCore(
  data: { month: string; teamId: string | null },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const { data: caller, error: callerErr } = await context.supabase
    .from("employees")
    .select("id")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (callerErr)
    throw dbError(callerErr, "Could not load your employee record.");
  const employeeId = caller?.id ?? null;
  const db = await admin();

  const { data: rules, error: rulesErr } = await db
    .from("salary_rules")
    .select("*");
  if (rulesErr) throw dbError(rulesErr, "Could not load the salary rules.");
  // Keep NULLs as null so sparse inheritance (toParams) can fall back correctly:
  // Number(null) === 0 would silently pin a rule to zero instead of inheriting.
  // salaryRuleFromRow copies every parameter the maths reads, including the overtime, night-shift
  // and rounding settings, so a later recalculation of this run uses the same values.
  const snapshot = buildSnapshot(
    ((rules ?? []) as any[]).map((r) => salaryRuleFromRow(r)),
  );

  const effectiveRule =
    data.teamId && snapshot.teams[data.teamId]
      ? snapshot.teams[data.teamId]
      : snapshot.org;
  const cutoff = effectiveRule?.payroll_cutoff_day ?? 0;
  const { from, to } = computePeriodForMonth(data.month, cutoff);

  // A run may not be created for a period that has not ended yet —
  // publishing the running month permanently underpays, and a future
  // month produces all-zero payslips.
  const { getTodayInIst } = await import("@/lib/timezone");
  const today = getTodayInIst();
  if (to >= today) {
    throw new Error(
      "You can only create a payroll run for a month that has already ended.",
    );
  }

  let existingQuery = db
    .from("payroll_runs")
    .select("id")
    .eq("period_start", from);
  existingQuery = data.teamId
    ? existingQuery.eq("team_id", data.teamId)
    : existingQuery.is("team_id", null);
  const { data: existing, error: existingErr } =
    await existingQuery.maybeSingle();
  if (existingErr) throw dbError(existingErr, "Could not load payroll runs.");
  if (existing)
    return {
      ok: true as const,
      runId: existing.id as string,
      existed: true as const,
    };

  const { data: overlappingRuns, error: overlapErr } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, team_id")
    .lte("period_start", to)
    .gte("period_end", from);
  if (overlapErr) throw dbError(overlapErr, "Could not load payroll runs.");

  const conflicting = (overlappingRuns ?? []).filter((r: any) => {
    if (!data.teamId) {
      return true;
    } else {
      return r.team_id === null || r.team_id === data.teamId;
    }
  });

  const firstConflicting = conflicting[0];
  if (firstConflicting) {
    throw new Error(
      `An overlapping payroll run (${firstConflicting.period_start} to ${firstConflicting.period_end}) already exists for this scope.`,
    );
  }

  // Freeze attendance-code treatments, leave rules, and payslip company-profile fields at creation
  // time so later edits in Settings/Codes/Leave Rules never alter an existing run's numbers or PDFs.
  const [
    { data: codeRows, error: codeErr },
    { data: leaveRuleRows, error: leaveRuleErr },
    { data: companyProfileRow, error: profileErr },
  ] = await Promise.all([
    db
      .from("attendance_codes")
      .select("id, short_code, payroll_treatment, day_weight"),
    db
      .from("leave_rules")
      .select(
        "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
      ),
    db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (codeErr) throw dbError(codeErr, "Could not load the attendance codes.");
  if (leaveRuleErr)
    throw dbError(leaveRuleErr, "Could not load the leave rules.");
  if (profileErr)
    throw dbError(profileErr, "Could not load the company profile.");

  snapshot.codeTreatments = buildCodeTreatmentsSnapshot(
    (codeRows ?? []) as any[],
  );
  snapshot.leaveRules = buildLeaveRulesSnapshot((leaveRuleRows ?? []) as any[]);
  snapshot.companyProfile = buildCompanyProfileSnapshot(companyProfileRow);

  const { data: run, error } = await db
    .from("payroll_runs")
    .insert({
      period_start: from,
      period_end: to,
      team_id: data.teamId,
      status: "draft",
      rule_snapshot: snapshot as any,
      created_by: employeeId,
    })
    .select("id")
    .single();
  if (error) {
    // The exclusion/unique constraints in migration 0035 are the
    // real guard against a duplicate/overlapping run racing this
    // application-level check; translate their violation into the same
    // friendly message instead of leaking a Postgres error code.
    if (error.code === "23P01" || error.code === "23505") {
      throw new Error(
        "An overlapping payroll run already exists for this scope.",
      );
    }
    throw dbError(error, "Could not load payroll runs.");
  }
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId: context.userId,
    action: "create_payroll_run",
    entityType: "payroll_runs",
    entityId: run.id as string,
    metadata: {
      runId: run.id,
      periodStart: from,
      periodEnd: to,
      teamId: data.teamId,
    },
  });
  return {
    ok: true as const,
    runId: run.id as string,
    existed: false as const,
  };
}

export async function listRunBlockersCore(
  data: { runId: string },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const run = await loadRun(db, data.runId);
  const { noAttendanceHolds } = await import("@/lib/blockers.server");
  return [
    ...(await blockersFor(db, run)),
    ...(await noAttendanceHolds(db, run)),
  ];
}

export async function overrideBlockerCore(
  data: {
    runId: string;
    leaveRequestId: string | null;
    employeeId: string | null;
    kind: "pending_leave" | "missing_salary" | "no_attendance";
    note: string | null;
  },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const { data: caller, error: callerErr } = await context.supabase
    .from("employees")
    .select("id")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (callerErr)
    throw dbError(callerErr, "Could not load your employee record.");
  const employeeId = caller?.id ?? null;
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertPayrollRunAction(run, "override_blocker");
  let overriddenEmployeeId = data.employeeId;

  if (
    (data.kind === "missing_salary" || data.kind === "no_attendance") &&
    data.employeeId
  ) {
    // One row per run and person. The index behind that rule is partial (migration 0015), which
    // an upsert cannot name, so look first.
    const { data: existing, error: existingError } = await db
      .from("payroll_run_overrides")
      .select("id, kind")
      .eq("payroll_run_id", data.runId)
      .eq("employee_id", data.employeeId)
      .is("leave_request_id", null)
      .maybeSingle();
    if (existingError)
      throw dbError(existingError, "Could not load the run overrides.");
    if (data.kind === "no_attendance" && !existing) {
      const { noAttendanceHolds } = await import("@/lib/blockers.server");
      const holds = await noAttendanceHolds(db, run);
      if (!holds.some((h) => h.employee_id === data.employeeId))
        throw new Error(
          "This person is not waiting for this confirmation. Reload the page.",
        );
    }
    const row = {
      payroll_run_id: data.runId,
      employee_id: data.employeeId,
      kind: data.kind,
      overridden_by: employeeId,
      note:
        data.note ??
        (data.kind === "no_attendance"
          ? "No salary confirmed by HR: no approved attendance"
          : "Zero/unpaid salary authorized by HR"),
    };
    // A recorded zero salary already covers "no attendance", so it is never overwritten by it.
    if (!(existing?.kind === "missing_salary" && data.kind !== existing.kind)) {
      const { error } = existing
        ? await db
            .from("payroll_run_overrides")
            .update(row)
            .eq("id", existing.id)
        : await db.from("payroll_run_overrides").insert(row);
      if (error) throw dbError(error, "Could not save payroll run overrides.");
    }
  } else if (data.leaveRequestId) {
    const { data: request, error: requestError } = await db
      .from("leave_requests")
      .select("employee_id, date")
      .eq("id", data.leaveRequestId)
      .maybeSingle();
    if (requestError)
      throw dbError(requestError, "Could not load the leave request.");
    if (
      !request ||
      (data.employeeId && request.employee_id !== data.employeeId) ||
      request.date < run.period_start ||
      request.date > run.period_end
    )
      throw new Error(
        "That is not this person's leave request in this pay period.",
      );
    overriddenEmployeeId = request.employee_id;
    const { error } = await db.from("payroll_run_overrides").upsert(
      {
        payroll_run_id: data.runId,
        leave_request_id: data.leaveRequestId,
        kind: "leave_request",
        overridden_by: employeeId,
        note: data.note,
      },
      { onConflict: "payroll_run_id,leave_request_id" },
    );
    if (error) throw dbError(error, "Could not save payroll run overrides.");
  }
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId: context.userId,
    action: "override_payroll_blocker",
    entityType: "payroll_runs",
    entityId: data.runId,
    metadata: {
      runId: data.runId,
      kind: data.kind,
      employeeId: overriddenEmployeeId,
      leaveRequestId: data.leaveRequestId,
      note: data.note,
    },
  });
  return { ok: true as const };
}

/** Why someone is paid nothing: nothing marked, marks not approved, or marked absent. */
function noSalaryMessage(
  name: string,
  entries: readonly { date: string; approval_state: string }[],
): string {
  const datesIn = (state: string) =>
    new Set(
      entries.filter((e) => e.approval_state === state).map((e) => e.date),
    ).size;
  const waiting = datesIn("applied");
  const end = "so no salary is paid, week offs and holidays included.";
  if (waiting > 0)
    return `${name}: ${waiting} ${waiting === 1 ? "day of attendance is" : "days of attendance are"} waiting for approval and no day is worked or on paid leave, ${end}`;
  if (datesIn("approved") === 0)
    return `${name}: no attendance is marked for this period, ${end}`;
  return `${name}: absent or on Loss of Pay (LOP) on every working day, with no day worked or on paid leave, ${end}`;
}

export async function calculatePayrollRunCore(
  data: { runId: string },
  context: PayrollContext,
) {
  const recalc: { db: AdminClient | null; cleared: boolean } = {
    db: null,
    cleared: false,
  };
  try {
    return await calculatePayrollRunBody(data, context, recalc);
  } catch (err) {
    if (recalc.cleared && recalc.db)
      await restoreNeedsRecalc(recalc.db, data.runId);
    throw err;
  }
}

async function calculatePayrollRunBody(
  data: { runId: string },
  context: PayrollContext,
  recalc: { db: AdminClient | null; cleared: boolean },
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertPayrollRunAction(run, "calculate");

  const employees = await scopeEmployees(
    db,
    run.team_id,
    run.period_start,
    run.period_end,
  );
  if (employees.length === 0)
    throw new Error("No active or eligible employees in this scope.");

  const blockers = await blockersFor(db, run, employees);
  if (blockers.length > 0) {
    const leaveBlockers = blockers.filter(
      (b: any) => b.kind === "pending_leave",
    );
    const cancellationBlockers = blockers.filter(
      (b: any) => b.kind === "pending_cancellation",
    );
    const salaryBlockers = blockers.filter(
      (b: any) => b.kind === "missing_salary",
    );
    const messages: string[] = [];
    if (leaveBlockers.length > 0) {
      messages.push(
        `${leaveBlockers.length} leave request(s) awaiting approval.`,
      );
    }
    if (cancellationBlockers.length > 0) {
      messages.push(
        `${cancellationBlockers.length} leave cancellation(s) awaiting a decision.`,
      );
    }
    if (salaryBlockers.length > 0) {
      messages.push(
        `${salaryBlockers.length} employee(s) missing base salary.`,
      );
    }
    throw new Error(
      `${messages.join(" ")} Resolve or override all blockers before calculating payroll.`,
    );
  }

  // Clear "needs recalculation" before anything is read, never after. A correction saved
  // while this runs sets it again and stays set; a failure below puts it back (the wrapper).
  recalc.db = db;
  recalc.cleared = await clearNeedsRecalc(db, run.id);

  const { getTodayInIst } = await import("@/lib/timezone");
  const today = getTodayInIst();

  const { data: codes, error: codesErr } = await db
    .from("attendance_codes")
    .select("id, short_code, payroll_treatment, day_weight");
  if (codesErr) throw dbError(codesErr, "Could not load the attendance codes.");
  // Fetched here (calculate time) so its state can be baked into
  // `input_hash` below — a later edit on the Leave Rules screen must be
  // caught the same way a salary-rule or attendance edit is.
  const { data: leaveRuleRowsForFingerprint, error: leaveRulesErr } = await db
    .from("leave_rules")
    .select(
      "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
    );
  if (leaveRulesErr)
    throw dbError(leaveRulesErr, "Could not load the leave rules.");
  const shortById = new Map(
    ((codes ?? []) as any[]).map((c) => [
      c.id as string,
      c.short_code as string,
    ]),
  );

  // Derive category/weight from the configured Payroll Treatment
  // instead of hard-coding by short code. A code with no
  // recognized treatment is backfilled to unpaid_loss_of_pay and surfaced
  // to HR under "items requiring attention" rather than silently paid.
  const codeTreatmentMap: CodeTreatmentMap = {};
  const itemsRequiringAttention: (
    | {
        kind: "unclassified_code";
        codeId: string;
        shortCode: string;
      }
    | {
        kind: "missing_tax_declaration";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "reimbursement_receipt_archived";
        claimId: string;
        employeeId: string;
        message: string;
      }
    | {
        kind: "one_time_deduction_unrecovered";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "overtime_pending";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "unconfirmed_day";
        employeeId: string;
        employeeName: string;
        date: string;
        message: string;
      }
    | {
        kind: "pf_coverage_check";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "absent_no_pay";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "low_pay_deductions";
        employeeId: string;
        employeeName: string;
        message: string;
      }
    | {
        kind: "pt_needs_fixing";
        employeeId: string;
        employeeName: string;
        message: string;
      }
  )[] = [];
  for (const c of (codes ?? []) as any[]) {
    const shortCode = c.short_code as string;
    const treatment = c.payroll_treatment as string | null;
    const weight =
      c.day_weight !== null && c.day_weight !== undefined
        ? Number(c.day_weight)
        : undefined;
    if (
      treatment &&
      (PAYROLL_TREATMENTS as readonly string[]).includes(treatment)
    ) {
      codeTreatmentMap[shortCode] = {
        treatment: treatment as PayrollTreatment,
        ...(weight !== undefined ? { weight } : {}),
      };
    } else {
      codeTreatmentMap[shortCode] = {
        treatment: "unpaid_loss_of_pay",
        ...(weight !== undefined ? { weight } : {}),
      };
      itemsRequiringAttention.push({
        kind: "unclassified_code",
        codeId: c.id as string,
        shortCode,
      });
    }
  }

  const { fetchAll } = await import("@/lib/fetch-all.server");
  const empIds = employees.map((e) => e.id);
  const entries =
    empIds.length === 0
      ? []
      : await collectInChunks(empIds, (ids) =>
          fetchAll<{
            employee_id: string;
            date: string;
            code_id: string;
            approval_state: string;
            updated_at: string;
          }>((from, to) =>
            db
              .from("attendance_entries")
              .select(
                "employee_id, date, code_id, approval_state, updated_at, slot",
              )
              .in("employee_id", ids)
              .gte("date", run.period_start)
              .lte("date", run.period_end)
              .order("id", { ascending: true })
              .range(from, to),
          ),
        );

  const salaryHistoryRows =
    empIds.length === 0
      ? []
      : await collectInChunks(empIds, (ids) =>
          fetchAll<{
            id: string;
            employee_id: string;
            base_salary: number;
            effective_from: string;
            effective_to: string | null;
          }>((from, to) =>
            db
              .from("employee_salary_history")
              .select(
                "id, employee_id, base_salary, effective_from, effective_to",
              )
              .in("employee_id", ids)
              .order("effective_from", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          ),
        );

  const salaryHistoryByEmployee = new Map<
    string,
    {
      effective_from: string;
      effective_to?: string | null;
      base_salary: number;
    }[]
  >();
  for (const row of (salaryHistoryRows ?? []) as any[]) {
    const list = salaryHistoryByEmployee.get(row.employee_id);
    const item = {
      effective_from: row.effective_from as string,
      effective_to: (row.effective_to ?? null) as string | null,
      base_salary: Number(row.base_salary),
    };
    if (list) list.push(item);
    else salaryHistoryByEmployee.set(row.employee_id, [item]);
  }

  const byEmployee = new Map<string, string[]>();
  const datesMarkedByEmployee = new Map<string, Set<string>>();
  const serviceStartById = new Map(
    employees.map((e) => [e.id as string, currentServiceStartDate(e) ?? ""]),
  );
  // Days from an earlier stint were settled then; they must not count towards this one.
  const serviceEntries = entries.filter(
    (e) => e.date >= (serviceStartById.get(e.employee_id) ?? ""),
  );
  for (const entry of serviceEntries) {
    if (entry.approval_state !== "approved") continue;
    const code = shortById.get(entry.code_id);
    if (!code) continue;
    const list = byEmployee.get(entry.employee_id);
    if (list) list.push(code);
    else byEmployee.set(entry.employee_id, [code]);

    let dateSet = datesMarkedByEmployee.get(entry.employee_id);
    if (!dateSet) {
      dateSet = new Set();
      datesMarkedByEmployee.set(entry.employee_id, dateSet);
    }
    dateSet.add(entry.date);
  }

  // Each employee gets the all-location holidays plus those of their own location.
  const { data: holidays, error: holidaysErr } = await db
    .from("company_holidays")
    .select("date, location_id")
    .eq("is_optional", false)
    .gte("date", run.period_start)
    .lte("date", run.period_end);
  if (holidaysErr)
    throw dbError(holidaysErr, "Could not load the company holidays.");
  const holidayRows = ((holidays ?? []) as any[]).map((h) => ({
    date: h.date as string,
    location_id: (h.location_id ?? null) as string | null,
  }));

  // PT by state (0125): each employee's PT follows the state of their work location. Loaded once
  // per calculation; locations.state predates 0125, so this works before and after it.
  const { data: locationRows, error: locationsError } = await db
    .from("locations")
    .select("id, state");
  if (locationsError)
    throw dbError(locationsError, "Could not load the work locations.");
  const stateByLocation = new Map<string, string | null>(
    ((locationRows ?? []) as any[]).map((l) => [
      l.id as string,
      (l.state ?? null) as string | null,
    ]),
  );

  // Recalculation must keep only the deductions HR explicitly
  // overrode (setPayslipDeduction marks them in `manual_deductions`);
  // everything else must be recomputed fresh so it tracks the new
  // attendance, not frozen at whatever the first calculation produced.
  const previous = await fetchAll<any>((from, to) =>
    db
      .from("payslips")
      .select(
        "employee_id, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, manual_deductions",
      )
      .eq("payroll_run_id", run.id)
      .order("id", { ascending: true })
      .range(from, to),
  );
  const manualDeductionsByEmployee = new Map<string, any>();
  for (const p of previous) {
    const override = requestedDeductions(p);
    if (Object.keys(override).length > 0) {
      manualDeductionsByEmployee.set(p.employee_id as string, override);
    }
  }

  const snapshot = (run.rule_snapshot ?? null) as RuleSnapshot | null;

  // Approved, unpaid claims dated on or before the period end are paid on top of net pay.
  // They are read fresh on every calculation and nothing is reserved here, so a recalculation
  // never double counts or loses a claim, and a deleted draft releases them by itself. The claim is
  // marked paid only when the run is finalized (finalize_payroll_run).
  // Loaded before the tax inputs: claims from a taxable Claim Category (migration 0136) are
  // taxable pay and feed the TDS projection below.
  const { loadRunReimbursements } = await import("@/lib/reimbursements.server");
  const reimbursementInputs = await loadRunReimbursements(
    db,
    run.period_end,
    employees.map((e) => ({ id: e.id, name: e.name })),
  );
  for (const item of reimbursementInputs.attention) {
    itemsRequiringAttention.push(item);
  }
  const taxableClaims = await loadTaxableClaimTotals(
    db,
    reimbursementInputs.byEmployee,
  );

  // TDS comes from each employee's tax declaration and year-to-date totals. A flat
  // monthly TDS set by HR on the employee still wins; a per-payslip TDS edit wins over both.
  const { loadRunTaxInputs, employerNpsMonthlyFor } =
    await import("@/lib/tax-payroll.server");
  const taxInputs = await loadRunTaxInputs(db, run, employees);
  for (const missing of taxInputs.missingDeclaration) {
    itemsRequiringAttention.push({
      kind: "missing_tax_declaration",
      employeeId: missing.employeeId,
      employeeName: missing.employeeName,
      message: `${missing.employeeName} has no tax declaration for ${taxInputs.financialYear}. TDS was worked out under the new regime with no investments.`,
    });
  }

  // One-Time Earnings (migration 0122): pick up pending Payroll Adjustments for the employees in
  // scope, then read this run's lines. Lines added to the run are kept across recalculation; an
  // adjustment already claimed by this run is not claimed again. Before 0122: no lines.
  const {
    prepareRunOneTimeLines,
    supabaseOneTimeLineStore,
    withOneTimeFingerprint,
  } = await import("@/lib/payroll-lines.server");
  const oneTime = await prepareRunOneTimeLines(
    supabaseOneTimeLineStore(db),
    run,
    employees.map((e) => e.id),
  );

  const runYear = parseInt(run.period_start.slice(0, 4), 10);
  // Every leave code that draws on casual-leave-category days (CL, SL, AL, ...) is checked
  // against its own balance. Days used are counted from approved requests dated on or before
  // the period end, not leave_balances.used_days (a whole-year total that includes later months).
  // Shared with the F&F exit month (payroll-inputs.server.ts).
  const {
    loadLeavePools,
    leaveAvailableForEmployee,
    datedAttendanceForEmployee,
  } = await import("@/lib/payroll-inputs.server");
  const { pools: balanceByEmployee, shortCodeById } = await loadLeavePools(db, {
    codes: (codes ?? []) as any[],
    codeTreatmentMap,
    year: runYear,
    from: run.period_start,
    asOf: run.period_end,
  });

  const periodDates: string[] = [];
  const pStart = new Date(run.period_start + "T00:00:00Z");
  const pEnd = new Date(run.period_end + "T00:00:00Z");
  const pCur = new Date(pStart);
  while (pCur <= pEnd) {
    periodDates.push(pCur.toISOString().slice(0, 10));
    pCur.setUTCDate(pCur.getUTCDate() + 1);
  }

  // The wage month is the month the period ends in (with a payroll cutoff day the period starts
  // in the month before). Month-specific PT and the tax year both follow it; nothing is hard-coded.
  const periodMonth = parseInt(run.period_end.slice(5, 7), 10);
  const periodYear = parseInt(run.period_end.slice(0, 4), 10);

  // Overtime Allowance is paid only for manager-approved hours (migration 0124).
  // Hours over the threshold in this period become pending overtime for the manager; approved
  // hours are paid, capped at what the sessions show now. Sessions checked out automatically
  // never produce overtime. BEFORE MIGRATION 0124 NO OVERTIME IS PAID AT ALL: the approvals table
  // is missing, so there are no approved hours (the safe side for money).
  const { prepareRunOvertime, withOvertimeFingerprint } =
    await import("@/lib/overtime-approval.server");
  const runOvertime = await prepareRunOvertime(db, {
    employees: employees.map((e) => ({
      id: e.id,
      team_id: (e.team_id ?? null) as string | null,
    })),
    periodStart: run.period_start,
    periodEnd: run.period_end,
    ruleFor: (teamId) => ruleFor(snapshot, teamId),
  });
  for (const employee of employees) {
    const pending = runOvertime.pendingHoursByEmployee.get(employee.id) ?? 0;
    if (pending > 0) {
      itemsRequiringAttention.push({
        kind: "overtime_pending",
        employeeId: employee.id,
        employeeName: employee.name,
        message: `${employee.name}: ${pending.toLocaleString("en-IN", { maximumFractionDigits: 2 })} overtime hour(s) are waiting for a manager's approval and are not paid in this run. Recalculate after they are approved.`,
      });
    }
  }

  // Unconfirmed Days: the draft counts them as the attendance entry says, but the run cannot be
  // finalized until each one is confirmed. Listed here so the draft says so.
  {
    const { loadOpenUnconfirmedDays, formatIstDay } =
      await import("@/lib/worktime.server");
    const nameById = new Map<string, string>(
      employees.map((e) => [e.id as string, e.name as string]),
    );
    const open = await loadOpenUnconfirmedDays(
      db,
      employees.map((e) => e.id),
      run.period_start,
      run.period_end,
    );
    for (const day of open) {
      const name = nameById.get(day.employeeId) ?? "Employee";
      itemsRequiringAttention.push({
        kind: "unconfirmed_day",
        employeeId: day.employeeId,
        employeeName: name,
        date: day.date,
        message: `${name} did not log out on ${formatIstDay(day.date)}. The day is unconfirmed; confirm it in Approvals, then recalculate. The run cannot be finalized until then.`,
      });
    }
  }

  const rows = employees.map((employee) => {
    const serviceStart = currentServiceStartDate(employee);
    const start =
      serviceStart && serviceStart > run.period_start
        ? serviceStart
        : run.period_start;
    const effectiveEnd =
      employee.exit_date && employee.exit_date < run.period_end
        ? employee.exit_date
        : run.period_end;
    const countUntil = effectiveEnd < today ? effectiveEnd : today;
    const scopedDays = start > countUntil ? 0 : dayCount(start, countUntil);
    // Proration only applies to an employee whose scope within the
    // period is shorter than the period itself (a joiner/leaver) — never
    // to a full month just because it happens to be 28 or 29 days long.
    const fullPeriod =
      start === run.period_start && effectiveEnd === run.period_end;

    const employeeRule = ruleFor(snapshot, employee.team_id);
    const holidayDates = holidayDatesForEmployee(
      holidayRows,
      employee.location_id,
    );

    // Auto-apply company holidays (the employee's own calendar) and scheduled
    // week-offs within scopedDays when the day is not already marked.
    const markedDates = datesMarkedByEmployee.get(employee.id) ?? new Set();
    const employeeIsWeekOff = (d: string) =>
      isWeekOff(
        d,
        employeeRule.week_off_pattern,
        employeeRule.custom_week_off_days,
      );
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start,
      countUntil,
      markedDates,
      holidayDates,
      isWeekOff: employeeIsWeekOff,
    });
    const codes = [
      ...(byEmployee.get(employee.id) ?? []),
      ...calendar.implicitCodes,
    ];

    const prevDeductions = manualDeductionsByEmployee.get(employee.id);

    // Available balance per leave code. A code with no balance row falls back to the
    // rule's monthly allowance inside computePayslip.
    const empDatedAttendance = datedAttendanceForEmployee({
      employeeId: employee.id,
      entries: serviceEntries as any[],
      shortById,
      holidayDates,
      markedDates,
      periodDates,
      start,
      countUntil,
      isWeekOff: employeeIsWeekOff,
    });

    // This run's leave use is weighed from the dated slots (a half day counts 0.5).
    const leaveAvailableByCode = leaveAvailableForEmployee({
      pools: balanceByEmployee,
      employeeId: employee.id,
      codes,
      datedAttendance: empDatedAttendance,
      codeTreatmentMap,
      shortCodeById,
    });

    const workingDaysInPeriod = calendar.workingDaysInPeriod;
    // Rehired part way through. New joiners are left as they are until the owner decides; to
    // include them, make this `start > run.period_start`.
    const payWorkingDaysOnly =
      start > run.period_start &&
      (employee.service_start_date ?? "") > (employee.join_date ?? "");
    const workingDates = workingDatesInScope({
      periodDates,
      start,
      countUntil,
      holidayDates,
      isWeekOff: employeeIsWeekOff,
    });

    const empHistory = salaryHistoryByEmployee.get(employee.id);
    const salarySubPeriods = resolveSalarySubPeriods({
      periodStart: run.period_start,
      periodEnd: run.period_end,
      defaultBaseSalary: Number(employee.base_salary ?? 0),
      salaryHistory: empHistory,
    });

    const employeeTaxInput = taxInputs.byEmployee.get(employee.id);
    const employeeTax = employeeTaxInput?.resolved;
    // ESI coverage is fixed for the ESI Contribution Period from the contractual wage at its start
    // (or at joining, for someone who joined during it).
    const esiContractualWage = esiContractualWageFor({
      periodEnd: run.period_end,
      joinDate: serviceStart,
      defaultBaseSalary: Number(employee.base_salary ?? 0),
      salaryHistory: empHistory,
    });
    // Always a number (0 when nothing is approved), so computePayslip never falls back to
    // working overtime out of raw sessions.
    const approvedOtHours =
      runOvertime.approvedHoursByEmployee.get(employee.id) ?? 0;
    // Only this run's taxable claims: earlier runs' are already in the year-to-date gross
    // (loadRunTaxInputs), so adding them here would count them twice.
    const taxableClaimTotal = taxableClaims.thisRun.get(employee.id) ?? 0;
    const oneTimeSums = sumOneTimeLines(
      oneTime.byEmployee.get(employee.id) ?? [],
    );
    const breakdown = computePayslip({
      approvedCodes: codes,
      scopedDays,
      // One salary for the whole period: use the salary in force then (a future-dated revision
      // must not change an earlier month). Several sub-periods are prorated from salarySubPeriods.
      baseSalary:
        salarySubPeriods.length === 1 && salarySubPeriods[0]
          ? salarySubPeriods[0].baseSalary
          : Number(employee.base_salary ?? 0),
      rule: employeeRule,
      leaveAvailableByCode,
      isPfEligible: employee.is_pf_eligible,
      pfCapped: employee.pf_capped,
      isEsiEligible: employee.is_esi_eligible,
      esiContractualWage,
      monthlyTds: employeeTax?.monthlyTds ?? 0,
      ...(employeeTax?.taxProfile
        ? {
            taxProfile: {
              ...employeeTax.taxProfile,
              // Taxable reimbursement claims (0136) are taxable pay counted once, like one-time
              // credits: added to the year's income, never to the monthly gross that the
              // projection multiplies by the months left. Claims paid by earlier runs this
              // financial year are already in ytdGross (loadRunTaxInputs).
              ...(taxableClaimTotal > 0
                ? {
                    ytdGross: round2(
                      Number(employeeTax.taxProfile.ytdGross ?? 0) +
                        taxableClaimTotal,
                    ),
                  }
                : {}),
              // Section 16(iii): PT already deducted this financial year (old regime only).
              ytdPt: Number(employeeTaxInput?.ytd?.pt ?? 0),
              // Section 80CCD(2) employer NPS (0 until a salary field feeds it).
              employerNpsMonthly: employerNpsMonthlyFor(employee),
            },
          }
        : {}),
      manualDeductions: prevDeductions,
      codeTreatmentMap,
      fullPeriod,
      calendarDaysInPeriod: periodDates.length,
      workingDaysInPeriod,
      salarySubPeriods,
      datedAttendance: empDatedAttendance,
      scopedPeriod: { start, end: countUntil },
      workingDates,
      payWorkingDaysOnly,
      approvedOtHours,
      periodMonth,
      periodYear,
      gender: employee.gender ?? null,
      oneTimeCredits: oneTimeSums.credits,
      oneTimeDeductions: oneTimeSums.deductions,
      workLocation: employee.location_id
        ? { state: stateByLocation.get(employee.location_id) ?? null }
        : null,
      periodStart: run.period_start,
      periodEnd: run.period_end,
    });

    // Warning only (never blocks): PF is off, but basic pay is at or under the statutory PF wage
    // ceiling for this period, where PF membership is usually compulsory.
    if (!employee.is_pf_eligible) {
      const monthlyBasic = round2(
        (Number(employee.base_salary ?? 0) *
          (Number(employeeRule.basic_percentage) || 50)) /
          100,
      );
      if (
        monthlyBasic > 0 &&
        pfCoverageMandatory({
          monthlyPfWage: monthlyBasic,
          periodStart: run.period_start,
          periodEnd: run.period_end,
        })
      ) {
        itemsRequiringAttention.push({
          kind: "pf_coverage_check",
          employeeId: employee.id,
          employeeName: employee.name,
          message: `${employee.name}: PF is off, but monthly basic of ₹${monthlyBasic.toLocaleString("en-IN", { maximumFractionDigits: 2 })} is within the PF wage ceiling of ₹${epfWageCeilingFor(run.period_start, run.period_end).toLocaleString("en-IN", { maximumFractionDigits: 2 })}.`,
        });
      }
    }

    if (breakdown.absent_every_working_day) {
      itemsRequiringAttention.push({
        kind: "absent_no_pay",
        employeeId: employee.id,
        employeeName: employee.name,
        message: noSalaryMessage(
          employee.name,
          serviceEntries.filter(
            (e) =>
              e.employee_id === employee.id &&
              e.date >= start &&
              e.date <= countUntil,
          ),
        ),
      });
    }

    if (breakdown.deductions_not_taken) {
      const labels = {
        pf: "PF",
        esi: "ESI",
        pt: "Professional Tax",
        tds: "TDS",
        other: "Other deductions",
      } as const;
      const list = (Object.keys(labels) as (keyof typeof labels)[])
        .filter((key) => breakdown.deductions_not_taken![key] > 0)
        .map(
          (key) =>
            `${labels[key]} ₹${breakdown.deductions_not_taken![key].toLocaleString("en-IN", { maximumFractionDigits: 2 })}`,
        )
        .join(", ");
      itemsRequiringAttention.push({
        kind: "low_pay_deductions",
        employeeId: employee.id,
        employeeName: employee.name,
        message: `${employee.name}: not taken this month: ${list}.`,
      });
    }

    if (breakdown.pt_needs_fixing_reason) {
      itemsRequiringAttention.push({
        kind: "pt_needs_fixing",
        employeeId: employee.id,
        employeeName: employee.name,
        message: `${employee.name}: ${breakdown.pt_needs_fixing_reason}`,
      });
    }

    // Net pay = gross + one-time credits - one-time deductions - statutory/other deductions
    // + reimbursements. Without lines both one-time terms are 0, so this is the old formula.
    const oneTimeNet = round2(
      (breakdown.one_time_credits ?? 0) - (breakdown.one_time_deductions ?? 0),
    );
    const unrecovered = breakdown.one_time_deductions_unrecovered ?? 0;
    if (unrecovered > 0) {
      itemsRequiringAttention.push({
        kind: "one_time_deduction_unrecovered",
        employeeId: employee.id,
        employeeName: employee.name,
        message: `${employee.name}: one-time recoveries are ₹${unrecovered.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} more than the pay left this month. Reduce or remove them, then recalculate. The run cannot be finalized until then.`,
      });
    }

    return {
      payroll_run_id: run.id,
      employee_id: employee.id,
      employee_name: employee.name,
      period_start: run.period_start,
      period_end: run.period_end,
      present_days: breakdown.present_days,
      paid_holidays: breakdown.paid_holidays,
      week_offs: breakdown.week_offs,
      on_duty_wfh_days: breakdown.on_duty_wfh_days,
      comp_off_days: breakdown.comp_off_days,
      casual_leave_days: breakdown.casual_leave_days,
      late_arrivals: breakdown.late_arrivals,
      loss_of_pay_days: breakdown.loss_of_pay_days,
      payable_days: breakdown.payable_days,
      base_salary: breakdown.base_salary,
      gross_pay: breakdown.gross_pay,
      basic_wage: breakdown.basic_wage,
      hra: breakdown.hra,
      special_allowance: breakdown.special_allowance,
      overtime_hours: breakdown.overtime_hours,
      overtime_allowance: breakdown.overtime_allowance,
      pan: employee.pan ?? null,
      uan: employee.uan ?? null,
      esi_number: employee.esi_number ?? null,
      deduction_pf: breakdown.deduction_pf,
      deduction_esi: breakdown.deduction_esi,
      deduction_pt: breakdown.deduction_pt,
      deduction_tds: breakdown.deduction_tds,
      deduction_other: breakdown.deduction_other,
      total_deductions: breakdown.total_deductions,
      deductions: breakdown.total_deductions,
      reimbursements:
        reimbursementInputs.byEmployee.get(employee.id)?.total ?? 0,
      // Each item carries `taxable` so the payslip can list taxable claims separately.
      reimbursement_items: (
        reimbursementInputs.byEmployee.get(employee.id)?.items ?? []
      ).map((item: any) => ({
        ...item,
        taxable: taxableClaims.taxableIds.has(String(item.claim_id)),
      })),
      net_pay: netPayWithReimbursements(
        oneTimeNet === 0
          ? breakdown.gross_pay
          : round2(breakdown.gross_pay + oneTimeNet),
        breakdown.total_deductions,
        reimbursementInputs.byEmployee.get(employee.id)?.total ?? 0,
      ),
      pdf_url: null,
      // Carry the override marker forward so the *next*
      // recalculation still knows which fields are HR-owned vs. derived.
      manual_deductions:
        (prevDeductions && Object.keys(prevDeductions).length > 0) ||
        (breakdown.sub_periods && breakdown.sub_periods.length > 1)
          ? {
              ...(prevDeductions && Object.keys(prevDeductions).length > 0
                ? {
                    ...Object.fromEntries(
                      Object.keys(prevDeductions)
                        .filter(
                          (k) =>
                            k !== "itemized_deductions" && k !== "sub_periods",
                        )
                        .map((k) => [k, true]),
                    ),
                    requested: Object.fromEntries(
                      Object.entries(prevDeductions).filter(
                        ([, v]) => typeof v === "number",
                      ),
                    ),
                    ...(Array.isArray(prevDeductions.itemized_deductions)
                      ? {
                          itemized_deductions:
                            prevDeductions.itemized_deductions,
                        }
                      : {}),
                  }
                : {}),
              ...(breakdown.sub_periods && breakdown.sub_periods.length > 1
                ? { sub_periods: breakdown.sub_periods }
                : {}),
            }
          : null,
    };
  });

  const inputHash = await computeInputFingerprint(
    entries,
    employees,
    holidayFingerprintEntries(holidayRows),
    (codes ?? []) as any[],
    (leaveRuleRowsForFingerprint ?? []) as any[],
    // Approved overtime is part of the inputs: an approval after calculation marks the run stale.
    withOvertimeFingerprint(
      withOneTimeFingerprint(taxInputs.fingerprint, oneTime.fingerprint),
      runOvertime.fingerprint,
    ),
    (salaryHistoryRows ?? []) as any[],
  );

  // Replace the previous run's payslips with this one's in a single
  // upsert keyed on (payroll_run_id, employee_id) rather than delete-then
  // insert, so a failed write can't wipe a run that already had payslips
  // (and any employee dropped from scope since the last calculation is
  // explicitly removed rather than left stale).
  const inScope = new Set(empIds);
  const { error: deleteStaleError } = await inChunks(
    previous
      .map((p) => p.employee_id as string)
      .filter((id) => !inScope.has(id)),
    (ids) =>
      db
        .from("payslips")
        .delete()
        .eq("payroll_run_id", run.id)
        .neq("disbursement_channel", "off_cycle_settlement")
        .in("employee_id", ids),
  );
  if (deleteStaleError)
    throw dbError(deleteStaleError, "Could not delete payslips.");

  const { error } = await db
    .from("payslips")
    .upsert(rows as any, { onConflict: "payroll_run_id,employee_id" });
  if (error) throw dbError(error, "Could not save payslips.");

  // Only now — after the payslips are durably written — mark the run as calculated.
  const { error: markError } = await db
    .from("payroll_runs")
    .update({
      calculated_at: new Date().toISOString(),
      input_hash: inputHash,
      items_requiring_attention: itemsRequiringAttention as any,
    })
    .eq("id", run.id);
  if (markError) throw dbError(markError, "Could not update payroll runs.");

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: context.userId,
      action: "calculate_payroll_run",
      entityType: "payroll_runs",
      entityId: run.id,
      metadata: {
        runId: run.id,
        periodStart: run.period_start,
        periodEnd: run.period_end,
        payslipCount: rows.length,
        itemsRequiringAttention: itemsRequiringAttention.length,
        missingTaxDeclarations: taxInputs.missingDeclaration.length,
        oneTimeLines: oneTime.lines.length,
      },
    },
    { critical: true },
  );

  return {
    ok: true as const,
    count: rows.length,
    itemsRequiringAttention,
  };
}

export const STALE_PAYSLIP_MESSAGE =
  "This payslip was changed by someone else. Reload it and try again.";
export const SAVE_DEDUCTION_FAILED_MESSAGE =
  "Could not save the deduction. Try again.";
export const YTD_REBUILD_WARNING =
  "Payroll was finalized, but year-to-date totals could not be updated. Rebuild them before the next calculation.";
export const PDF_LINK_WARNING =
  "Payslips were published, but some PDF links could not be saved. Ask an admin to check the payslip downloads.";

/**
 * Updates a payslip only while the stored deduction and total values still equal the
 * values the caller read. A row that changed in between matches nothing and is refused.
 */
export async function updatePayslipDeductionCas(
  db: AdminClient,
  payslipId: string,
  stored: Record<string, unknown>,
  values: Record<string, unknown>,
): Promise<void> {
  let query: any = db
    .from("payslips")
    .update(values as any)
    .eq("id", payslipId);
  for (const [column, value] of Object.entries(stored)) {
    query =
      value === null || value === undefined
        ? query.is(column, null)
        : query.eq(column, value);
  }
  const { data, error } = await query.select("id");
  if (error) throw new Error(SAVE_DEDUCTION_FAILED_MESSAGE);
  if (!data || data.length === 0) throw new Error(STALE_PAYSLIP_MESSAGE);
}

export type StagedPayslipPdf = { id: string; path: string };

/**
 * PDFs are uploaded first (staged), the publish RPC runs next, and pdf_url is written
 * only after the RPC succeeds. If staging or the RPC fails, every object uploaded so far is
 * removed and the error is rethrown. A failed cleanup is logged and does not hide that error.
 */
export async function publishStagedPdfs(io: {
  uploadAll: (uploaded: StagedPayslipPdf[]) => Promise<void>;
  commit: () => Promise<void>;
  setPdfUrl: (item: StagedPayslipPdf) => Promise<{ error: unknown }>;
  removeObjects: (paths: string[]) => Promise<unknown>;
}): Promise<{ count: number; pdfLinkWarning: string | null }> {
  const uploaded: StagedPayslipPdf[] = [];
  try {
    await io.uploadAll(uploaded);
    await io.commit();
  } catch (e) {
    if (uploaded.length > 0) {
      try {
        await io.removeObjects(uploaded.map((item) => item.path));
      } catch (cleanupError) {
        console.error("Could not remove staged payslip PDFs:", cleanupError);
      }
    }
    throw e;
  }

  let linkFailures = 0;
  for (let i = 0; i < uploaded.length; i += 15) {
    const chunk = uploaded.slice(i, i + 15);
    const results = await Promise.all(
      chunk.map(async (item) => {
        try {
          const { error } = await io.setPdfUrl(item);
          return !error;
        } catch {
          return false;
        }
      }),
    );
    linkFailures += results.filter((ok) => !ok).length;
  }
  return {
    count: uploaded.length,
    pdfLinkWarning: linkFailures > 0 ? PDF_LINK_WARNING : null,
  };
}

/**
 * The YTD rebuild runs after the finalize has committed, so its failure cannot undo
 * the finalize. The raw reason goes to the audit row; the caller gets a fixed warning.
 */
export async function runYtdRebuild(rebuild: () => Promise<number>): Promise<{
  ytdRowsUpdated: number;
  ytdError: string | null;
  ytdWarning: string | null;
}> {
  try {
    return {
      ytdRowsUpdated: await rebuild(),
      ytdError: null,
      ytdWarning: null,
    };
  } catch (e) {
    return {
      ytdRowsUpdated: 0,
      ytdError:
        e instanceof Error
          ? e.message
          : "Could not update year-to-date totals.",
      ytdWarning: YTD_REBUILD_WARNING,
    };
  }
}

export async function setPayslipDeductionCore(
  data: {
    payslipId: string;
    deductions?: number | undefined;
    pf?: number | undefined;
    esi?: number | undefined;
    pt?: number | undefined;
    tds?: number | undefined;
    other?: number | undefined;
    itemizedDeductions?:
      Array<{ id: string; name: string; amount: number }> | undefined;
  },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const { data: payslip, error: payslipErr } = await db
    .from("payslips")
    .select("*")
    .eq("id", data.payslipId)
    .maybeSingle();
  if (payslipErr) throw dbError(payslipErr, "Could not load the payslip.");
  if (!payslip) throw new Error("Payslip not found.");
  const run = await loadRun(db, (payslip as any).payroll_run_id);
  assertPayrollRunAction(run, "set_deduction");

  const pf =
    data.pf !== undefined
      ? data.pf
      : Number((payslip as any).deduction_pf ?? 0);
  const esi =
    data.esi !== undefined
      ? data.esi
      : Number((payslip as any).deduction_esi ?? 0);
  const pt =
    data.pt !== undefined
      ? data.pt
      : Number((payslip as any).deduction_pt ?? 0);
  const tds =
    data.tds !== undefined
      ? data.tds
      : Number((payslip as any).deduction_tds ?? 0);
  let other =
    data.other !== undefined
      ? data.other
      : Number((payslip as any).deduction_other ?? 0);

  if (data.itemizedDeductions !== undefined) {
    const itemizedSum = data.itemizedDeductions.reduce(
      (sum, item) => sum + item.amount,
      0,
    );
    if (data.other === undefined) {
      other = round2(itemizedSum);
    }
  } else if (
    data.deductions !== undefined &&
    data.pf === undefined &&
    data.esi === undefined &&
    data.pt === undefined &&
    data.tds === undefined &&
    data.other === undefined
  ) {
    const standardSum = round2(pf + esi + pt + tds);
    if (data.deductions < standardSum) {
      throw new Error(
        `The total cannot be less than the ${formatInr(standardSum)} of PF, ESI, Professional Tax and TDS already on this payslip.`,
      );
    }
    other = round2(data.deductions - standardSum);
  }

  const total = round2(pf + esi + pt + tds + other);
  const gross = Number((payslip as any).gross_pay ?? 0);
  // One-Time Earnings (migration 0122): this employee's credits and deduction lines in the run.
  // Before 0122, or with no lines, both are 0 and the checks below are exactly the old ones.
  const { loadRunOneTimeLines, supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const runLines = await loadRunOneTimeLines(
    supabaseOneTimeLineStore(db),
    run.id,
  );
  const oneTime = sumOneTimeLines(
    runLines.byEmployee.get((payslip as any).employee_id) ?? [],
  );
  const payAvailable = round2(gross + oneTime.credits - oneTime.deductions);
  // Total deductions may not exceed gross — net pay must never go
  // negative. (A recovery amount owed beyond gross belongs on an F&F
  // Recovery Demand Notice, not a running payslip.)
  if (total > payAvailable) {
    throw new Error(
      oneTime.credits === 0 && oneTime.deductions === 0
        ? `Total deductions (${total}) cannot exceed gross pay (${gross}).`
        : `Total deductions (${total}) cannot exceed gross pay plus one-time credits minus one-time recoveries (${payAvailable}).`,
    );
  }
  // Reimbursements are paid on top and never reduce or change gross or the deductions.
  const net = netPayWithReimbursements(
    payAvailable,
    total,
    Number((payslip as any).reimbursements ?? 0),
  );

  // Remember which fields HR explicitly set so the next
  // recalculation keeps only those, not every deduction verbatim.
  const marker: Record<string, any> = {
    ...(((payslip as any).manual_deductions as Record<string, any> | null) ??
      {}),
  };
  if (data.pf !== undefined) marker["pf"] = true;
  if (data.esi !== undefined) marker["esi"] = true;
  if (data.pt !== undefined) marker["pt"] = true;
  if (data.tds !== undefined) marker["tds"] = true;
  if (data.itemizedDeductions !== undefined) {
    marker["itemized_deductions"] = data.itemizedDeductions;
    marker["other"] = true;
  } else if (
    data.other !== undefined ||
    (data.deductions !== undefined &&
      data.pf === undefined &&
      data.esi === undefined &&
      data.pt === undefined &&
      data.tds === undefined)
  ) {
    marker["other"] = true;
  }

  const requested: Record<string, number> = { ...marker["requested"] };
  if (data.pf !== undefined) requested["pf"] = pf;
  if (data.esi !== undefined) requested["esi"] = esi;
  if (data.pt !== undefined) requested["pt"] = pt;
  if (data.tds !== undefined) requested["tds"] = tds;
  if (
    marker["other"] &&
    (data.itemizedDeductions ?? data.other ?? data.deductions) !== undefined
  )
    requested["other"] = other;
  if (Object.keys(requested).length > 0) marker["requested"] = requested;

  // The write only lands if the stored deduction and total values are still the ones
  // read above, so a concurrent HR edit is refused instead of silently overwritten.
  await updatePayslipDeductionCas(
    db,
    data.payslipId,
    {
      deduction_pf: (payslip as any).deduction_pf,
      deduction_esi: (payslip as any).deduction_esi,
      deduction_pt: (payslip as any).deduction_pt,
      deduction_tds: (payslip as any).deduction_tds,
      deduction_other: (payslip as any).deduction_other,
      total_deductions: (payslip as any).total_deductions,
    },
    {
      deduction_pf: pf,
      deduction_esi: esi,
      deduction_pt: pt,
      deduction_tds: tds,
      deduction_other: other,
      total_deductions: total,
      deductions: total,
      net_pay: net,
      manual_deductions: Object.keys(marker).length > 0 ? marker : null,
    },
  );
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId: context.userId,
    action: "set_payslip_deduction",
    entityType: "payslips",
    entityId: data.payslipId,
    metadata: {
      payslipId: data.payslipId,
      before: {
        pf: Number((payslip as any).deduction_pf ?? 0),
        esi: Number((payslip as any).deduction_esi ?? 0),
        pt: Number((payslip as any).deduction_pt ?? 0),
        tds: Number((payslip as any).deduction_tds ?? 0),
        other: Number((payslip as any).deduction_other ?? 0),
      },
      after: { pf, esi, pt, tds, other, total, net },
    },
  });
  return { ok: true as const };
}

export async function finalizePayrollRunCore(
  data: { runId: string },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertPayrollRunAction(run, "finalize");
  await assertNoPayPeriodConflicts(db, run.id);
  assertPayrollRunCalculated(run);

  // The running month may never be finalized/published — it
  // permanently underpays once the month is still in progress.
  const { getTodayInIst } = await import("@/lib/timezone");
  const today = getTodayInIst();
  if (run.period_end >= today) {
    throw new Error(
      "This period hasn't ended yet. You can finalize it once the month is over.",
    );
  }

  const { count, error: countErr } = await db
    .from("payslips")
    .select("id", { count: "exact", head: true })
    .eq("payroll_run_id", run.id);
  if (countErr) throw dbError(countErr, "Could not load the payslips.");
  if (!count) throw new Error("Calculate the run before finalizing it.");

  // Correction window (migration 0134): an override on the draft period marked it stale.
  const recalcProblem = needsRecalcFinalizeError(run);
  if (recalcProblem) throw new Error(recalcProblem);

  const employees = await scopeEmployees(
    db,
    run.team_id,
    run.period_start,
    run.period_end,
  );
  if (employees.length > 0) {
    // Unconfirmed Days: nobody has said yet how these days count, so nothing is finalized.
    const { loadOpenUnconfirmedDays, unconfirmedDaysFinalizeError } =
      await import("@/lib/worktime.server");
    const openDays = await loadOpenUnconfirmedDays(
      db,
      employees.map((e) => e.id),
      run.period_start,
      run.period_end,
    );
    const nameById = new Map<string, string>(
      employees.map((e) => [e.id as string, e.name as string]),
    );
    const unconfirmedProblem = unconfirmedDaysFinalizeError(
      openDays.map((d) => ({
        employeeName: nameById.get(d.employeeId) ?? "Employee",
        date: d.date,
      })),
    );
    if (unconfirmedProblem) throw new Error(unconfirmedProblem);

    const { waitingCancellations, waitingCancellationsError } =
      await import("@/lib/blockers.server");
    const cancellationProblem = waitingCancellationsError(
      await waitingCancellations(
        db,
        employees.map((e) => e.id),
        run.period_start,
        run.period_end,
      ),
      nameById,
    );
    if (cancellationProblem) throw new Error(cancellationProblem);

    const { noAttendanceHolds, noAttendanceError } =
      await import("@/lib/blockers.server");
    const attendanceProblem = noAttendanceError(
      await noAttendanceHolds(db, run, employees),
    );
    if (attendanceProblem) throw new Error(attendanceProblem);

    const { data: modifiedAttendance, error: modifiedErr } = await inChunks(
      employees.map((e) => e.id),
      (ids) =>
        db
          .from("attendance_entries")
          .select("id")
          .in("employee_id", ids)
          .gte("date", run.period_start)
          .lte("date", run.period_end)
          .gt("updated_at", run.calculated_at)
          .limit(1),
    );
    if (modifiedErr)
      throw dbError(modifiedErr, "Could not load the attendance entries.");

    if (modifiedAttendance && modifiedAttendance.length > 0) {
      throw new Error(
        "Attendance was modified after payroll was calculated. Please recalculate before finalizing.",
      );
    }

    // Catches what the updated_at check above cannot — a deleted
    // attendance row, a changed salary/statutory flag, a join/exit-date
    // edit, or a holiday-calendar change since calculation.
    const { fetchAll } = await import("@/lib/fetch-all.server");
    const empIds = employees.map((e) => e.id);
    const currentEntries = await collectInChunks(empIds, (ids) =>
      fetchAll<{
        employee_id: string;
        date: string;
        code_id: string;
        approval_state: string;
        updated_at: string;
      }>((from, to) =>
        db
          .from("attendance_entries")
          .select("employee_id, date, code_id, approval_state, updated_at")
          .in("employee_id", ids)
          .gte("date", run.period_start)
          .lte("date", run.period_end)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    );
    const { data: currentHolidays, error: holidaysErr } = await db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", run.period_start)
      .lte("date", run.period_end);
    if (holidaysErr)
      throw dbError(holidaysErr, "Could not load the company holidays.");
    // Re-read the same two tables the calculate-time fingerprint
    // hashed — a Codes-screen treatment edit or a Leave-Rules edit made
    // after calculation must block finalize exactly like a deleted
    // attendance row or a salary change does.
    const [
      { data: currentCodes, error: codesErr },
      { data: currentLeaveRules, error: leaveRulesErr },
    ] = await Promise.all([
      db
        .from("attendance_codes")
        .select("id, short_code, payroll_treatment, day_weight"),
      db
        .from("leave_rules")
        .select(
          "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
        ),
    ]);
    if (codesErr)
      throw dbError(codesErr, "Could not load the attendance codes.");
    if (leaveRulesErr)
      throw dbError(leaveRulesErr, "Could not load the leave rules.");
    const currentSalaryHistory = await collectInChunks(empIds, (ids) =>
      fetchAll<{
        id: string;
        employee_id: string;
        base_salary: number;
        effective_from: string;
        effective_to: string | null;
      }>((from, to) =>
        db
          .from("employee_salary_history")
          .select("id, employee_id, base_salary, effective_from, effective_to")
          .in("employee_id", ids)
          .order("effective_from", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
    );
    // One-Time Earnings: read only here (finalize never claims a pending adjustment).
    const {
      describeShortfalls,
      loadRunOneTimeLines,
      oneTimeShortfalls,
      supabaseOneTimeLineStore,
      withOneTimeFingerprint,
    } = await import("@/lib/payroll-lines.server");
    const runLines = await loadRunOneTimeLines(
      supabaseOneTimeLineStore(db),
      run.id,
    );
    const {
      pendingOvertimeFinalizeError,
      runOvertimeAtFinalize,
      withOvertimeFingerprint,
    } = await import("@/lib/overtime-approval.server");
    const overtimeAtFinalize = await runOvertimeAtFinalize(
      db,
      employees.map((e: any) => e.id as string),
      run.period_start,
      run.period_end,
    );
    const overtimeProblem = pendingOvertimeFinalizeError(
      overtimeAtFinalize.pendingDays,
    );
    if (overtimeProblem) throw new Error(overtimeProblem);
    const currentHash = await computeInputFingerprint(
      currentEntries,
      employees,
      holidayFingerprintEntries((currentHolidays ?? []) as any[]),
      (currentCodes ?? []) as any[],
      (currentLeaveRules ?? []) as any[],
      withOvertimeFingerprint(
        withOneTimeFingerprint(
          (
            await (
              await import("@/lib/tax-payroll.server")
            ).loadRunTaxInputs(db, run, employees)
          ).fingerprint,
          runLines.fingerprint,
        ),
        overtimeAtFinalize.fingerprint,
      ),
      (currentSalaryHistory ?? []) as any[],
    );
    if (run.input_hash && currentHash !== run.input_hash) {
      throw new Error(
        "Attendance, salary, code treatment, leave rules, one-time lines, approved overtime or holiday data changed since payroll was calculated. Please recalculate before finalizing.",
      );
    }
    if (runLines.lines.length > 0) {
      const slips = await fetchAll<any>((from, to) =>
        db
          .from("payslips")
          .select(
            "employee_id, employee_name, gross_pay, total_deductions, deductions, reimbursements, net_pay",
          )
          .eq("payroll_run_id", run.id)
          .order("id", { ascending: true })
          .range(from, to),
      );
      const withSlip = new Set(
        ((slips ?? []) as any[]).map((s) => s.employee_id as string),
      );
      if ([...runLines.byEmployee.keys()].some((id) => !withSlip.has(id))) {
        throw new Error(
          "Some one-time lines belong to employees who are no longer in this run. Remove those lines, then finalize.",
        );
      }
      const shortfalls = oneTimeShortfalls(
        (slips ?? []) as any[],
        runLines.byEmployee,
      );
      if (shortfalls.length > 0)
        throw new Error(describeShortfalls(shortfalls));
    }
  }

  // The RPC runs as the signed-in user so the database records prepared_by_user_id = auth.uid().
  const { error } = await context.supabase.rpc("finalize_payroll_run", {
    _run_id: run.id,
  });
  if (error) {
    // The run stopped being a draft (finalized or deleted) after it was read above.
    if (/only a draft run/i.test(error.message))
      throw new Error(
        "This payroll run was changed by someone else. Reload the page and try again.",
      );
    throw dbError(
      error,
      "Could not finalize the payroll run. Reload the page and try again.",
    );
  }

  // The finalize above marked the run's claims paid in the same transaction (and wrote
  // their audit rows); only the notifications are sent here.
  try {
    const { notifyClaimsPaid } = await import("@/lib/reimbursements.server");
    await notifyClaimsPaid(db, run.id);
  } catch (e) {
    console.error("Could not notify paid reimbursements:", e);
  }

  // Store the year-to-date totals, rebuilt from the finalized payslips so a retry cannot
  // double count. Calculation reads the payslips directly, so a failure here leaves tax correct
  // and is recorded in the audit row instead of undoing a finalize that already happened.
  const { ytdRowsUpdated, ytdError, ytdWarning } = await runYtdRebuild(
    async () => {
      const { rebuildYtdAccumulators } =
        await import("@/lib/tax-payroll.server");
      return rebuildYtdAccumulators(
        db,
        run,
        employees.map((e) => e.id),
      );
    },
  );

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: context.userId,
      action: "finalize_payroll_run",
      entityType: "payroll_runs",
      entityId: run.id,
      metadata: {
        runId: run.id,
        periodStart: run.period_start,
        periodEnd: run.period_end,
        ytdRowsUpdated,
        ytdError,
      },
    },
    { critical: true },
  );
  return { ok: true as const, ytdWarning };
}

export const BANK_SHEET_DELETE_MESSAGE =
  "This run cannot be deleted because its bank sheet was downloaded. Recalculate it instead.";

/** True when the database has no such function yet (its migration has not been applied). */
function isMissingDbFunction(error: { code?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883";
}

/**
 * Removes a draft run whole, in one database transaction (migration 0158). Before 0158 it is done
 * in separate calls, so everything that could refuse the last one is dealt with first.
 */
async function removeDraftRun(
  db: AdminClient,
  runId: string,
): Promise<{ removed: number; released: number }> {
  const anyDb = db as any;
  const { data, error } = await anyDb.rpc("delete_payroll_run", {
    _run_id: runId,
  });
  if (!error) return data as { removed: number; released: number };
  if (/bank sheet was downloaded/.test(error.message ?? ""))
    throw new Error(BANK_SHEET_DELETE_MESSAGE);
  if (!isMissingDbFunction(error))
    throw dbError(error, "Could not delete payroll runs.");

  const { data: batches, error: batchErr } = await anyDb
    .from("payment_batches")
    .select("id")
    .eq("payroll_run_id", runId)
    .limit(1);
  // The table is missing before 0121: no batch can exist.
  if (batchErr && !["42P01", "PGRST205"].includes(batchErr.code))
    throw dbError(batchErr, "Could not check for a bank sheet download.");
  if (batches?.length) throw new Error(BANK_SHEET_DELETE_MESSAGE);

  // Year-to-date totals rebuilt at finalize still point at a reopened run.
  const { error: ytdErr } = await anyDb
    .from("payroll_ytd_accumulators")
    .update({ last_payroll_run_id: null })
    .eq("last_payroll_run_id", runId);
  if (ytdErr && !["42P01", "PGRST205"].includes(ytdErr.code))
    throw dbError(ytdErr, "Could not update the year-to-date totals.");

  // One-Time Earnings (migration 0122): remove the lines added to this draft and put the
  // Payroll Adjustments it had picked up back to pending for the next run. No-op before 0122.
  const { releaseRunOneTimeLines, supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const oneTime = await releaseRunOneTimeLines(
    supabaseOneTimeLineStore(db),
    runId,
  );

  const { error: ovErr } = await db
    .from("payroll_run_overrides")
    .delete()
    .eq("payroll_run_id", runId);
  if (ovErr) throw dbError(ovErr, "Could not delete payroll run overrides.");

  const { error: psErr } = await db
    .from("payslips")
    .delete()
    .eq("payroll_run_id", runId);
  if (psErr) throw dbError(psErr, "Could not delete payslips.");

  const { error: runErr } = await db
    .from("payroll_runs")
    .delete()
    .eq("id", runId);
  if (runErr) throw dbError(runErr, "Could not delete payroll runs.");

  return oneTime;
}

export async function deletePayrollRunCore(
  data: { runId: string },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertPayrollRunAction(run, "delete");

  const oneTimeReleased = await removeDraftRun(db, run.id);

  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId: context.userId,
    action: "delete_payroll_run",
    entityType: "payroll_runs",
    entityId: run.id,
    metadata: {
      periodStart: run.period_start,
      periodEnd: run.period_end,
      oneTimeLinesRemoved: oneTimeReleased.removed,
      payrollAdjustmentsReleased: oneTimeReleased.released,
    },
  });

  return { ok: true as const, runId: run.id };
}

/** Splits text into lines of at most `width` characters at spaces (the PDF writer does not wrap). */
function wrapPdfText(text: string, width: number): string[] {
  const words = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ");
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    if (!word) continue;
    for (let i = 0; i < word.length; i += width) {
      const piece = word.slice(i, i + width);
      if (!current) current = piece;
      else if (current.length + 1 + piece.length <= width)
        current += ` ${piece}`;
      else {
        out.push(current);
        current = piece;
      }
    }
  }
  if (current) out.push(current);
  return out;
}

export async function renderPayslipPdf(
  payslip: any,
  teamName: string | null,
  companyProfile?: any,
  rule?: any,
  /** This employee's One-Time Earning lines in the run (migration 0122). */
  oneTimeLines?: readonly {
    kind: string;
    direction: string;
    amount: number;
    reason: string;
  }[],
) {
  const { buildPdf, loadLogoBytes } = await import("@/lib/pdf.server");
  const { formatMoney, PAYSLIP_DAY_COLUMNS, payslipSettlementLines } =
    await import("@/lib/payroll");
  const period = `${payslip.period_start} to ${payslip.period_end}`;

  const lines: any[] = [];
  const logo = await loadLogoBytes(
    companyProfile?.logo_pdf_url || companyProfile?.logo_url,
  );
  if (logo) {
    lines.push({
      kind: "image",
      jpegBytes: logo.bytes,
      width: logo.width,
      height: logo.height,
    });
    lines.push({ kind: "gap", height: 4 });
  }

  lines.push({
    kind: "text",
    text: companyProfile?.legal_name || "Company Name",
    size: 16,
    bold: true,
  });

  const addressParts = [
    companyProfile?.address_line1,
    companyProfile?.address_line2,
    companyProfile?.city,
    companyProfile?.state
      ? `${companyProfile.state} ${companyProfile.pincode ?? ""}`.trim()
      : companyProfile?.pincode,
  ].filter(Boolean);
  if (addressParts.length > 0) {
    lines.push({ kind: "text", text: addressParts.join(", "), size: 9 });
  }

  const regIds = [
    companyProfile?.cin ? `CIN: ${companyProfile.cin}` : null,
    companyProfile?.gstin ? `GSTIN: ${companyProfile.gstin}` : null,
    companyProfile?.pan ? `PAN: ${companyProfile.pan}` : null,
  ].filter(Boolean);
  if (regIds.length > 0) {
    lines.push({ kind: "text", text: regIds.join("  |  "), size: 8 });
  }

  lines.push({ kind: "gap", height: 4 });
  lines.push({
    kind: "text",
    text: companyProfile?.payslip_title || "PAYSLIP",
    size: 14,
    bold: true,
  });
  lines.push({ kind: "text", text: period, size: 10 });
  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: payslip.employee_name,
    size: 13,
    bold: true,
  });
  lines.push({
    kind: "text",
    text: `Team: ${teamName || "Not assigned"}`,
    size: 10,
  });

  if (payslip.pan || payslip.uan || payslip.esi_number) {
    const ids = [
      payslip.pan ? `PAN: ${payslip.pan}` : null,
      payslip.uan ? `UAN: ${payslip.uan}` : null,
      payslip.esi_number ? `ESI No: ${payslip.esi_number}` : null,
    ]
      .filter(Boolean)
      .join("  |  ");
    lines.push({ kind: "text", text: ids, size: 9 });
  }

  lines.push({ kind: "gap", height: 8 });
  lines.push({
    kind: "text",
    text: "Attendance breakdown",
    size: 11,
    bold: true,
  });

  for (const column of PAYSLIP_DAY_COLUMNS) {
    if (
      column.key === "late_arrivals" &&
      companyProfile?.show_late_arrivals === false
    )
      continue;
    if (
      column.key === "comp_off_days" &&
      companyProfile?.show_comp_off === false
    )
      continue;

    lines.push({
      kind: "text",
      text: `${column.label.padEnd(24, ".")} ${Number(payslip[column.key] ?? 0)}`,
      size: 10,
      indent: 8,
    });
  }

  lines.push({ kind: "rule" });
  lines.push({ kind: "text", text: "Earnings", size: 11, bold: true });
  const subPeriods = (payslip.manual_deductions as any)?.sub_periods;
  if (Array.isArray(subPeriods) && subPeriods.length > 1) {
    lines.push({
      kind: "text",
      text: `Base salary (Prorated)${" ".repeat(4)} ₹ ${formatMoney(Number(payslip.base_salary))}`,
      size: 10,
      indent: 8,
    });
    for (const sp of subPeriods) {
      const label = `${sp.startDate} to ${sp.endDate} (₹${formatMoney(Number(sp.baseSalary))} @ ₹${formatMoney(Number(sp.dailyRate))}/d)`;
      lines.push({
        kind: "text",
        text: `${label.padEnd(36, " ")} ₹ ${formatMoney(Number(sp.grossPay))}`,
        size: 9,
        indent: 16,
      });
    }
  } else {
    lines.push({
      kind: "text",
      text: `Base salary${" ".repeat(13)} ₹ ${formatMoney(Number(payslip.base_salary))}`,
      size: 10,
      indent: 8,
    });
  }
  lines.push({
    kind: "text",
    text: `Gross pay${" ".repeat(15)} ₹ ${formatMoney(Number(payslip.gross_pay))}`,
    size: 10,
    indent: 8,
  });
  // Separation slip (0127): settlement earnings and recoveries, shown only when non-zero.
  const settlement = payslipSettlementLines(payslip as any);
  if (settlement.leaveEncashment > 0) {
    lines.push({
      kind: "text",
      text: `Leave encashment${" ".repeat(8)} ₹ ${formatMoney(settlement.leaveEncashment)}`,
      size: 10,
      indent: 8,
    });
  }
  if (settlement.gratuity > 0) {
    lines.push({
      kind: "text",
      text: `Gratuity${" ".repeat(16)} ₹ ${formatMoney(settlement.gratuity)}`,
      size: 10,
      indent: 8,
    });
  }
  if (payslip.basic_wage !== null && payslip.basic_wage !== undefined) {
    lines.push({
      kind: "text",
      text: `Basic Wage${" ".repeat(14)} ₹ ${formatMoney(Number(payslip.basic_wage))}`,
      size: 10,
      indent: 8,
    });
    const hraRate = rule?.hra_percentage ?? 40;
    const hra = round2((Number(payslip.basic_wage) * hraRate) / 100);
    if (hra > 0) {
      lines.push({
        kind: "text",
        text: `HRA${" ".repeat(21)} ₹ ${formatMoney(hra)}`,
        size: 10,
        indent: 8,
      });
    }
    const otAllowance = round2(
      Number((payslip as any).overtime_allowance ?? 0),
    );
    if (otAllowance > 0) {
      const otHours = (payslip as any).overtime_hours;
      const hoursText =
        otHours !== undefined && otHours !== null && Number(otHours) > 0
          ? ` (${Number(otHours)} hrs)`
          : "";
      const label = `Overtime Allowance${hoursText}`;
      const padding = Math.max(1, 24 - label.length);
      lines.push({
        kind: "text",
        text: `${label}${" ".repeat(padding)} ₹ ${formatMoney(otAllowance)}`,
        size: 10,
        indent: 8,
      });
    }
    const specialAllowance =
      (payslip as any).special_allowance !== null &&
      (payslip as any).special_allowance !== undefined
        ? Number((payslip as any).special_allowance)
        : Math.max(
            0,
            round2(
              Number(payslip.gross_pay) -
                Number(payslip.basic_wage) -
                hra -
                otAllowance,
            ),
          );
    if (specialAllowance > 0) {
      lines.push({
        kind: "text",
        text: `Special Allowance${" ".repeat(7)} ₹ ${formatMoney(specialAllowance)}`,
        size: 10,
        indent: 8,
      });
    }
  }

  // Approved reimbursement claims are paid on top of gross pay. Claims from a taxable
  // Claim Category (0136, item tagged `taxable`) are listed apart: TDS was worked out on them.
  // Payslips without the tag (older runs, or before 0136) list every claim as non-taxable.
  const reimbursementItems = Array.isArray(payslip.reimbursement_items)
    ? (payslip.reimbursement_items as any[])
    : [];
  if (Number(payslip.reimbursements ?? 0) > 0) {
    const groups: { title: string; items: any[] }[] = [
      {
        title: "Reimbursements (non-taxable)",
        items: reimbursementItems.filter((i) => i?.taxable !== true),
      },
      {
        title: "Reimbursements (taxable, TDS applied)",
        items: reimbursementItems.filter((i) => i?.taxable === true),
      },
    ];
    for (const [index, group] of groups.entries()) {
      // An empty group is left out, except the plain heading for an old payslip with no items.
      if (
        group.items.length === 0 &&
        !(index === 0 && reimbursementItems.length === 0)
      )
        continue;
      lines.push({ kind: "gap", height: 4 });
      lines.push({
        kind: "text",
        text: group.title,
        size: 10,
        bold: true,
        indent: 8,
      });
      for (const item of group.items) {
        const label = `${item.category ?? "Claim"} ${item.expense_date ?? ""}`
          .trim()
          .padEnd(24, " ");
        lines.push({
          kind: "text",
          text: `${label} ₹ ${formatMoney(Number(item.amount))}`,
          size: 10,
          indent: 16,
        });
      }
    }
    lines.push({
      kind: "text",
      text: `Total reimbursements${" ".repeat(4)} ₹ ${formatMoney(Number(payslip.reimbursements))}`,
      size: 10,
      indent: 8,
      bold: true,
    });
  }

  // One-Time Earnings: taxable credits paid on top of gross (not PF/ESI/PT wages).
  const { ONE_TIME_KIND_LABELS } = await import("@/lib/payroll");
  const kindLabel = (kind: string) =>
    (ONE_TIME_KIND_LABELS as Record<string, string>)[kind] ?? kind;
  const oneTimeCredits = (oneTimeLines ?? []).filter(
    (l) => l.direction === "credit" && Number(l.amount) > 0,
  );
  const oneTimeDeductions = (oneTimeLines ?? []).filter(
    (l) => l.direction === "deduction" && Number(l.amount) > 0,
  );
  if (oneTimeCredits.length > 0) {
    lines.push({ kind: "gap", height: 4 });
    lines.push({
      kind: "text",
      text: "One-time earnings (taxable)",
      size: 10,
      bold: true,
      indent: 8,
    });
    for (const item of oneTimeCredits) {
      lines.push({
        kind: "text",
        text: `${kindLabel(item.kind).padEnd(24, " ")} ₹ ${formatMoney(Number(item.amount))}`,
        size: 10,
        indent: 16,
      });
      for (const part of wrapPdfText(item.reason, 90))
        lines.push({ kind: "text", text: part, size: 8, indent: 24 });
    }
  }

  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: "Statutory Deductions",
    size: 11,
    bold: true,
  });
  const isPreStatutory =
    (payslip as any).basic_wage === null ||
    (payslip as any).basic_wage === undefined;
  if (isPreStatutory) {
    lines.push({
      kind: "text",
      text: "Statutory components: N/A (Pre-statutory record)",
      size: 10,
      indent: 8,
    });
  } else {
    lines.push({
      kind: "text",
      text: `Provident Fund (PF)${" ".repeat(5)} ₹ ${formatMoney(Number(payslip.deduction_pf ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `ESI${" ".repeat(21)} ₹ ${formatMoney(Number(payslip.deduction_esi ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Professional Tax (PT)${" ".repeat(3)} ₹ ${formatMoney(Number(payslip.deduction_pt ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `TDS (Income Tax)${" ".repeat(8)} ₹ ${formatMoney(Number(payslip.deduction_tds ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  const itemizedList = (payslip.manual_deductions as any)?.itemized_deductions;
  if (Array.isArray(itemizedList) && itemizedList.length > 0) {
    for (const item of appliedItemizedDeductions(
      itemizedList,
      Number(payslip.deduction_other ?? 0),
    )) {
      if (Number(item.amount) > 0) {
        const itemLabel = String(item.name || "Deduction").padEnd(24, " ");
        lines.push({
          kind: "text",
          text: `${itemLabel} ₹ ${formatMoney(Number(item.amount))}`,
          size: 10,
          indent: 8,
        });
      }
    }
  } else if (Number(payslip.deduction_other ?? 0) > 0) {
    const otherLabel = (
      companyProfile?.other_deductions_label || "Other Deductions"
    ).padEnd(24, " ");
    lines.push({
      kind: "text",
      text: `${otherLabel} ₹ ${formatMoney(Number(payslip.deduction_other ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  if (settlement.noticeRecovery > 0) {
    lines.push({
      kind: "text",
      text: `Notice recovery${" ".repeat(9)} ₹ ${formatMoney(settlement.noticeRecovery)}`,
      size: 10,
      indent: 8,
    });
  }
  if (settlement.assetRecovery > 0) {
    lines.push({
      kind: "text",
      text: `Asset recovery${" ".repeat(10)} ₹ ${formatMoney(settlement.assetRecovery)}`,
      size: 10,
      indent: 8,
    });
  }
  lines.push({
    kind: "text",
    text: `Total Deductions${" ".repeat(8)} ₹ ${formatMoney(Number(payslip.total_deductions ?? payslip.deductions ?? 0))}`,
    size: 10,
    indent: 8,
    bold: true,
  });

  if (oneTimeDeductions.length > 0) {
    lines.push({ kind: "gap", height: 4 });
    lines.push({
      kind: "text",
      text: "One-time recoveries",
      size: 10,
      bold: true,
      indent: 8,
    });
    for (const item of oneTimeDeductions) {
      lines.push({
        kind: "text",
        text: `${kindLabel(item.kind).padEnd(24, " ")} ₹ ${formatMoney(Number(item.amount))}`,
        size: 10,
        indent: 16,
      });
      for (const part of wrapPdfText(item.reason, 90))
        lines.push({ kind: "text", text: part, size: 8, indent: 24 });
    }
  }

  lines.push({ kind: "gap", height: 6 });
  lines.push({
    kind: "text",
    text: `Net pay ₹ ${formatMoney(Number(payslip.net_pay))}`,
    size: 13,
    bold: true,
    indent: 8,
  });

  if (companyProfile?.signatory_name) {
    lines.push({ kind: "gap", height: 12 });
    lines.push({
      kind: "text",
      text: `Authorized Signatory: ${companyProfile.signatory_name} (${companyProfile.signatory_designation || "HR Operations"})`,
      size: 9,
    });
  }

  lines.push({ kind: "gap", height: 8 });
  lines.push({
    kind: "text",
    text:
      companyProfile?.payslip_disclaimer ||
      "Computer generated payslip. No signature required.",
    size: 8,
  });
  return buildPdf(lines);
}

/**
 * Owner Override (migration 0123): the designated payroll owner may publish a run
 * they prepared, with a written reason. The flag lives in payroll_owners and the database guard
 * checks it; these helpers only stop early with a clear message.
 */
export const SELF_PUBLISH_REFUSED =
  "The person who prepared this payroll run cannot publish it. A different HR or Admin user must confirm.";
export const OWNER_OVERRIDE_UNAVAILABLE =
  "Publishing as owner isn't switched on yet. Ask a different HR or Admin user to confirm this run.";
export const OWNER_OVERRIDE_NOT_OWNER =
  "Only the designated payroll owner can publish as owner. Ask an Admin to set the owner, or ask a different HR or Admin user to confirm.";
export const OWNER_OVERRIDE_NOT_SELF =
  "Publishing as owner is only for a run you prepared yourself. Use the normal Publish button.";
export const OWNER_OVERRIDE_REASON_SHORT =
  "Explain why no second approver can confirm this run (at least 10 characters).";
const OWNER_OVERRIDE_REFUSED =
  "The database refused to publish this run as owner. Check that you are still the payroll owner, then try again.";
const OWNER_SET_ADMIN_ONLY = "Only an Admin can choose the payroll owner.";
const OWNER_SET_REASON_SHORT = "Give a reason for this change.";

const OWNER_OVERRIDE_MIN_REASON = 10;
const OWNER_SET_MIN_REASON = 5;

/** True when the error means migration 0123 (table or RPC) has not been applied yet. */
export function isOwnerOverrideMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    e.code === "42883" ||
    e.code === "PGRST202"
  )
    return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    /payroll_owners|publish_payroll_run_as_owner|set_payroll_owner/.test(
      message,
    ) && /does not exist|could not find/i.test(message)
  );
}

/** Trimmed reason, or throws when it is too short. */
export function ownerOverrideReason(reason: unknown): string {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < OWNER_OVERRIDE_MIN_REASON)
    throw new Error(OWNER_OVERRIDE_REASON_SHORT);
  return text.slice(0, 1000);
}

/**
 * Decides how a publish request may proceed, before any PDF is written.
 * Returns "normal" or "owner"; throws the refusal otherwise.
 */
export function publishPath(input: {
  preparedByUserId: string | null | undefined;
  userId: string;
  ownerOverride: boolean;
  isOwner: boolean | null;
}): "normal" | "owner" {
  const selfPrepared =
    !!input.preparedByUserId && input.preparedByUserId === input.userId;
  if (!input.ownerOverride) {
    if (selfPrepared) throw new Error(SELF_PUBLISH_REFUSED);
    return "normal";
  }
  if (!selfPrepared) throw new Error(OWNER_OVERRIDE_NOT_SELF);
  if (input.isOwner === null) throw new Error(OWNER_OVERRIDE_UNAVAILABLE);
  if (!input.isOwner) throw new Error(OWNER_OVERRIDE_NOT_OWNER);
  return "owner";
}

/** Reads the owner flag. `null` means migration 0123 is not applied yet. */
async function readPayrollOwnerFlag(
  db: any,
  userId: string,
): Promise<boolean | null> {
  const { data, error } = await db
    .from("payroll_owners")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isOwnerOverrideMissing(error)) return null;
    throw dbError(error, "Could not check the payroll owner.");
  }
  return !!data;
}

/** Whether the caller is the payroll owner, for showing the "Publish as owner" option. */
export async function payrollOwnerStatusCore(context: PayrollContext) {
  await requirePermission(
    context.supabase,
    "payroll.publish",
    "Only HR / Admin can publish payroll.",
  );
  const db = await admin();
  const flag = await readPayrollOwnerFlag(db, context.userId);
  return { available: flag !== null, isOwner: flag === true };
}

/** Admin only: people who could be the payroll owner, with the current flag. */
export async function payrollOwnerSettingsCore(context: PayrollContext) {
  const db = await admin();
  await assertAdminRole(db, context.userId);
  const { data: roleRows, error: roleErr } = await db
    .from("user_roles")
    .select("user_id, role")
    .in("role", ["hr_admin", "admin"]);
  if (roleErr) throw dbError(roleErr, "Could not load users.");
  const userIds = Array.from(
    new Set(((roleRows ?? []) as any[]).map((r) => r.user_id as string)),
  );
  const { data: emps, error: empsErr } = userIds.length
    ? await db.from("employees").select("user_id, name").in("user_id", userIds)
    : { data: [] as any[], error: null };
  if (empsErr) throw dbError(empsErr, "Could not load the employees.");
  const nameOf = new Map(
    ((emps ?? []) as any[]).map((e) => [e.user_id as string, e.name as string]),
  );
  const { data: owners, error: ownerErr } = await db
    .from("payroll_owners")
    .select("user_id");
  if (ownerErr && !isOwnerOverrideMissing(ownerErr))
    throw dbError(ownerErr, "Could not load the payroll owner.");
  const ownerIds = new Set(
    ((owners ?? []) as any[]).map((o) => o.user_id as string),
  );
  return {
    available: !ownerErr,
    people: userIds
      .map((id) => ({
        userId: id,
        name: nameOf.get(id) ?? "User without an employee record",
        isOwner: ownerIds.has(id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "en-IN")),
  };
}

async function assertAdminRole(db: AdminClient, userId: string) {
  const { data, error } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw dbError(error, "Could not check the user's role.");
  if (!data) throw new Error(OWNER_SET_ADMIN_ONLY);
}

/** Admin only: sets or clears the owner flag. The database re-checks the role and writes the audit row. */
export async function setPayrollOwnerCore(
  data: { userId: string; isOwner: boolean; reason: string },
  context: PayrollContext,
) {
  const db = await admin();
  await assertAdminRole(db, context.userId);
  const reason = String(data.reason ?? "").trim();
  if (reason.length < OWNER_SET_MIN_REASON)
    throw new Error(OWNER_SET_REASON_SHORT);
  const { error } = await (context.supabase as any).rpc("set_payroll_owner", {
    _user_id: data.userId,
    _is_owner: data.isOwner,
    _reason: reason.slice(0, 1000),
  });
  if (error) {
    if (isOwnerOverrideMissing(error))
      throw new Error(
        "Choosing a payroll owner isn't switched on yet. The database update for Owner Override has to be applied first.",
      );
    throw dbError(error, "Could not change the payroll owner.");
  }
  return { ok: true as const };
}

type ConfirmRunSummary = {
  id: string;
  period_start: string;
  period_end: string;
  team_id: string | null;
  teamName: string;
  status: string;
  finalized_at: string | null;
  published_at: string | null;
  prepared_by_user_id: string | null;
  preparedByName: string | null;
  employees: number;
  gross: number;
  deductions: number;
  net: number;
};

/** Totals per run from payslip rows (pure). */
export function summarizeRunTotals(
  payslips: readonly {
    payroll_run_id: string;
    gross_pay: unknown;
    net_pay: unknown;
  }[],
) {
  const out = new Map<
    string,
    { employees: number; gross: number; net: number }
  >();
  for (const p of payslips) {
    const t = out.get(p.payroll_run_id) ?? { employees: 0, gross: 0, net: 0 };
    t.employees += 1;
    t.gross = round2(t.gross + Number(p.gross_pay ?? 0));
    t.net = round2(t.net + Number(p.net_pay ?? 0));
    out.set(p.payroll_run_id, t);
  }
  return out;
}

/**
 * Confirm-only view for a publisher who cannot run payroll (Admin). Finalized and published runs
 * with totals only, read with the service role because the payroll tables are readable only with
 * payroll.run. Nothing here can change a run.
 */
export async function listRunsForConfirmCore(context: PayrollContext) {
  await requirePermission(
    context.supabase,
    "payroll.publish",
    "Only HR / Admin can publish payroll.",
  );
  const db = await admin();
  const { data: runs, error } = await db
    .from("payroll_runs")
    .select(
      "id, period_start, period_end, team_id, status, finalized_at, published_at, prepared_by_user_id",
    )
    .in("status", ["finalized", "published"])
    .order("period_start", { ascending: false })
    .limit(24);
  if (error) throw dbError(error, "Could not load payroll runs.");
  const list = (runs ?? []) as any[];
  const ids = list.map((r) => r.id as string);
  const preparerIds = Array.from(
    new Set(
      list
        .map((r) => r.prepared_by_user_id as string | null)
        .filter((v): v is string => !!v),
    ),
  );
  // The totals are what Admin checks before publishing, so read every payslip (paged past
  // PostgREST's 1,000-row cap) and fail rather than show a partial sum.
  const slips: any[] = [];
  const PAGE = 1000;
  for (let from = 0; ids.length > 0; from += PAGE) {
    const { data: page, error: slipErr } = await db
      .from("payslips")
      .select("id, payroll_run_id, gross_pay, net_pay, total_deductions")
      .in("payroll_run_id", ids)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (slipErr) throw dbError(slipErr, "Could not load payslip totals.");
    slips.push(...((page ?? []) as any[]));
    if (!page || page.length < PAGE) break;
  }
  const [
    { data: teams, error: teamsErr },
    { data: preparers, error: preparersErr },
  ] = await Promise.all([
    db.from("teams").select("id, name"),
    preparerIds.length
      ? db.from("employees").select("user_id, name").in("user_id", preparerIds)
      : Promise.resolve({ data: [] as any[], error: null }),
  ]);
  if (teamsErr) throw dbError(teamsErr, "Could not load the teams.");
  if (preparersErr)
    throw dbError(preparersErr, "Could not load the preparers.");
  const totals = summarizeRunTotals(slips);
  const teamName = new Map(
    ((teams ?? []) as any[]).map((t) => [t.id as string, t.name as string]),
  );
  const preparerName = new Map(
    ((preparers ?? []) as any[]).map((e) => [
      e.user_id as string,
      e.name as string,
    ]),
  );
  return list.map((r): ConfirmRunSummary => {
    const t = totals.get(r.id) ?? { employees: 0, gross: 0, net: 0 };
    return {
      id: r.id,
      period_start: r.period_start,
      period_end: r.period_end,
      team_id: r.team_id ?? null,
      teamName: r.team_id
        ? (teamName.get(r.team_id) ?? "Team")
        : "All employees",
      status: r.status,
      finalized_at: r.finalized_at ?? null,
      published_at: r.published_at ?? null,
      prepared_by_user_id: r.prepared_by_user_id ?? null,
      preparedByName: r.prepared_by_user_id
        ? (preparerName.get(r.prepared_by_user_id) ?? null)
        : null,
      employees: t.employees,
      gross: t.gross,
      deductions: round2(
        slips
          .filter((p) => p.payroll_run_id === r.id)
          .reduce((sum, p) => sum + Number(p.total_deductions ?? 0), 0),
      ),
      net: t.net,
    };
  });
}

export async function publishPayrollRunCore(
  data: { runId: string; ownerOverride?: { reason: string } },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.publish",
    "Only HR / Admin can publish payroll.",
  );
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertPayrollRunAction(run, "publish");
  // The preparer cannot confirm their own run, except the flagged owner through Owner
  // Override (0123). The database enforces both (guard_payroll_run_transition); this check only
  // stops before PDFs are written.
  const overrideReason = data.ownerOverride
    ? ownerOverrideReason(data.ownerOverride.reason)
    : null;
  const publishMode = publishPath({
    preparedByUserId: run.prepared_by_user_id,
    userId: context.userId,
    ownerOverride: overrideReason !== null,
    isOwner:
      overrideReason !== null
        ? await readPayrollOwnerFlag(db, context.userId)
        : false,
  });
  await assertNoPayPeriodConflicts(db, run.id);

  const payslips = await fetchAll<any>((from, to) =>
    db
      .from("payslips")
      .select("*")
      .eq("payroll_run_id", run.id)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (payslips.length === 0) throw new Error("This run has no payslips.");

  const [
    { data: teams, error: teamsErr },
    employees,
    { data: liveProfile, error: profileErr },
  ] = await Promise.all([
    db.from("teams").select("id, name"),
    fetchAll<{ id: string; team_id: string | null }>((from, to) =>
      db
        .from("employees")
        .select("id, team_id")
        .order("id", { ascending: true })
        .range(from, to),
    ).catch(() => {
      throw new Error("Could not load the employees.");
    }),
    db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (teamsErr) throw dbError(teamsErr, "Could not load the teams.");
  if (profileErr)
    throw dbError(profileErr, "Could not load the company profile.");
  // Render from the run's own snapshot, taken at creation time, so a
  // Settings edit after the run was created (e.g. a relabeled deduction)
  // never changes an already-created run's payslip PDFs. Runs created
  // before this snapshot field existed fall back to the live profile.
  const snapshotProfile = (run.rule_snapshot as any)?.companyProfile;
  const profile = payslipProfile(snapshotProfile, liveProfile);
  const teamById = new Map(
    ((teams ?? []) as any[]).map((t) => [t.id as string, t.name as string]),
  );
  const teamOf = new Map(
    ((employees ?? []) as any[]).map((e) => [
      e.id as string,
      e.team_id as string | null,
    ]),
  );
  // One-Time Earning lines printed on each payslip (none before migration 0122).
  const { loadRunOneTimeLines, supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const runLines = await loadRunOneTimeLines(
    supabaseOneTimeLineStore(db),
    run.id,
  );

  // Stage the PDFs, run the publish RPC, then write pdf_url. A failure removes the
  // staged objects, so an unpublished run leaves no PDFs and no pdf_url behind.
  // Each attempt writes its own files: a second, refused publish removes only what it wrote.
  const attemptId = crypto.randomUUID();
  const { count, pdfLinkWarning } = await publishStagedPdfs({
    uploadAll: async (uploaded) => {
      const UPLOAD_CHUNK = 10;
      for (let i = 0; i < payslips.length; i += UPLOAD_CHUNK) {
        const chunk = payslips.slice(i, i + UPLOAD_CHUNK);
        // allSettled: every upload in the batch finishes before a failure is thrown, so the
        // caller's cleanup sees every object that was written.
        const settled = await Promise.allSettled(
          chunk.map(async (payslip: any) => {
            const teamId = teamOf.get(payslip.employee_id) ?? null;
            const teamRule = ruleFor(run.rule_snapshot, teamId);
            const bytes = await renderPayslipPdf(
              payslip,
              teamId ? (teamById.get(teamId) ?? null) : null,
              profile,
              teamRule,
              runLines.byEmployee.get(payslip.employee_id) ?? [],
            );
            const path = `${payslip.employee_id}/${run.id}-${attemptId}.pdf`;
            const { error } = await db.storage
              .from("payslips")
              .upload(path, bytes, {
                contentType: "application/pdf",
                upsert: true,
              });
            if (error) throw dbError(error, "Could not generate payslip PDFs.");
            const item = { id: payslip.id as string, path };
            uploaded.push(item);
            return item;
          }),
        );
        const failed = settled.find(
          (r): r is PromiseRejectedResult => r.status === "rejected",
        );
        if (failed) throw failed.reason;
      }
    },
    // Runs as the confirming user: the database checks auth.uid() against prepared_by_user_id.
    // Owner Override goes through its own RPC, which marks the transaction and writes its
    // critical audit row together with the publish.
    commit: async () => {
      if (publishMode === "owner") {
        const { error } = await (context.supabase as any).rpc(
          "publish_payroll_run_as_owner",
          { _run_id: run.id, _reason: overrideReason },
        );
        if (error) {
          if (isOwnerOverrideMissing(error))
            throw new Error(OWNER_OVERRIDE_UNAVAILABLE);
          throw dbError(error, OWNER_OVERRIDE_REFUSED);
        }
        return;
      }
      const { error } = await context.supabase.rpc("publish_payroll_run", {
        _run_id: run.id,
      });
      if (error) throw dbError(error, "Could not process payslips.");
    },
    setPdfUrl: async (item) => {
      const { error } = await db
        .from("payslips")
        .update({ pdf_url: item.path })
        .eq("id", item.id);
      return { error };
    },
    removeObjects: async (paths) => db.storage.from("payslips").remove(paths),
  });

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: context.userId,
      action: "publish_payroll_run",
      entityType: "payroll_runs",
      entityId: run.id,
      metadata: {
        runId: run.id,
        periodStart: run.period_start,
        periodEnd: run.period_end,
        payslipCount: payslips.length,
        preparedByUserId: run.prepared_by_user_id ?? null,
        pdfLinkWarning,
        ...(publishMode === "owner"
          ? {
              ownerOverride: true,
              severity: "critical",
              reason: overrideReason,
            }
          : {}),
      },
    },
    { critical: true },
  );

  const period = monthLabel(run.period_start.slice(0, 7));
  const { notify } = await import("@/lib/notify.server");

  const empIds = Array.from(
    new Set((payslips as any[]).map((p) => p.employee_id)),
  );
  // The publish is already committed, so a failed read here is logged and the
  // notifications go out without a user id, rather than reporting a failed publish.
  const { data: empUsers, error: empUsersErr } = await inChunks(empIds, (ids) =>
    db.from("employees").select("id, user_id").in("id", ids),
  );
  if (empUsersErr)
    console.error("Could not load employees for payslip notices:", empUsersErr);
  const userIdByEmp = new Map(
    ((empUsers ?? []) as any[]).map((u) => [
      u.id as string,
      u.user_id as string | null,
    ]),
  );

  const notifications = (payslips as any[]).map((payslip) => ({
    userId: userIdByEmp.get(payslip.employee_id) ?? null,
    type: "payslip_published",
    entityType: "payslip",
    entityId: payslip.id as string,
    message: `Your payslip for ${period} has been published.`,
  }));

  await notify(db, notifications);

  return { ok: true as const, count, period, pdfLinkWarning };
}

/**
 * Mirrors the payslips RLS rule (migration 0042, alumni_access_active). An
 * alumni or settled_and_archived employee may read their own payslip only
 * inside the alumni window, the same rule fnf.ts alumniWindowOpen applies.
 * Any other offboarding status is not restricted by the window.
 */
export function isOwnerPayslipWindowOpen(
  employee: {
    offboarding_status?: string | null;
    alumni_access_until?: string | null;
    last_working_day?: string | null;
    exit_date?: string | null;
  },
  allowedDays: number,
  nowMs?: number,
): boolean {
  if (!isArchivedStatus(employee.offboarding_status)) return true;
  return alumniWindowOpen(employee, allowedDays, nowMs);
}

export async function payslipDownloadUrlCore(
  data: { payslipId: string },
  context: PayrollContext,
) {
  const { supabase, userId } = context;
  const { data: me, error: meErr } = await supabase
    .from("employees")
    .select(
      "id, offboarding_status, alumni_access_until, last_working_day, exit_date",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (meErr) throw dbError(meErr, "Could not load your employee record.");
  // Reading any employee's payslip is an org-wide salary.view right (HR only).
  const isHr = await hasPermission(supabase, "salary.view");

  const db = await admin();
  const { data: payslip, error: payslipErr } = await db
    .from("payslips")
    .select("id, employee_id, pdf_url, payroll_run_id")
    .eq("id", data.payslipId)
    .maybeSingle();
  if (payslipErr) throw dbError(payslipErr, "Could not load the payslip.");
  if (!payslip || !(payslip as any).pdf_url)
    throw new Error("This payslip isn't published yet.");

  const run = await loadRun(db, (payslip as any).payroll_run_id);
  const isOwner = me?.id && (payslip as any).employee_id === me.id;
  if (!isHr && !(isOwner && run.status === "published"))
    throw new Error("You can't open this payslip.");

  // Settled employees keep self-service access only inside the alumni
  // window, the same rule the payslips RLS policy enforces. The window
  // length is read from fnf_settings (row 1) the way the database does.
  // A failed settings read denies access rather than guessing the window.
  if (!isHr && isOwner && me) {
    let allowedDays = DEFAULT_FNF_SETTINGS.alumni_portal_days;
    if (isArchivedStatus(me.offboarding_status)) {
      const { data: fnfSettings, error: fnfError } = await db
        .from("fnf_settings")
        .select("alumni_portal_days")
        .eq("id", 1)
        .maybeSingle();
      if (fnfError) throw new Error("You can't open this payslip.");
      allowedDays =
        fnfSettings?.alumni_portal_days ??
        DEFAULT_FNF_SETTINGS.alumni_portal_days;
    }
    if (!isOwnerPayslipWindowOpen(me, allowedDays))
      throw new Error("You can't open this payslip.");
  }

  // Audit log HR reading another employee's statutory payroll document
  if (isHr && !isOwner) {
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "read_employee_payslip",
      entityType: "payslips",
      entityId: data.payslipId,
      metadata: {
        employeeId: (payslip as any).employee_id,
        payrollRunId: (payslip as any).payroll_run_id,
      },
    });
  }

  const { data: signed, error } = await db.storage
    .from("payslips")
    .createSignedUrl((payslip as any).pdf_url as string, 120);
  if (error || !signed) throw new Error("Could not open the payslip.");
  return { url: signed.signedUrl };
}

/**
 * Reopen draft (migration 0145): a finalized run goes back to draft until it is published.
 * Publishing stays permanent. The database does the work in one transaction
 * (reopen_payroll_run). It puts the claims the run paid back to approved, clears what
 * finalize set, marks the run for recalculation and writes the critical audit row.
 */
export const FEATURE_NOT_READY_PREFIX = "FEATURE_NOT_READY:";
export const REOPEN_NOT_READY = `${FEATURE_NOT_READY_PREFIX} Reopening a finalized run isn't switched on yet. Ask your admin to finish the latest update, then try again.`;
export const REOPEN_REASON_SHORT =
  "Explain why this run is being reopened (at least 10 characters).";
export const REOPEN_PUBLISHED =
  "This payroll run is published. Published payroll can't be reopened.";
export const REOPEN_NOT_FINALIZED = "Only a finalized run can be reopened.";
const REOPEN_FAILED = "Could not reopen this payroll run. Try again.";
const REOPEN_MIN_REASON = 10;

/** Messages raised by reopen_payroll_run (0145) that are safe to show as they are. */
const REOPEN_DB_MESSAGES: ReadonlySet<string> = new Set([
  REOPEN_REASON_SHORT,
  REOPEN_PUBLISHED,
  REOPEN_NOT_FINALIZED,
  "Payroll run not found.",
  "Only HR / Admin can do this.",
  "Sign in to reopen a payroll run.",
  "A bank payment file was downloaded for this run. Cancel that payment batch first, then reopen the run.",
  "A later payroll run is already finalized or published, and its tax figures build on this one. This run can't be reopened.",
  "A full and final settlement was completed using this run's pay for the exit month. This run can't be reopened.",
  "Two-Step Sign-In is required for HR and Admin. Sign in again and enter the code from your authenticator app.",
]);

/** True when the error means migration 0145 (reopen_payroll_run) has not been applied yet. */
export function isReopenMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  // PGRST202: the API can't find the function at all. Any other "does not exist" counts only
  // when it names reopen_payroll_run itself; a missing helper inside it is a real error.
  if (e.code === "PGRST202") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    /reopen_payroll_run/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

/** The Error to throw for a failed reopen_payroll_run call. */
export function reopenError(error: unknown): Error {
  if (isReopenMissing(error)) return new Error(REOPEN_NOT_READY);
  const message =
    error && typeof error === "object"
      ? (error as { message?: unknown }).message
      : undefined;
  if (typeof message === "string" && REOPEN_DB_MESSAGES.has(message))
    return new Error(message);
  return dbError(error as { code?: string; message?: string }, REOPEN_FAILED);
}

/** Trimmed reason, or throws when it is too short. */
export function reopenReason(reason: unknown): string {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < REOPEN_MIN_REASON) throw new Error(REOPEN_REASON_SHORT);
  return text.slice(0, 1000);
}

/** Same rule as the database: only a finalized run, never a published one. */
export function assertReopenable(run: { status: string }): void {
  if (run.status === "published") throw new Error(REOPEN_PUBLISHED);
  if (run.status !== "finalized") throw new Error(REOPEN_NOT_FINALIZED);
}

export async function reopenPayrollRunCore(
  data: { runId: string; reason: string },
  context: PayrollContext,
) {
  await requirePermission(
    context.supabase,
    "payroll.run",
    "Only HR / Admin can do this.",
  );
  const reason = reopenReason(data.reason);
  const db = await admin();
  const run = await loadRun(db, data.runId);
  assertReopenable(run);

  // Read the claims this run paid now: the RPC clears their run link, so they can't be found after.
  const { claimsPaidByRun, notifyClaimsReversed } =
    await import("@/lib/reimbursements.server");
  const paidClaims = await claimsPaidByRun(db, run.id);

  // Runs as the signed-in user, so the database checks auth.uid(), the permission and the
  // two-step level itself. The RPC writes the critical audit row in the same transaction.
  const { data: result, error } = await (context.supabase as any).rpc(
    "reopen_payroll_run",
    { _run_id: run.id, _reason: reason },
  );
  if (error) throw reopenError(error);
  const claimsReversed = Number(
    (result as { claims_reversed?: unknown } | null)?.claims_reversed ?? 0,
  );
  // Owner's choice: employees hear that a paid claim moved to a later run. The reopen has
  // already committed, so a failed notice is logged rather than reported as a failed reopen.
  try {
    await notifyClaimsReversed(db, paidClaims);
  } catch (e) {
    console.error("Could not notify reversed reimbursements:", e);
  }
  // No year-to-date rebuild here: the RPC clears the stored totals' pointer to this run (so the
  // draft can be deleted), tax is worked out from the payslips, and the next finalize rebuilds.

  return {
    ok: true as const,
    // Finalize refuses until the run is recalculated (needs_recalc, migration 0134).
    needsRecalc: true as const,
    claimsReversed,
  };
}
