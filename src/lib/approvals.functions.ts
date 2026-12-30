import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { pickChain, validateChain } from "@/lib/approval";
import { isArchivedStatus } from "@/lib/fnf";
import { holidayDatesForEmployee } from "@/lib/holidays";
import { primaryRole, type Role } from "@/lib/roles";
import { isAttendanceCorrector } from "@/lib/attendance-correction";
import { addDaysIso } from "@/lib/timezone";
import {
  hasOrgPermission,
  requireOrgPermission,
  type UserClient,
} from "@/lib/authz.server";
import {
  balanceDeltaForOverride,
  type OverrideBalanceDelta,
  type OverrideCodeRef,
} from "@/lib/override-balance";
import { dbError } from "@/lib/user-message";
import { fetchAll } from "@/lib/fetch-all";
import type { LocatedHoliday } from "@/lib/holidays";
import type { Json, Tables } from "@/integrations/supabase/types";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

type FlowFns = typeof import("@/lib/chain-flow.server");
type OverrideCode =
  import("@/lib/attendance-override-validation.server").OverrideCode;
type OverrideTargetEmployee =
  import("@/lib/attendance-override-validation.server").OverrideTargetEmployee;

/** Attendance code columns the override helpers read; narrower selects also fit. */
type CodeLookupRow = {
  id: string;
  short_code: string;
  requires_approval?: boolean | null;
  payroll_treatment?: string | null;
};

type ReqStatusRow = Pick<
  Tables<"leave_requests">,
  "id" | "status" | "code_id" | "request_kind"
>;

type RequestEventView = Pick<
  Tables<"leave_request_events">,
  | "id"
  | "request_id"
  | "stage_order"
  | "action"
  | "actor_employee_id"
  | "actor_role"
  | "comment"
  | "created_at"
> & { actor_name: string | null };

/** How a notification names the person who changed a record: HR, the manager or the team lead. */
function actorRoleWording(roles: Role[]): string {
  const role = primaryRole(roles);
  return role === "hr_admin"
    ? "HR / Admin"
    : role === "manager"
      ? "your manager"
      : "your team lead";
}

async function admin(fallback?: AdminClient): Promise<AdminClient> {
  if (
    !process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    !process.env["SUPABASE_URL"]
  ) {
    if (fallback) return fallback;
  }
  try {
    const mod = await import("@/integrations/supabase/client.server");
    return mod.supabaseAdmin;
  } catch (err) {
    if (fallback) return fallback;
    throw err;
  }
}

async function flow() {
  return import("@/lib/chain-flow.server");
}

async function myContext(supabase: UserClient, userId: string) {
  const [
    { data: roleRows, error: roleRowsErr },
    { data: employee, error: employeeErr },
  ] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase
      .from("employees")
      .select(
        "id, name, team_id, location_id, join_date, offboarding_status, last_working_day, exit_date",
      )
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  if (roleRowsErr) throw dbError(roleRowsErr, "Could not load your roles.");
  if (employeeErr)
    throw dbError(employeeErr, "Could not load your employee record.");
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  return {
    roles,
    employee: employee as {
      id: string;
      name: string | null;
      team_id: string | null;
      location_id?: string | null;
      join_date?: string | null;
      offboarding_status?: string | null;
      last_working_day?: string | null;
      exit_date?: string | null;
    } | null,
  };
}

/* ---------------------------------------------------------------- submit */

interface SubmitLeaveRangeParams {
  startDate: string;
  endDate: string;
  codeId: string;
  note?: string | null | undefined;
  slot?: "full_day" | "first_half" | "second_half" | undefined;
  allowShortfall?: boolean | undefined;
  context: { supabase: unknown; userId: string };
}

export async function submitLeaveRequestRangeCore({
  startDate,
  endDate,
  codeId,
  note,
  slot,
  allowShortfall,
  context,
}: SubmitLeaveRangeParams) {
  const { userId } = context;
  const supabase = context.supabase as UserClient;
  const { employee } = await myContext(supabase, userId);
  if (!employee)
    throw new Error("Your account isn't linked to an employee record.");

  if (isArchivedStatus(employee.offboarding_status)) {
    throw new Error(
      "Your account has completed Full & Final settlement. Leave application is disabled.",
    );
  }

  const lwd = employee.last_working_day || employee.exit_date;
  if (lwd && endDate > lwd) {
    throw new Error(
      `Cannot request leave past your Last Working Day (${lwd}).`,
    );
  }

  // No leave before the employee joined. The leave sheet limits its date
  // picker too, but the server is the one that has to refuse it.
  const joinDate = employee.join_date ? employee.join_date.slice(0, 10) : null;
  if (joinDate && startDate < joinDate) {
    throw new Error(
      `You can't request leave before your join date (${joinDate}).`,
    );
  }

  // Step through the calendar dates as strings. Parsing "YYYY-MM-DD" gives
  // UTC midnight, so formatting it with local getters returned the previous
  // day on servers west of UTC and shifted every request by a day.
  const dates: string[] = [];
  for (let d = startDate; d <= endDate; d = addDaysIso(d, 1)) {
    dates.push(d);
  }

  if (dates.length === 0) throw new Error("No dates in range.");
  if (dates.length > 90)
    throw new Error("Cannot request more than 90 days of leave at once.");

  // F87: Use admin client for approver lookup, event writes, attendance upsert, notifications
  const db = await admin(context.supabase as AdminClient);
  const {
    loadStages,
    findActionableStage,
    recordSkips,
    activeApproverUserIds,
  } = await flow();

  // D3 / F37: Filter working days using Week-Off Pattern and Company Holidays
  const { data: holidays, error: holidaysErr } = await db
    .from("company_holidays")
    .select("date, location_id")
    .in("date", dates)
    .eq("is_optional", false);
  if (holidaysErr)
    throw dbError(holidaysErr, "Could not load company holidays.");
  // WP 6.8: only the all-location holidays and the employee's own location count.
  const holidayDates = holidayDatesForEmployee(
    (holidays ?? []) as LocatedHoliday[],
    employee.location_id,
  );

  const { data: code, error: codeErr } = await db
    .from("attendance_codes")
    .select("id, short_code, requires_approval, archived")
    .eq("id", codeId)
    .maybeSingle();
  if (codeErr) throw dbError(codeErr, "Could not load attendance codes.");
  if (!code || code.archived)
    throw new Error("That status code isn't available.");
  if (!code.requires_approval)
    throw new Error("That status code doesn't need approval.");

  const { data: rules, error: rulesErr } = await db
    .from("salary_rules")
    .select("*");
  if (rulesErr) throw dbError(rulesErr, "Could not load salary rules.");
  const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
  const snapshot = buildSnapshot(
    ((rules ?? []) as Tables<"salary_rules">[]).map((r) => ({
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
  const empRule = ruleFor(snapshot, employee.team_id ?? null);

  // Enforce leave rule balance check and sandwich rule if configured
  const { data: leaveRules, error: leaveRulesErr } = await db
    .from("leave_rules")
    .select("*")
    .eq("code_id", code.id);
  if (leaveRulesErr)
    throw dbError(leaveRulesErr, "Could not load leave rules.");
  const {
    resolveLeaveRule,
    getOrInitializeLeaveBalance,
    leaveSlotWeight,
    pendingLeaveDays,
  } = await import("@/lib/leave-balance.server");
  const rule = resolveLeaveRule(leaveRules ?? [], code.id, employee.team_id);

  const scheduledWorkingDays = dates.filter(
    (d) =>
      !holidayDates.has(d) &&
      !isWeekOff(d, empRule.week_off_pattern, empRule.custom_week_off_days),
  );

  if (scheduledWorkingDays.length === 0) {
    throw new Error("No working days in the selected date range.");
  }

  let workingDates: string[];
  if (rule?.sandwich_rule_enabled && scheduledWorkingDays.length > 0) {
    const firstWorking = scheduledWorkingDays[0]!;
    const lastWorking = scheduledWorkingDays[scheduledWorkingDays.length - 1]!;
    // Intervening week-offs and company holidays between first and last working days
    // are included as deducted leave dates.
    workingDates = dates.filter((d) => d >= firstWorking && d <= lastWorking);
  } else {
    workingDates = scheduledWorkingDays;
  }

  // D8 / F97: Past-dated request checks
  const { getTodayInIst } = await import("@/lib/timezone");
  const today = getTodayInIst();
  const pastDates = workingDates.filter((d) => d < today);
  const isPastDated = pastDates.length > 0;

  if (isPastDated) {
    if (!note || !note.trim()) {
      throw new Error(
        "A reason is required when requesting leave for past dates.",
      );
    }

    const minPast = pastDates.reduce((a, b) => (a < b ? a : b));
    const maxPast = pastDates.reduce((a, b) => (a > b ? a : b));

    const { data: coveredPayslips, error: coveredPayslipsErr } = await db
      .from("payslips")
      .select("period_start, period_end")
      .eq("employee_id", employee.id)
      .lte("period_start", maxPast)
      .gte("period_end", minPast);
    if (coveredPayslipsErr)
      throw dbError(coveredPayslipsErr, "Could not load payslips.");

    if (coveredPayslips && coveredPayslips.length > 0) {
      const conflictingPast = pastDates.filter((d) =>
        coveredPayslips.some((p) => p.period_start <= d && d <= p.period_end),
      );
      if (conflictingPast.length > 0) {
        throw new Error(
          `Cannot request leave for past date(s) (${conflictingPast.join(", ")}): a payslip has already been generated for this period.`,
        );
      }
    }
  }

  const { weightOf } = await import("@/lib/attendance");
  // A full day costs the code's weight; a half-day slot costs 0.5.
  const codeWeight = weightOf(code.short_code);
  const slotWeight = leaveSlotWeight(codeWeight, slot ?? "full_day");

  // The team's own route for this code wins; otherwise the org-wide one.
  const { data: chainRows, error: chainRowsErr } = await db
    .from("approval_chains")
    .select("id, code_id, team_id")
    .eq("code_id", code.id);
  if (chainRowsErr)
    throw dbError(chainRowsErr, "Could not load approval routes.");
  const chain = pickChain(
    (chainRows ?? []) as {
      id: string;
      code_id: string;
      team_id: string | null;
    }[],
    code.id,
    employee.team_id,
  );
  if (!chain)
    throw new Error("No approval route is configured for this status yet.");

  const stages = await loadStages(db, chain.id);
  const check = validateChain(stages);
  if (!check.ok)
    throw new Error(check.message ?? "The approval route is invalid.");

  const requestedSlot = slot ?? "full_day";

  const { data: active, error: activeErr } = await db
    .from("leave_requests")
    .select("id, date, slot")
    .eq("employee_id", employee.id)
    .in("date", workingDates)
    .in("status", ["pending", "approved"]);
  if (activeErr) throw dbError(activeErr, "Could not load leave requests.");
  if (active && active.length > 0) {
    const conflicted = active
      .filter((a) => {
        const aSlot = a.slot ?? "full_day";
        if (requestedSlot === "full_day" || aSlot === "full_day") return true;
        return aSlot === requestedSlot;
      })
      .map((a) => a.date);
    if (conflicted.length > 0) {
      throw new Error(
        `There is already a request for: ${conflicted.join(", ")}`,
      );
    }
  }

  // Conflict pre-check against attendance_entries
  const { data: existingEntries, error: existingEntriesErr } = await db
    .from("attendance_entries")
    .select("date, approval_state, code_id, slot")
    .eq("employee_id", employee.id)
    .in("date", workingDates);
  if (existingEntriesErr)
    throw dbError(existingEntriesErr, "Could not load attendance entries.");

  if (existingEntries && existingEntries.length > 0) {
    const conflicted = existingEntries
      .filter((e) => {
        if (e.approval_state !== "approved" && e.approval_state !== "applied")
          return false;
        const eSlot = e.slot ?? "full_day";
        if (requestedSlot === "full_day" || eSlot === "full_day") return true;
        return eSlot === requestedSlot;
      })
      .map((e) => e.date);
    if (conflicted.length > 0) {
      throw new Error(
        `Cannot request leave: attendance is already marked for: ${conflicted.join(", ")}`,
      );
    }
  }

  // Enforce leave rule balance check if configured
  if (rule?.requires_balance_check) {
    const years = [
      ...new Set(workingDates.map((d) => parseInt(d.slice(0, 4), 10))),
    ];
    for (const yr of years) {
      const datesInYr = workingDates.filter((d) => d.startsWith(String(yr)));
      const requestedWeight = datesInYr.length * slotWeight;
      const balance = await getOrInitializeLeaveBalance(
        db,
        employee.id,
        yr,
        code.id,
      );
      // Other pending requests of this code, each at its own slot's weight,
      // leaving out this request's own dates.
      const pendingDays = await pendingLeaveDays(db, {
        employeeId: employee.id,
        codeId: code.id,
        year: yr,
        codeWeight,
        ownDates: datesInYr,
        ownSlot: requestedSlot,
      });
      const available = balance.closing_balance - pendingDays;
      if (requestedWeight > available) {
        if (!allowShortfall) {
          throw new Error(
            `Insufficient leave balance. Requested ${requestedWeight} day(s), but only ${Math.max(0, available)} day(s) available.`,
          );
        }
      }
    }
  }

  // Skip any leading stage nobody can act on rather than stalling the request.
  const {
    stage: first,
    skipped,
    needsOwnerReview,
  } = await findActionableStage(
    db,
    stages,
    stages[0]!.stage_order,
    employee.id,
  );
  const landing = first ?? stages[stages.length - 1]!;
  const now = new Date().toISOString();

  // 1. Batch insert into leave_requests
  const effectiveNote = isPastDated
    ? `[Past-dated] ${note ?? ""}`.trim()
    : (note ?? null);
  const rowsToInsert = workingDates.map((date) => ({
    employee_id: employee.id,
    code_id: code.id,
    date,
    slot: requestedSlot,
    note: effectiveNote,
    chain_id: chain.id,
    current_stage: landing.stage_order,
    status: "pending",
    visible_status: "applied",
    stage_entered_at: now,
  }));

  const { data: insertedRequests, error: insertError } = await db
    .from("leave_requests")
    .insert(rowsToInsert)
    .select("id, date");
  if (insertError || !insertedRequests || insertedRequests.length === 0) {
    throw new Error(insertError?.message || "Failed to create leave requests.");
  }

  const insertedIds = insertedRequests.map((r) => r.id as string);

  try {
    // 2. Batch insert submission events
    const eventsToInsert = insertedRequests.map((req) => ({
      request_id: req.id,
      stage_order: null,
      action: "submitted",
      actor_employee_id: employee.id,
      comment: effectiveNote,
    }));
    const { error: eventErr } = await db
      .from("leave_request_events")
      .insert(eventsToInsert);
    if (eventErr)
      throw dbError(eventErr, "Could not save leave request events.");

    // 3. Record skips for all inserted requests
    for (const req of insertedRequests) {
      await recordSkips(db, req.id, skipped);
    }

    // 4. Batch upsert attendance entries
    const entriesToUpsert = insertedRequests.map((req) => ({
      employee_id: employee.id,
      date: req.date,
      code_id: code.id,
      slot: requestedSlot,
      note: note ?? null,
      approval_state: "applied",
      leave_request_id: req.id,
    }));
    const { error: entryErr } = await db
      .from("attendance_entries")
      .upsert(entriesToUpsert, {
        onConflict: "employee_id,date,slot",
      });
    if (entryErr) throw dbError(entryErr, "Could not save attendance entry.");

    // 5. Consolidated Notification
    const { notify } = await import("@/lib/notify.server");
    const { data: self, error: selfErr } = await db
      .from("employees")
      .select("name")
      .eq("id", employee.id)
      .maybeSingle();
    if (selfErr) throw dbError(selfErr, "Could not load your employee record.");

    const dateLabel =
      workingDates.length === 1
        ? workingDates[0]
        : `${workingDates.length} days (${startDate} to ${endDate})`;

    if (!first || needsOwnerReview) {
      const adminEvents = insertedRequests.map((req) => ({
        request_id: req.id,
        stage_order: null,
        action: "escalated_to_admin",
        actor_role: "hr_admin" as const,
        comment: needsOwnerReview
          ? "No eligible HR / Admin approver available; escalated for owner review."
          : "All configured stages lacked an active approver; escalated to HR / Admin for decision.",
      }));
      const { error: adminEventsErr } = await db
        .from("leave_request_events")
        .insert(adminEvents);
      if (adminEventsErr)
        throw dbError(adminEventsErr, "Could not save leave request events.");

      const { data: hrAdmins, error: hrAdminsErr } = await db
        .from("user_roles")
        .select("user_id")
        .eq("role", "hr_admin");
      if (hrAdminsErr)
        throw dbError(hrAdminsErr, "Could not load HR / Admin users.");
      const hrUserIds = (hrAdmins ?? [])
        .map((r) => r.user_id as string)
        .filter((uid: string) => uid && uid !== userId);
      if (hrUserIds.length > 0) {
        await notify(
          db,
          hrUserIds.map((uid: string) => ({
            userId: uid,
            type: "approval_waiting",
            entityType: "leave_request",
            entityId: insertedRequests[0]!.id as string,
            message: `${self?.name ?? "An employee"} applied for leave for ${dateLabel} (escalated for review).`,
          })),
        );
      }
    } else {
      const approvers = await activeApproverUserIds(db, first, employee.id);
      if (approvers.length > 0) {
        await notify(
          db,
          approvers.map((uid: string) => ({
            userId: uid,
            type: "approval_waiting",
            entityType: "leave_request",
            entityId: insertedRequests[0]!.id as string,
            message: `${self?.name ?? "An employee"} applied for leave for ${dateLabel} — waiting for your decision.`,
          })),
        );
      }
    }
  } catch (postInsertErr) {
    // F87: Compensating rollback so no orphan rows are left on failure.
    // A failed undo is logged; the original error is still what gets thrown.
    // Sequential: the entries and events point at the requests.
    for (const undo of [
      () =>
        db
          .from("attendance_entries")
          .delete()
          .in("leave_request_id", insertedIds),
      () =>
        db.from("leave_request_events").delete().in("request_id", insertedIds),
      () => db.from("leave_requests").delete().in("id", insertedIds),
    ]) {
      const { error: undoErr } = await undo();
      if (undoErr)
        console.error("Could not undo a failed leave submit:", undoErr.message);
    }
    throw dbError(
      postInsertErr as { code?: string; message?: string },
      "Could not submit leave request.",
    );
  }

  return {
    ok: true as const,
    requestIds: insertedIds,
    count: insertedIds.length,
  };
}

export const submitLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      date: string;
      codeId: string;
      note?: string | null;
      slot?: "full_day" | "first_half" | "second_half";
      allowShortfall?: boolean;
    }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? "")))
        throw new Error("Invalid date.");
      if (!input?.codeId) throw new Error("Pick a status code.");
      return {
        date: input.date,
        codeId: String(input.codeId),
        note: input.note ? String(input.note).slice(0, 200) : null,
        slot: input.slot,
        allowShortfall: Boolean(input.allowShortfall),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const res = await submitLeaveRequestRangeCore({
      startDate: data.date,
      endDate: data.date,
      codeId: data.codeId,
      note: data.note,
      slot: data.slot,
      allowShortfall: data.allowShortfall,
      context,
    });
    return { ok: true as const, requestId: res.requestIds[0] };
  });

export const submitLeaveRequestRange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      startDate: string;
      endDate: string;
      codeId: string;
      note?: string | null;
      slot?: "full_day" | "first_half" | "second_half";
      allowShortfall?: boolean;
    }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.startDate ?? ""))) {
        throw new Error("Invalid start date.");
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.endDate ?? ""))) {
        throw new Error("Invalid end date.");
      }
      if (input.startDate > input.endDate) {
        throw new Error("Start date cannot be after end date.");
      }
      if (!input?.codeId) throw new Error("Pick a status code.");
      return {
        startDate: input.startDate,
        endDate: input.endDate,
        codeId: String(input.codeId),
        note: input.note ? String(input.note).slice(0, 200) : null,
        slot: input.slot,
        allowShortfall: Boolean(input.allowShortfall),
      };
    },
  )
  .handler(async ({ data, context }) => {
    return submitLeaveRequestRangeCore({
      startDate: data.startDate,
      endDate: data.endDate,
      codeId: data.codeId,
      note: data.note,
      slot: data.slot,
      allowShortfall: data.allowShortfall,
      context,
    });
  });

/* ---------------------------------------------------------------- decide */

/**
 * Compatibility adapter for callers and tests that still pass positional
 * arguments. New code calls the Leave Approval module directly.
 */
export async function processLeaveDecision(
  db: AdminClient,
  flowFns: FlowFns,
  requestId: string,
  action: "approve" | "reject",
  comment: string | null,
  approverEmployee: { id: string },
  approverRoles: Role[],
) {
  const { decide } = await import("@/lib/leave-approval.server");
  return decide(
    db,
    flowFns,
    { requestId, action, comment },
    { employeeId: approverEmployee.id, roles: approverRoles },
  );
}

export const decideLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
      convertToLwp?: boolean;
    }) => {
      if (!input?.requestId) throw new Error("Missing request.");
      if (input.action !== "approve" && input.action !== "reject")
        throw new Error("Invalid action.");
      if (
        input.action === "reject" &&
        (!input.comment || !input.comment.trim())
      ) {
        throw new Error("A reason is required to reject a request.");
      }
      return {
        requestId: String(input.requestId),
        action: input.action,
        comment: input.comment ? String(input.comment).slice(0, 300) : null,
        convertToLwp: Boolean(input.convertToLwp),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const flowFns = await flow();
    const { decide } = await import("@/lib/leave-approval.server");
    return decide(
      db,
      flowFns,
      {
        requestId: data.requestId,
        action: data.action,
        comment: data.comment,
        convertToLwp: data.convertToLwp,
      },
      { employeeId: employee.id, roles, client: supabase },
    );
  });

export const forceResolveLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
      convertToLwp?: boolean;
    }) => {
      if (!input?.requestId) throw new Error("Missing request.");
      if (input.action !== "approve" && input.action !== "reject")
        throw new Error("Invalid action.");
      const comment = input.comment ? String(input.comment).trim() : "";
      if (!comment) {
        throw new Error(
          "A reason is required to resolve a request on behalf of the approver.",
        );
      }
      return {
        requestId: String(input.requestId),
        action: input.action,
        comment: comment.slice(0, 300),
        convertToLwp: Boolean(input.convertToLwp),
      };
    },
  )
  .handler(async ({ data, context }) => {
    // Resolve on Behalf: HR decides a stuck request in place of its approver. The actor and their
    // permission come from the session, never from the input; the decision is audited in decide().
    const { supabase, userId } = context;
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");
    await requireOrgPermission(
      supabase,
      "request.approve",
      "Only HR Admins can resolve requests on behalf of an approver.",
    );

    const db = await admin();
    const flowFns = await flow();
    const { decide } = await import("@/lib/leave-approval.server");
    return decide(
      db,
      flowFns,
      {
        requestId: data.requestId,
        action: data.action,
        comment: data.comment,
        onBehalf: true,
        convertToLwp: data.convertToLwp,
      },
      { employeeId: employee.id, userId, roles, client: supabase },
    );
  });

export const batchDecideLeaveRequests = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestIds: string[];
      action: "approve" | "reject";
      comment?: string | null;
      convertToLwp?: boolean;
    }) => {
      if (!Array.isArray(input?.requestIds) || input.requestIds.length === 0) {
        throw new Error("No requests selected.");
      }
      if (input.action !== "approve" && input.action !== "reject") {
        throw new Error("Action must be either 'approve' or 'reject'.");
      }
      if (
        input.action === "reject" &&
        (!input.comment || !input.comment.trim())
      ) {
        throw new Error("A reason is required to reject requests.");
      }
      return {
        requestIds: input.requestIds.map(String),
        action: input.action,
        comment: input.comment ? String(input.comment).slice(0, 300) : null,
        convertToLwp: Boolean(input.convertToLwp),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const flowFns = await flow();
    const { decideBatch } = await import("@/lib/leave-approval.server");
    const result = await decideBatch(
      db,
      flowFns,
      data.requestIds,
      data.action,
      data.comment,
      { employeeId: employee.id, roles, client: supabase },
      data.convertToLwp,
    );
    return {
      ok: true as const,
      count: result.succeeded.length,
      succeeded: result.succeeded,
      failed: result.failed,
      total: result.total,
      action: data.action,
    };
  });

/* -------------------------------------------------------------- withdraw */

/** Pending: withdraws. Approved: files a cancellation request for an approver (L3). */
export const withdrawLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { requestId: string }) => {
    if (!input?.requestId) throw new Error("Missing request.");
    return { requestId: String(input.requestId) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const flowFns = await flow();
    const { withdraw } = await import("@/lib/leave-approval.server");
    return withdraw(
      db,
      flowFns,
      { requestId: data.requestId },
      { employeeId: employee.id, client: supabase },
    );
  });

/* ---------------------------------------------------- leave cancellation */

/** An approver decides an employee's cancellation request on an approved leave (WP 4.2). */
export const decideLeaveCancellation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) => {
      if (!input?.requestId) throw new Error("Missing request.");
      if (input.action !== "approve" && input.action !== "reject") {
        throw new Error("Unknown decision.");
      }
      return {
        requestId: String(input.requestId),
        action: input.action,
        comment: input.comment ? String(input.comment) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const flowFns = await flow();
    const { decideCancellation } = await import("@/lib/leave-approval.server");
    return decideCancellation(
      db,
      flowFns,
      { requestId: data.requestId, action: data.action, comment: data.comment },
      { employeeId: employee.id, client: supabase },
    );
  });

/* --------------------------------------------------------------- timeout */

/** Manual sweep; restricted to HR / Admin (F42). */
export const runApprovalTimeouts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId: _userId } = context;
    await requireOrgPermission(
      supabase,
      "system.health",
      "Only HR / Admin can run approval timeouts sweep.",
    );

    const db = await admin();
    const startedAt = new Date().toISOString();
    const { sweepApprovalTimeouts } = await flow();
    let advanced: number;
    try {
      advanced = await sweepApprovalTimeouts(db);
    } catch (err) {
      // Some requests could not be advanced: record the failed run, then report it.
      const { error: failedRunErr } = await db.from("cron_job_runs").insert({
        job_name: "approval_timeouts_manual",
        status: "failure",
        items_processed: 0,
        error_message: err instanceof Error ? err.message : String(err),
        started_at: startedAt,
        completed_at: new Date().toISOString(),
      });
      if (failedRunErr)
        console.error(
          "Could not record the failed approval sweep:",
          failedRunErr.message,
        );
      throw err;
    }
    const finishedAt = new Date().toISOString();

    // Record execution into cron_job_runs table
    const { error: runErr } = await db.from("cron_job_runs").insert({
      job_name: "approval_timeouts_manual",
      status: "success",
      items_processed: advanced,
      started_at: startedAt,
      completed_at: finishedAt,
    });
    if (runErr)
      console.error("Could not record the approval sweep:", runErr.message);

    return { ok: true as const, advanced };
  });

/* ------------------------------------------------- skip-level override */

/**
 * A skip-level manager can resolve a request for anyone who lists them as
 * skip-level manager, whatever stage it is sitting on. This bypasses the
 * configured route on purpose and is logged as its own action.
 */
export const overrideLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) => {
      if (!input?.requestId) throw new Error("Missing request.");
      if (input.action !== "approve" && input.action !== "reject")
        throw new Error("Invalid action.");
      if (
        input.action === "reject" &&
        (!input.comment || !input.comment.trim())
      ) {
        throw new Error("A reason is required to reject a request.");
      }
      return {
        requestId: String(input.requestId),
        action: input.action,
        comment: input.comment ? String(input.comment).slice(0, 300) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin(supabase);
    const flowFns = await flow();
    const { override } = await import("@/lib/leave-approval.server");
    return override(
      db,
      flowFns,
      {
        requestId: data.requestId,
        action: data.action,
        comment: data.comment,
      },
      { employeeId: employee.id, name: employee.name, roles },
    );
  });

/**
 * Compatibility adapter for callers and tests that still pass positional
 * arguments. New code calls the Leave Approval module directly.
 */
export async function overrideLeaveRequestCore(
  db: AdminClient,
  flowFns: FlowFns,
  requestId: string,
  action: "approve" | "reject",
  comment: string | null | undefined,
  employee: { id: string; name?: string | null },
  roles: Role[],
) {
  const { override } = await import("@/lib/leave-approval.server");
  return override(
    db,
    flowFns,
    { requestId, action, comment: comment ?? null },
    { employeeId: employee.id, name: employee.name ?? null, roles },
  );
}

/* --------------------------------------------- getRequestStageDetails (F89/F102) */

export const getRequestStageDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { requestIds: string[] }) => {
    if (!Array.isArray(input?.requestIds)) return { requestIds: [] };
    return { requestIds: input.requestIds.map(String) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee) throw new Error("Unauthorized");

    const db = await admin();
    const { data: reqs, error: reqsErr } = await db
      .from("leave_requests")
      .select("id, employee_id, chain_id, current_stage, status, date")
      .in("id", data.requestIds);
    if (reqsErr) throw dbError(reqsErr, "Could not load leave requests.");

    if (!reqs || reqs.length === 0) return {};

    const { data: allEmps, error: allEmpsErr } = await db
      .from("employees")
      .select("id, name");
    if (allEmpsErr) throw dbError(allEmpsErr, "Could not load employees.");
    const nameMap = new Map((allEmps ?? []).map((e) => [e.id, e.name]));

    const { data: events, error: eventsErr } = await db
      .from("leave_request_events")
      .select(
        "id, request_id, stage_order, action, actor_employee_id, actor_role, comment, created_at",
      )
      .in("request_id", data.requestIds)
      .order("created_at", { ascending: true });
    if (eventsErr)
      throw dbError(eventsErr, "Could not load leave request events.");

    const { data: hrAdmins, error: hrAdminsErr } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "hr_admin");
    if (hrAdminsErr)
      throw dbError(hrAdminsErr, "Could not load HR / Admin users.");
    const hrUserIds = new Set((hrAdmins ?? []).map((r) => r.user_id));
    const { data: hrEmps, error: hrEmpsErr } = await db
      .from("employees")
      .select("name, user_id")
      .in("user_id", Array.from(hrUserIds));
    if (hrEmpsErr) throw dbError(hrEmpsErr, "Could not load employees.");
    const hrNames = (hrEmps ?? []).map((e) => e.name);

    const flowFns = await flow();
    const result: Record<
      string,
      {
        requestId: string;
        events: RequestEventView[];
        hrApprovers: string[];
      }
    > = {};
    for (const req of reqs) {
      const isOwner = req.employee_id === employee.id;
      let canView =
        isOwner || (await hasOrgPermission(supabase, "people.view"));
      if (!canView && req.chain_id) {
        // Same scope the decide path uses: the approver of the current stage
        // who is allowed to act on this request's owner's team.
        const stages = await flowFns.loadStages(db, req.chain_id);
        const stage = stages.find((s) => s.stage_order === req.current_stage);
        const { canEmployeeActOnStage } =
          await import("@/lib/approval-authority.server");
        canView = stage
          ? await canEmployeeActOnStage(
              db,
              stage,
              { employeeId: employee.id, roles },
              req.employee_id,
            )
          : false;
      }
      if (!canView) throw new Error("Request not found.");

      const reqEvents = (events ?? [])
        .filter((e) => e.request_id === req.id)
        .map((e) => ({
          ...e,
          actor_name: e.actor_employee_id
            ? (nameMap.get(e.actor_employee_id) ?? null)
            : null,
        }));

      result[req.id] = {
        requestId: req.id,
        events: reqEvents,
        hrApprovers: hrNames,
      };
    }

    return result;
  });

/* ------------------------------------------- attendance report override */

/** Override reason is required (spec 5.2); trimmed, non-empty. */
function requireOverrideReason(reason: string | null | undefined): string {
  const trimmed = String(reason ?? "").trim();
  if (!trimmed) throw new Error("A reason is required for an override.");
  return trimmed;
}

/** Balance view of a cell's stored code, or null when there is no code. */
function overrideCodeRef(
  codeById: Map<string, CodeLookupRow>,
  codeId: string | null,
): OverrideCodeRef | null {
  if (!codeId) return null;
  const row = codeById.get(codeId);
  if (!row) return null;
  return {
    id: row.id,
    shortCode: row.short_code,
    requiresApproval: Boolean(row.requires_approval),
  };
}

interface AggregatedBalanceDelta {
  employeeId: string;
  year: number;
  codeId: string;
  netDays: number;
}

/** Aggregates net leave balance changes per employee, year, and code in memory (Ticket 21 / PERF-04). */
export function aggregateOverrideBalanceDeltas(
  cells: Array<{
    employeeId: string;
    date: string;
    oldCode: OverrideCodeRef | null;
    newCode: OverrideCodeRef | null;
    restoredBySupersede?: string | null;
  }>,
): AggregatedBalanceDelta[] {
  const map = new Map<string, AggregatedBalanceDelta>();
  for (const cell of cells) {
    const delta = balanceDeltaForOverride(
      cell.oldCode,
      cell.newCode,
      cell.restoredBySupersede ?? null,
    );
    const year = parseInt(cell.date.slice(0, 4), 10);
    if (delta.restore) {
      const k = `${cell.employeeId}|${year}|${delta.restore.codeId}`;
      const cur = map.get(k) ?? {
        employeeId: cell.employeeId,
        year,
        codeId: delta.restore.codeId,
        netDays: 0,
      };
      cur.netDays -= delta.restore.days;
      map.set(k, cur);
    }
    if (delta.consume) {
      const k = `${cell.employeeId}|${year}|${delta.consume.codeId}`;
      const cur = map.get(k) ?? {
        employeeId: cell.employeeId,
        year,
        codeId: delta.consume.codeId,
        netDays: 0,
      };
      cur.netDays += delta.consume.days;
      map.set(k, cur);
    }
  }
  return Array.from(map.values()).filter((d) => d.netDays !== 0);
}

/** Applies a balance delta for one changed cell. */
async function applyOverrideBalance(
  db: AdminClient,
  employeeId: string,
  date: string,
  delta: OverrideBalanceDelta,
): Promise<void> {
  const year = parseInt(date.slice(0, 4), 10);
  const { recordLeaveConsumption, restoreLeaveConsumption } =
    await import("@/lib/leave-balance.server");
  if (delta.restore) {
    await restoreLeaveConsumption(
      db,
      employeeId,
      year,
      delta.restore.days,
      delta.restore.codeId,
    );
  }
  if (delta.consume) {
    await recordLeaveConsumption(
      db,
      employeeId,
      year,
      delta.consume.days,
      delta.consume.codeId,
    );
  }
}

/** One stored attendance row for a day, as an override sees it. */
type PriorDayRow = {
  code_id: string | null;
  leave_request_id: string | null;
  slot?: string | null;
  approval_state?: string | null;
};

/**
 * Balance moves for overriding a whole day that may hold up to two half-day
 * rows. Each prior leave row gives back its own slot's weight (0.5 for a
 * half), unless a superseded approved request already gave it back; the new
 * code is charged once, as a full day. Re-saving a single full-day row with
 * the same code moves nothing. A request in restoredBySupersede (a restored approved request, or a
 * regularization, which never moved a balance) gives nothing back through its row.
 */
export function dayOverrideBalanceMoves(
  priorRows: PriorDayRow[],
  newCode: OverrideCodeRef | null,
  codeById: Map<string, CodeLookupRow>,
  restoredBySupersede: { requestIds: Set<string>; codeIds: Set<string> },
): {
  restores: { codeId: string; days: number }[];
  consume: { codeId: string; days: number } | null;
} {
  const only = priorRows.length === 1 ? priorRows[0]! : null;
  if (
    (priorRows.length === 0 && !newCode) ||
    (only &&
      (only.slot ?? "full_day") === "full_day" &&
      (only.code_id ?? null) === (newCode?.id ?? null))
  ) {
    return { restores: [], consume: null };
  }
  const restores: { codeId: string; days: number }[] = [];
  for (const row of priorRows) {
    // A pending request's row is 'applied'; its days are deducted only on approval.
    if (row.approval_state === "applied") continue;
    const oldCode = overrideCodeRef(codeById, row.code_id ?? null);
    const restore = balanceDeltaForOverride(oldCode, null).restore;
    if (!restore) continue;
    const alreadyRestored = row.leave_request_id
      ? restoredBySupersede.requestIds.has(row.leave_request_id)
      : restoredBySupersede.codeIds.has(restore.codeId);
    if (alreadyRestored) continue;
    restores.push({
      codeId: restore.codeId,
      days:
        row.slot === "first_half" || row.slot === "second_half"
          ? Math.min(restore.days, 0.5)
          : restore.days,
    });
  }
  return { restores, consume: balanceDeltaForOverride(null, newCode).consume };
}

/**
 * Marks draft payroll runs covering these dates as needing recalculation,
 * after an override or correction landed on them. Never breaks the override:
 * before migration 0134 (or on any error) it does nothing.
 */
async function flagDraftRunsForRecalc(db: AdminClient, dates: string[]) {
  try {
    const { markDraftRunsNeedRecalc } =
      await import("@/lib/attendance-correction.server");
    await markDraftRunsNeedRecalc(db, dates);
  } catch {
    // The flag is a hint for HR; the change has already been saved.
  }
}

type OverrideResult =
  import("@/lib/attendance-override-apply.server").OverrideResult;

type BalanceNeed = { employeeId: string; codeId: string; year: number };

type OpenRequestRow = {
  id: string;
  employee_id: string;
  date: string;
  status: string;
  code_id: string | null;
};

type BatchPriorRow = PriorDayRow & { employee_id: string; date: string };

/** Pending or approved leave on the given employees' days: what the override function may withdraw. */
async function openRequestsInRange(
  db: AdminClient,
  employeeIds: string[],
  minDate: string,
  maxDate: string,
): Promise<OpenRequestRow[]> {
  return fetchAll<OpenRequestRow>((from, to) =>
    db
      .from("leave_requests")
      .select("id, employee_id, date, status, code_id")
      .in("employee_id", employeeIds)
      .in("status", ["pending", "approved"])
      .gte("date", minDate)
      .lte("date", maxDate)
      .order("id")
      .range(from, to),
  );
}

/**
 * Leave balance rows the override function will move days on: approval-required
 * codes of the prior rows, approved requests being withdrawn, and the new code
 * when it needs approval. The caller creates the missing ones first.
 */
function overrideBalanceNeeds(
  cells: { employeeId: string; date: string; codeId: string | null }[],
  priorRowsByKey: Map<string, PriorDayRow[]>,
  openReqs: OpenRequestRow[],
  codeById: Map<string, CodeLookupRow>,
): BalanceNeed[] {
  const openByKey = new Map<string, OpenRequestRow[]>();
  for (const req of openReqs) {
    const key = `${req.employee_id}|${req.date}`;
    const list = openByKey.get(key);
    if (list) list.push(req);
    else openByKey.set(key, [req]);
  }
  const needs: BalanceNeed[] = [];
  for (const cell of cells) {
    const key = `${cell.employeeId}|${cell.date}`;
    const year = parseInt(cell.date.slice(0, 4), 10);
    const add = (codeId: string) =>
      needs.push({ employeeId: cell.employeeId, codeId, year });
    for (const row of priorRowsByKey.get(key) ?? []) {
      if (row.code_id && codeById.get(row.code_id)?.requires_approval)
        add(row.code_id);
    }
    for (const req of openByKey.get(key) ?? []) {
      if (req.status === "approved" && req.code_id) add(req.code_id);
    }
    if (cell.codeId && codeById.get(cell.codeId)?.requires_approval)
      add(cell.codeId);
  }
  return needs;
}

/**
 * After the override function saved: flags draft payroll runs, then updates carried-forward leave.
 * The flag goes first: a retry of a saved override sees it as unchanged and skips this step, so
 * a failed carry-forward must not stop the flag. Returns a warning when next year's leave could not be
 * updated. Callers throw it last, once the notices and credits that follow a saved override are done.
 */
export async function settleAppliedOverrides(
  db: AdminClient,
  applied: OverrideResult,
): Promise<string | null> {
  let warning: string | null = null;
  await flagDraftRunsForRecalc(
    db,
    applied.changed.map((c) => c.date),
  );
  const { recalculateCarryForward } =
    await import("@/lib/leave-balance.server");
  for (const balance of applied.balances) {
    try {
      await recalculateCarryForward(
        db,
        balance.employeeId,
        balance.codeId,
        balance.year,
      );
    } catch (err) {
      console.error("Carry-forward recalculation failed after override:", err);
      warning =
        "Attendance was saved, but next year's carried-forward leave could not be updated. Check this person's leave balance.";
    }
  }
  return warning;
}

/**
 * Raises comp-off credits for overridden cells that might earn one. The check
 * in creditCompOffIfEligible makes the final decision; this only skips calls for
 * cells that cannot qualify. A cell qualifies when its code is paid working, the
 * person has a work session that day, and that day or the next is their holiday
 * or week-off (a night shift can count for the day after). A failed credit is
 * logged and does not fail the override, which is already saved.
 */
async function creditCompOffForCells(
  db: AdminClient,
  cells: {
    employeeId: string;
    date: string;
    codeShortCode: string;
    payrollTreatment: string | null;
  }[],
): Promise<void> {
  const paid = cells.filter((c) => c.payrollTreatment === "paid_working");
  if (paid.length === 0) return;
  const employeeIds = Array.from(new Set(paid.map((c) => c.employeeId)));
  const dates = paid.map((c) => c.date).sort();
  const minDate = dates[0]!;
  const maxDate = dates[dates.length - 1]!;

  const [
    sessions,
    { data: emps, error: empsErr },
    { data: holidays, error: holidaysErr },
    { data: rules, error: rulesErr },
  ] = await Promise.all([
    fetchAll<{ employee_id: string; date: string }>((from, to) =>
      db
        .from("work_sessions")
        .select("employee_id, date")
        .in("employee_id", employeeIds)
        .gte("date", minDate)
        .lte("date", maxDate)
        .order("id")
        .range(from, to),
    ),
    db
      .from("employees")
      .select("id, team_id, location_id")
      .in("id", employeeIds),
    db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", minDate)
      .lte("date", addDaysIso(maxDate, 1)),
    db.from("salary_rules").select("*"),
  ]);
  if (empsErr) throw dbError(empsErr, "Could not load employees.");
  if (holidaysErr)
    throw dbError(holidaysErr, "Could not load company holidays.");
  if (rulesErr) throw dbError(rulesErr, "Could not load salary rules.");

  const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
  const snapshot = buildSnapshot(
    ((rules ?? []) as Tables<"salary_rules">[]).map((r) => ({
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
  const empById = new Map((emps ?? []).map((e) => [e.id, e]));
  const sessionKeys = new Set(
    sessions.map((s) => `${s.employee_id}|${s.date}`),
  );
  const holidayRows = (holidays ?? []) as LocatedHoliday[];

  for (const cell of paid) {
    if (!sessionKeys.has(`${cell.employeeId}|${cell.date}`)) continue;
    const emp = empById.get(cell.employeeId);
    const holidayDates = holidayDatesForEmployee(
      holidayRows,
      emp?.location_id ?? null,
    );
    const empRule = ruleFor(snapshot, emp?.team_id ?? null);
    const offDay = (date: string) =>
      holidayDates.has(date) ||
      isWeekOff(date, empRule.week_off_pattern, empRule.custom_week_off_days);
    if (!offDay(cell.date) && !offDay(addDaysIso(cell.date, 1))) continue;
    try {
      const { creditCompOffIfEligible } =
        await import("@/lib/leave-balance.server");
      await creditCompOffIfEligible(db, {
        employeeId: cell.employeeId,
        date: cell.date,
        codeShortCode: cell.codeShortCode,
      });
    } catch (err) {
      console.error("Comp-off credit failed after override:", err);
    }
  }
}

/** Tells the employee their day changed and refreshes draft runs. Never fails a saved change. */
async function notifySingleOverrideSaved(
  db: AdminClient,
  input: {
    employeeId: string;
    date: string;
    codeShort: string | null;
    actorRoleLabel: string;
  },
): Promise<void> {
  try {
    const { data: targetUser, error: targetUserErr } = await db
      .from("employees")
      .select("user_id")
      .eq("id", input.employeeId)
      .maybeSingle();
    if (targetUserErr)
      throw dbError(targetUserErr, "Could not load employees.");
    const { notify } = await import("@/lib/notify.server");
    await notify(db, [
      {
        userId: targetUser?.user_id ?? null,
        type: "attendance_overridden",
        entityType: "attendance_entries",
        entityId: input.employeeId,
        message: input.codeShort
          ? `Your attendance for ${input.date} was updated to ${input.codeShort} by ${input.actorRoleLabel}.`
          : `Your attendance for ${input.date} was cleared by ${input.actorRoleLabel}.`,
      },
    ]);
  } catch (err) {
    console.error("Attendance was saved, but the notification failed:", err);
  }
  try {
    const { notifyRunsReady } = await import("@/lib/notify.server");
    await notifyRunsReady(db, {
      employee_id: input.employeeId,
      date: input.date,
    });
  } catch (err) {
    console.error("Attendance was saved, but the payroll notice failed:", err);
  }
}

/** Batch version of notifySingleOverrideSaved. Never fails a saved change. */
async function notifyBatchOverrideSaved(
  db: AdminClient,
  cells: { employeeId: string; date: string }[],
  actorRoleLabel: string,
): Promise<void> {
  const changedEmpIds = Array.from(new Set(cells.map((e) => e.employeeId)));
  if (changedEmpIds.length > 0) {
    try {
      const { data: targetUsers, error: targetUsersErr } = await db
        .from("employees")
        .select("id, user_id")
        .in("id", changedEmpIds);
      if (targetUsersErr)
        throw dbError(targetUsersErr, "Could not load employees.");
      const userIdByEmp = new Map<string, string | null>(
        (targetUsers ?? []).map((u) => [u.id, u.user_id]),
      );
      const { notify } = await import("@/lib/notify.server");
      await notify(
        db,
        changedEmpIds.map((empId) => ({
          userId: userIdByEmp.get(empId) ?? null,
          type: "attendance_overridden",
          entityType: "attendance_entries",
          entityId: empId,
          message: `Your attendance was updated by ${actorRoleLabel}.`,
        })),
      );
    } catch (err) {
      console.error("Attendance was saved, but the notification failed:", err);
    }
  }

  try {
    const { notifyRunsReady } = await import("@/lib/notify.server");
    const uniquePairs = Array.from(
      new Set(cells.map((e) => `${e.employeeId}|${e.date}`)),
    );
    for (const pair of uniquePairs.slice(0, 5)) {
      const [empId, d] = pair.split("|");
      await notifyRunsReady(db, { employee_id: empId ?? "", date: d ?? "" });
    }
  } catch (err) {
    console.error("Attendance was saved, but the payroll notice failed:", err);
  }
}

/**
 * An approver or HR/Admin can overwrite an attendance entry directly from the
 * Report view. If a leave request exists on that date, it is superseded and closed.
 */
export const overrideAttendanceEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      employeeId: string;
      date: string;
      codeId: string | null;
      leaveRequestId?: string | null;
      reason?: string | null;
    }) => {
      if (!input?.employeeId || !input?.date)
        throw new Error("Missing employee or date.");
      return {
        employeeId: String(input.employeeId),
        date: String(input.date),
        codeId: input.codeId ? String(input.codeId) : null,
        leaveRequestId: input.leaveRequestId
          ? String(input.leaveRequestId)
          : null,
        reason: requireOverrideReason(input.reason),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee) throw new Error("Employee profile required.");
    if (!isAttendanceCorrector(roles))
      throw new Error(
        "Only team leads, managers, or HR can override attendance in reports.",
      );

    const db = await admin();
    const flowFns = await flow();

    // F26/F45: shared date/code/employee-scope validation.
    const { getTodayInIst: getTodayForOverride } =
      await import("@/lib/timezone");
    const overrideToday = getTodayForOverride();
    const validationServer: typeof import("@/lib/attendance-override-validation.server") =
      await import("@/lib/attendance-override-validation.server");
    const {
      assertValidOverrideDate,
      assertEmployeeEditableOnDate,
      assertNotSelfEditingPastDay,
    } = validationServer;
    const {
      assertCanCorrectAttendance,
      payrollLockState,
      supersedeLeaveRequest,
    } = await import("@/lib/attendance-correction.server");
    const { resolveActorRole } = await import("@/lib/leave-approval.server");
    assertValidOverrideDate(data.date, overrideToday);
    assertNotSelfEditingPastDay(
      employee.id,
      data.employeeId,
      data.date,
      overrideToday,
    );

    const { data: targetEmpFull, error: targetEmpFullErr } = await db
      .from("employees")
      .select(
        "id, team_id, skip_level_manager_id, join_date, exit_date, last_working_day, offboarding_status",
      )
      .eq("id", data.employeeId)
      .maybeSingle();
    if (targetEmpFullErr)
      throw dbError(targetEmpFullErr, "Could not load the employee.");
    if (!targetEmpFull) throw new Error("Employee not found.");
    assertEmployeeEditableOnDate(targetEmpFull, data.date);

    let overrideCodeShort: string | null = null;
    if (data.codeId !== null) {
      const { data: overrideCode, error: overrideCodeErr } = await db
        .from("attendance_codes")
        .select("id, short_code, archived")
        .eq("id", data.codeId)
        .maybeSingle();
      if (overrideCodeErr)
        throw dbError(overrideCodeErr, "Could not load attendance codes.");
      validationServer.assertUsableOverrideCode(overrideCode);
      overrideCodeShort = overrideCode!.short_code;
    }

    await assertCanCorrectAttendance(
      db,
      { employeeId: employee.id, roles },
      [data.employeeId],
      "You do not have permission to edit attendance for this employee.",
    );

    // Disallow edits only if this employee is actually covered by a
    // finalized or published payroll run for that date.
    const lockedState = await payrollLockState(
      db,
      [data.employeeId],
      [data.date],
    );
    if (lockedState.locked) {
      throw new Error(
        "Cannot edit attendance for a finalized or published payroll period.",
      );
    }

    // Prior cell state first. Only a changed cell is written, superseded,
    // charged to the balance and audited; re-saving the same code is a no-op.
    // A day can hold two half-day rows, so read them all rather than one.
    const { data: priorData, error: priorDataErr } = await db
      .from("attendance_entries")
      .select("code_id, leave_request_id, slot, approval_state")
      .eq("employee_id", data.employeeId)
      .eq("date", data.date);
    if (priorDataErr)
      throw dbError(priorDataErr, "Could not load attendance entries.");
    const priorRows = (priorData ?? []) as PriorDayRow[];
    const oldCodeId =
      priorRows.find((r) => (r.slot ?? "full_day") === "full_day")?.code_id ??
      priorRows[0]?.code_id ??
      null;
    if (
      (priorRows.length === 0 && data.codeId === null) ||
      (priorRows.length === 1 &&
        (priorRows[0]!.slot ?? "full_day") === "full_day" &&
        oldCodeId === data.codeId)
    ) {
      return { ok: true as const, withdrawnRequests: 0, warning: null };
    }

    // Every leave request on this day (passed in, attached to a row, or open
    // in the database). With half days there can be two.
    const targetLeaveReqIds = new Set<string>();
    if (data.leaveRequestId) targetLeaveReqIds.add(data.leaveRequestId);
    for (const row of priorRows) {
      if (row.leave_request_id) targetLeaveReqIds.add(row.leave_request_id);
    }
    if (targetLeaveReqIds.size === 0) {
      const { data: activeReqs, error: activeReqsErr } = await db
        .from("leave_requests")
        .select("id")
        .eq("employee_id", data.employeeId)
        .eq("date", data.date)
        .in("status", ["pending", "approved"]);
      if (activeReqsErr)
        throw dbError(activeReqsErr, "Could not load leave requests.");
      for (const r of (activeReqs ?? []) as { id: string }[]) {
        targetLeaveReqIds.add(r.id);
      }
    }

    const { data: cellCodes, error: cellCodesErr } = await db
      .from("attendance_codes")
      .select("id, short_code, requires_approval")
      .in(
        "id",
        [...priorRows.map((r) => r.code_id), data.codeId].filter(
          (id): id is string => !!id,
        ),
      );
    if (cellCodesErr)
      throw dbError(cellCodesErr, "Could not load attendance codes.");
    const cellCodeById = new Map<string, CodeLookupRow>(
      (cellCodes ?? []).map((c) => [c.id, c]),
    );
    const newCode = overrideCodeRef(cellCodeById, data.codeId);
    // The database function does the whole override or nothing (migration
    // 0154). Leave balance rows it needs are created first.
    const openReqs = await openRequestsInRange(
      db,
      [data.employeeId],
      data.date,
      data.date,
    );
    const { ensureOverrideBalanceRows, applyAttendanceOverrides } =
      await import("@/lib/attendance-override-apply.server");
    const { overrideRuleTags } = await import("@/lib/override-rules");
    const cellRef = {
      employeeId: data.employeeId,
      date: data.date,
      codeId: data.codeId,
    };
    await ensureOverrideBalanceRows(
      db,
      overrideBalanceNeeds(
        [cellRef],
        new Map([[`${data.employeeId}|${data.date}`, priorRows]]),
        openReqs,
        cellCodeById,
      ),
    );
    const applied = await applyAttendanceOverrides(db, {
      actorUserId: userId,
      actorEmployeeId: employee.id,
      actorRole: resolveActorRole(roles, "team_lead"),
      comment: "Superseded by attendance override",
      auditAction: "override_attendance_entry",
      cells: [
        {
          ...cellRef,
          metadata: {
            employeeId: data.employeeId,
            date: data.date,
            newCodeId: data.codeId,
            reason: data.reason,
            rules: overrideRuleTags({
              actorUserId: userId,
              actorEmployeeId: employee.id,
              actorRoles: roles,
              targetEmployeeId: data.employeeId,
              date: data.date,
              today: overrideToday,
              codeShort: overrideCodeShort,
              isPayrollLocked: lockedState.hasLockedRun,
            }),
          },
        },
      ],
    });
    if (applied) {
      if (applied.changed.length === 0)
        return { ok: true as const, withdrawnRequests: 0, warning: null };
      const warning = await settleAppliedOverrides(db, applied);
      await notifySingleOverrideSaved(db, {
        employeeId: data.employeeId,
        date: data.date,
        codeShort: overrideCodeShort,
        actorRoleLabel: actorRoleWording(roles),
      });
      return {
        ok: true as const,
        withdrawnRequests: applied.changed[0]?.withdrawnRequests ?? 0,
        warning,
      };
    }

    // Supersede attached requests. An approved request's balance is given
    // back by supersedeLeaveRequest, so note it to skip a second restore.
    const restoredBySupersede = {
      requestIds: new Set<string>(),
      codeIds: new Set<string>(),
    };
    for (const targetLeaveReqId of targetLeaveReqIds) {
      const { data: reqRow, error: reqRowErr } = await db
        .from("leave_requests")
        .select("status, code_id, request_kind")
        .eq("id", targetLeaveReqId)
        .maybeSingle();
      if (reqRowErr) throw dbError(reqRowErr, "Could not load leave requests.");
      if (reqRow?.request_kind === "regularization") {
        // Never moved a balance, so its row gives nothing back (as a restored request's does).
        restoredBySupersede.requestIds.add(targetLeaveReqId);
      } else if (reqRow?.status === "approved") {
        restoredBySupersede.requestIds.add(targetLeaveReqId);
        if (reqRow.code_id) restoredBySupersede.codeIds.add(reqRow.code_id);
      }

      const actorRole = resolveActorRole(roles, "team_lead");

      await supersedeLeaveRequest(db, flowFns, {
        requestId: targetLeaveReqId,
        actorEmployeeId: employee.id,
        actorRole,
        comment: "Superseded by attendance override",
      });
    }

    if (data.codeId === null) {
      const { error } = await db
        .from("attendance_entries")
        .delete()
        .eq("employee_id", data.employeeId)
        .eq("date", data.date);
      if (error) throw dbError(error, "Could not delete attendance entry.");
    } else {
      // An override sets the whole day: drop any half-day rows for the date,
      // then write the "full_day" slot (unique key is employee_id,date,slot).
      const { error: clearErr } = await db
        .from("attendance_entries")
        .delete()
        .eq("employee_id", data.employeeId)
        .eq("date", data.date)
        .neq("slot", "full_day");
      if (clearErr) throw dbError(clearErr, "Could not save attendance entry.");
      const { error } = await db.from("attendance_entries").upsert(
        {
          employee_id: data.employeeId,
          date: data.date,
          slot: "full_day",
          code_id: data.codeId,
          approval_state: "approved",
          leave_request_id: null,
          created_by: employee.id,
        },
        { onConflict: "employee_id,date,slot" },
      );
      if (error) throw dbError(error, "Could not save attendance entry.");
    }

    // Leave balance moves only for this changed cell (L2). Each half-day row
    // gives back 0.5; the new code is charged as a full day.
    const moves = dayOverrideBalanceMoves(
      priorRows,
      newCode,
      cellCodeById,
      restoredBySupersede,
    );
    for (const restore of moves.restores) {
      await applyOverrideBalance(db, data.employeeId, data.date, {
        restore,
        consume: null,
      });
    }
    await applyOverrideBalance(db, data.employeeId, data.date, {
      restore: null,
      consume: moves.consume,
    });

    // The draft payroll run for this date, if any, now needs recalculating.
    await flagDraftRunsForRecalc(db, [data.date]);

    // F96: one audit row for this changed cell, with the plain rule tags.
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "override_attendance_entry",
      entityType: "attendance_entries",
      entityId: `${data.employeeId}:${data.date}`,
      metadata: {
        employeeId: data.employeeId,
        date: data.date,
        oldCodeId,
        newCodeId: data.codeId,
        reason: data.reason,
        rules: overrideRuleTags({
          actorUserId: userId,
          actorEmployeeId: employee.id,
          actorRoles: roles,
          targetEmployeeId: data.employeeId,
          date: data.date,
          today: overrideToday,
          codeShort: overrideCodeShort,
          isPayrollLocked: lockedState.hasLockedRun,
        }),
      },
    });

    await notifySingleOverrideSaved(db, {
      employeeId: data.employeeId,
      date: data.date,
      codeShort: overrideCodeShort,
      actorRoleLabel: actorRoleWording(roles),
    });

    return {
      ok: true as const,
      withdrawnRequests: targetLeaveReqIds.size,
      warning: null,
    };
  });

/**
 * Bulk attendance override in Report view.
 * Performs a single round-trip validation, permissions check, and batch upsert.
 */
export const batchOverrideAttendanceEntries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      entries: Array<{
        employeeId: string;
        date: string;
        codeId: string | null;
        leaveRequestId?: string | null;
      }>;
      reason?: string | null;
    }) => {
      if (!Array.isArray(input?.entries) || input.entries.length === 0) {
        throw new Error("No entries provided.");
      }
      return {
        entries: input.entries.map((e) => ({
          employeeId: String(e.employeeId),
          date: String(e.date),
          codeId: e.codeId ? String(e.codeId) : null,
          leaveRequestId: e.leaveRequestId ? String(e.leaveRequestId) : null,
        })),
        reason: requireOverrideReason(input.reason),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee) throw new Error("Employee profile required.");
    if (!isAttendanceCorrector(roles))
      throw new Error(
        "Only team leads, managers, or HR can override attendance in reports.",
      );

    const db = await admin();
    const flowFns = await flow();

    // F26/F45: same date validation as the single-entry override, applied
    // to every row in the batch, plus a self-edit-of-own-past-day block.
    const { getTodayInIst: getTodayForBatchOverride } =
      await import("@/lib/timezone");
    const batchToday = getTodayForBatchOverride();
    const validationServer: typeof import("@/lib/attendance-override-validation.server") =
      await import("@/lib/attendance-override-validation.server");
    const {
      assertValidOverrideDate,
      assertEmployeeEditableOnDate,
      assertNotSelfEditingPastDay,
    } = validationServer;
    const {
      assertCanCorrectAttendance,
      payrollLockState,
      supersedeLeaveRequest,
    } = await import("@/lib/attendance-correction.server");
    const { resolveActorRole } = await import("@/lib/leave-approval.server");
    for (const entry of data.entries) {
      assertValidOverrideDate(entry.date, batchToday);
      assertNotSelfEditingPastDay(
        employee.id,
        entry.employeeId,
        entry.date,
        batchToday,
      );
    }

    const targetEmployeeIds = Array.from(
      new Set(data.entries.map((e) => e.employeeId)),
    );

    // F45: fetch every target employee's join/exit/archived state — needed
    // for both the scope check below and the editable-date check that
    // applies to HR too (an admin-client write must not bypass what RLS
    // migration 0030 would otherwise refuse).
    const { data: targetEmpsFull, error: targetEmpsFullErr } = await db
      .from("employees")
      .select(
        "id, team_id, skip_level_manager_id, join_date, exit_date, last_working_day, offboarding_status",
      )
      .in("id", targetEmployeeIds);
    if (targetEmpsFullErr)
      throw dbError(targetEmpsFullErr, "Could not load employees.");
    const targetEmpFullMap = new Map<string, OverrideTargetEmployee>(
      (targetEmpsFull ?? []).map((e) => [e.id, e]),
    );
    for (const entry of data.entries) {
      const emp = targetEmpFullMap.get(entry.employeeId);
      if (!emp) throw new Error("Employee not found.");
      assertEmployeeEditableOnDate(emp, entry.date);
    }

    // F26: verify every code referenced exists and isn't archived.
    const requestedCodeIds = Array.from(
      new Set(
        data.entries
          .map((e) => e.codeId)
          .filter((id): id is string => id !== null),
      ),
    );
    if (requestedCodeIds.length > 0) {
      const { data: requestedCodes, error: requestedCodesErr } = await db
        .from("attendance_codes")
        .select("id, short_code, archived")
        .in("id", requestedCodeIds);
      if (requestedCodesErr)
        throw dbError(requestedCodesErr, "Could not load attendance codes.");
      const requestedCodeMap = new Map<string, OverrideCode>(
        (requestedCodes ?? []).map((c) => [c.id, c]),
      );
      for (const codeId of requestedCodeIds) {
        validationServer.assertUsableOverrideCode(requestedCodeMap.get(codeId));
      }
    }

    await assertCanCorrectAttendance(
      db,
      { employeeId: employee.id, roles },
      targetEmployeeIds,
      "You do not have permission to edit attendance for all selected employees.",
    );

    const dates = data.entries.map((e) => e.date);
    const minDate = dates.reduce((a, b) => (a < b ? a : b));
    const maxDate = dates.reduce((a, b) => (a > b ? a : b));
    const lockedState = await payrollLockState(db, targetEmployeeIds, dates);
    if (lockedState.locked) {
      throw new Error(
        "Cannot edit attendance for a finalized or published payroll period.",
      );
    }

    // Prior state of every cell in the batch. Only cells whose code differs
    // from the stored code are written, superseded, charged and audited.
    const priorRows = await fetchAll<BatchPriorRow>((from, to) =>
      db
        .from("attendance_entries")
        .select(
          "id, employee_id, date, code_id, leave_request_id, slot, approval_state",
        )
        .in("employee_id", targetEmployeeIds)
        .gte("date", minDate)
        .lte("date", maxDate)
        .order("id")
        .range(from, to),
    );
    // A day can hold two half-day rows: keep every row for the day.
    const priorRowsByKey = new Map<string, PriorDayRow[]>();
    for (const row of priorRows) {
      const key = `${row.employee_id}|${row.date}`;
      const list = priorRowsByKey.get(key);
      if (list) list.push(row);
      else priorRowsByKey.set(key, [row]);
    }
    const priorByKey = new Map<string, PriorDayRow>(
      Array.from(priorRowsByKey.entries()).map(([key, rows]) => [
        key,
        rows.find((r) => (r.slot ?? "full_day") === "full_day") ?? rows[0]!,
      ]),
    );

    // One cell per employee and date (last one wins).
    const cells = Array.from(
      new Map(
        data.entries.map((e) => [`${e.employeeId}|${e.date}`, e]),
      ).values(),
    );
    // Unchanged only when the day holds one full-day row with the same code
    // (or nothing, and the cell is being cleared).
    const changedCells = cells.filter((e) => {
      const rows = priorRowsByKey.get(`${e.employeeId}|${e.date}`) ?? [];
      if (rows.length === 0) return e.codeId !== null;
      if (rows.length > 1) return true;
      const only = rows[0]!;
      return (
        (only.slot ?? "full_day") !== "full_day" ||
        (only.code_id ?? null) !== e.codeId
      );
    });

    // Leave requests per changed cell: client id, else the stored entries',
    // else the open requests on that date. Resolved server-side (F45).
    const cellLeaveIds = new Map<string, Set<string>>();
    const addCellLeaveId = (key: string, id: string) => {
      const set = cellLeaveIds.get(key);
      if (set) set.add(id);
      else cellLeaveIds.set(key, new Set([id]));
    };
    for (const e of changedCells) {
      const key = `${e.employeeId}|${e.date}`;
      if (e.leaveRequestId) addCellLeaveId(key, e.leaveRequestId);
      for (const row of priorRowsByKey.get(key) ?? []) {
        if (row.leave_request_id) addCellLeaveId(key, row.leave_request_id);
      }
    }
    const missingLeaveCells = changedCells.filter(
      (e) => !cellLeaveIds.has(`${e.employeeId}|${e.date}`),
    );
    if (missingLeaveCells.length > 0) {
      const missingEmpIds = Array.from(
        new Set(missingLeaveCells.map((e) => e.employeeId)),
      );
      const { data: activeReqs, error: activeReqsErr } = await db
        .from("leave_requests")
        .select("id, employee_id, date")
        .in("employee_id", missingEmpIds)
        .in("status", ["pending", "approved"])
        .gte("date", minDate)
        .lte("date", maxDate);
      if (activeReqsErr)
        throw dbError(activeReqsErr, "Could not load leave requests.");
      const missingKeys = new Set(
        missingLeaveCells.map((e) => `${e.employeeId}|${e.date}`),
      );
      for (const row of activeReqs ?? []) {
        const key = `${row.employee_id}|${row.date}`;
        if (missingKeys.has(key)) addCellLeaveId(key, row.id);
      }
    }

    // Status and code of every attached request, so an approved one's restore
    // (done inside supersedeLeaveRequest) is not repeated.
    const attachedIds = Array.from(
      new Set(
        Array.from(cellLeaveIds.values()).flatMap((set) => Array.from(set)),
      ),
    );
    const reqById = new Map<string, ReqStatusRow>();
    if (attachedIds.length > 0) {
      const { data: reqRows, error: reqRowsErr } = await db
        .from("leave_requests")
        .select("id, status, code_id, request_kind")
        .in("id", attachedIds);
      if (reqRowsErr)
        throw dbError(reqRowsErr, "Could not load leave requests.");
      for (const row of reqRows ?? []) reqById.set(row.id, row);
    }

    const { data: codes, error: codesErr } = await db
      .from("attendance_codes")
      .select("id, short_code, requires_approval, payroll_treatment");
    if (codesErr) throw dbError(codesErr, "Could not load attendance codes.");
    const codeMap = new Map<string, CodeLookupRow>(
      (codes ?? []).map((c) => [c.id, c]),
    );

    // The database function does the whole batch or nothing (migration 0154).
    // Leave balance rows it needs are created first.
    const openReqs = await openRequestsInRange(
      db,
      targetEmployeeIds,
      minDate,
      maxDate,
    );
    const { ensureOverrideBalanceRows, applyAttendanceOverrides } =
      await import("@/lib/attendance-override-apply.server");
    const { overrideRuleTags } = await import("@/lib/override-rules");
    await ensureOverrideBalanceRows(
      db,
      overrideBalanceNeeds(changedCells, priorRowsByKey, openReqs, codeMap),
    );
    const applied = await applyAttendanceOverrides(db, {
      actorUserId: userId,
      actorEmployeeId: employee.id,
      actorRole: resolveActorRole(roles, "team_lead"),
      comment: "Superseded by attendance bulk override in Report view",
      auditAction: "batch_override_attendance_entries",
      cells: changedCells.map((cell) => ({
        employeeId: cell.employeeId,
        date: cell.date,
        codeId: cell.codeId,
        metadata: {
          employeeId: cell.employeeId,
          date: cell.date,
          newCodeId: cell.codeId,
          reason: data.reason,
          rules: overrideRuleTags({
            actorUserId: userId,
            actorEmployeeId: employee.id,
            actorRoles: roles,
            targetEmployeeId: cell.employeeId,
            date: cell.date,
            today: batchToday,
            codeShort: overrideCodeRef(codeMap, cell.codeId)?.shortCode ?? null,
            isPayrollLocked: lockedState.hasLockedRun,
          }),
        },
      })),
    });
    if (applied) {
      const warning = await settleAppliedOverrides(db, applied);
      const savedKeys = new Set(
        applied.changed.map((c) => `${c.employeeId}|${c.date}`),
      );
      const saved = changedCells.filter((c) =>
        savedKeys.has(`${c.employeeId}|${c.date}`),
      );
      await creditCompOffForCells(
        db,
        saved.flatMap((c) => {
          const code = c.codeId ? codeMap.get(c.codeId) : undefined;
          return code?.short_code
            ? [
                {
                  employeeId: c.employeeId,
                  date: c.date,
                  codeShortCode: code.short_code,
                  payrollTreatment: code.payroll_treatment ?? null,
                },
              ]
            : [];
        }),
      ).catch((err) => console.error("Comp-off check skipped:", err));
      await notifyBatchOverrideSaved(db, saved, actorRoleWording(roles));
      return { ok: true as const, count: applied.changed.length, warning };
    }

    const restoredBySupersede = new Map<
      string,
      { requestIds: Set<string>; codeIds: Set<string> }
    >();
    for (const e of changedCells) {
      const key = `${e.employeeId}|${e.date}`;
      const restored = {
        requestIds: new Set<string>(),
        codeIds: new Set<string>(),
      };
      restoredBySupersede.set(key, restored);
      for (const requestId of cellLeaveIds.get(key) ?? []) {
        const req = reqById.get(requestId);
        if (req?.request_kind === "regularization") {
          restored.requestIds.add(requestId);
        } else if (req?.status === "approved") {
          restored.requestIds.add(requestId);
          if (req.code_id) restored.codeIds.add(req.code_id);
        }

        const actorRole = resolveActorRole(roles, "team_lead");
        await supersedeLeaveRequest(db, flowFns, {
          requestId,
          actorEmployeeId: employee.id,
          actorRole,
          comment: "Superseded by attendance bulk override in Report view",
        });
      }
    }

    // Split into upserts and deletes
    const toUpsert = changedCells
      .filter((e) => e.codeId !== null)
      .map((e) => ({
        employee_id: e.employeeId,
        date: e.date,
        slot: "full_day",
        code_id: e.codeId!,
        approval_state: "approved",
        leave_request_id: null,
        created_by: employee.id,
      }));

    const toDelete = changedCells.filter((e) => e.codeId === null);

    if (toUpsert.length > 0) {
      // An override sets the whole day: drop any half-day rows for each
      // overridden cell, then write the "full_day" slot.
      const withHalfDayRows = toUpsert.filter((entry) =>
        (priorRowsByKey.get(`${entry.employee_id}|${entry.date}`) ?? []).some(
          (r) => (r.slot ?? "full_day") !== "full_day",
        ),
      );
      for (const entry of withHalfDayRows) {
        const { error: clearErr } = await db
          .from("attendance_entries")
          .delete()
          .eq("employee_id", entry.employee_id)
          .eq("date", entry.date)
          .neq("slot", "full_day");
        if (clearErr)
          throw dbError(clearErr, "Could not save attendance entry.");
      }
      const { error: upsertErr } = await db
        .from("attendance_entries")
        .upsert(toUpsert, { onConflict: "employee_id,date,slot" });
      if (upsertErr)
        throw dbError(upsertErr, "Could not save attendance entry.");

      await creditCompOffForCells(
        db,
        toUpsert.flatMap((entry) => {
          const c = codeMap.get(entry.code_id);
          return c?.short_code
            ? [
                {
                  employeeId: entry.employee_id,
                  date: entry.date,
                  codeShortCode: c.short_code,
                  payrollTreatment: c.payroll_treatment ?? null,
                },
              ]
            : [];
        }),
      ).catch((err) => console.error("Comp-off check skipped:", err));
    }

    if (toDelete.length > 0) {
      const datesByEmp = new Map<string, string[]>();
      for (const item of toDelete) {
        const list = datesByEmp.get(item.employeeId);
        if (list) list.push(item.date);
        else datesByEmp.set(item.employeeId, [item.date]);
      }
      const deleted = await Promise.all(
        Array.from(datesByEmp.entries()).map(([empId, dates]) =>
          db
            .from("attendance_entries")
            .delete()
            .eq("employee_id", empId)
            .in("date", dates),
        ),
      );
      for (const { error: deleteErr } of deleted) {
        if (deleteErr)
          throw dbError(deleteErr, "Could not save attendance entry.");
      }
    }

    // Aggregate balance deltas and audit log rows in memory (PERF-04 / Ticket 21).
    const balanceDeltas = new Map<
      string,
      { employeeId: string; year: number; codeId: string; netDays: number }
    >();
    const auditRows: Array<{
      actor_user_id: string;
      action: string;
      entity_type: string;
      entity_id: string;
      metadata: Record<string, Json | undefined>;
      ip_address: null;
      user_agent: null;
    }> = [];

    for (const cell of changedCells) {
      const key = `${cell.employeeId}|${cell.date}`;
      const oldCodeId = priorByKey.get(key)?.code_id ?? null;
      const newCode = overrideCodeRef(codeMap, cell.codeId);
      const delta = dayOverrideBalanceMoves(
        (priorRowsByKey.get(key) ?? []) as PriorDayRow[],
        newCode,
        codeMap,
        restoredBySupersede.get(key) ?? {
          requestIds: new Set<string>(),
          codeIds: new Set<string>(),
        },
      );

      const year = parseInt(cell.date.slice(0, 4), 10);
      for (const restore of delta.restores) {
        const k = `${cell.employeeId}|${year}|${restore.codeId}`;
        const cur = balanceDeltas.get(k) ?? {
          employeeId: cell.employeeId,
          year,
          codeId: restore.codeId,
          netDays: 0,
        };
        cur.netDays -= restore.days;
        balanceDeltas.set(k, cur);
      }
      if (delta.consume) {
        const k = `${cell.employeeId}|${year}|${delta.consume.codeId}`;
        const cur = balanceDeltas.get(k) ?? {
          employeeId: cell.employeeId,
          year,
          codeId: delta.consume.codeId,
          netDays: 0,
        };
        cur.netDays += delta.consume.days;
        balanceDeltas.set(k, cur);
      }

      // One audit row per changed cell, with the plain rule tags.
      auditRows.push({
        actor_user_id: userId,
        action: "batch_override_attendance_entries",
        entity_type: "attendance_entries",
        entity_id: `${cell.employeeId}:${cell.date}`,
        metadata: {
          employeeId: cell.employeeId,
          date: cell.date,
          oldCodeId,
          newCodeId: cell.codeId,
          reason: data.reason,
          rules: overrideRuleTags({
            actorUserId: userId,
            actorEmployeeId: employee.id,
            actorRoles: roles,
            targetEmployeeId: cell.employeeId,
            date: cell.date,
            today: batchToday,
            codeShort: newCode?.shortCode ?? null,
            isPayrollLocked: lockedState.hasLockedRun,
          }),
        },
        ip_address: null,
        user_agent: null,
      });
    }

    // Batch apply aggregated leave balance deltas in parallel
    const { recordLeaveConsumption, restoreLeaveConsumption } =
      await import("@/lib/leave-balance.server");
    const activeDeltas = Array.from(balanceDeltas.values()).filter(
      (d) => d.netDays !== 0,
    );
    if (activeDeltas.length > 0) {
      await Promise.all(
        activeDeltas.map(async (d) => {
          if (d.netDays > 0) {
            await recordLeaveConsumption(
              db,
              d.employeeId,
              d.year,
              d.netDays,
              d.codeId,
            );
          } else {
            await restoreLeaveConsumption(
              db,
              d.employeeId,
              d.year,
              Math.abs(d.netDays),
              d.codeId,
            );
          }
        }),
      );
    }

    // Draft payroll runs covering any changed date now need recalculating.
    if (changedCells.length > 0) {
      await flagDraftRunsForRecalc(
        db,
        changedCells.map((e) => e.date),
      );
    }

    // Batch insert audit logs with a single query
    if (auditRows.length > 0 && db?.from) {
      const { error: auditError } = await db
        .from("audit_logs")
        .insert(auditRows);
      if (auditError) {
        console.error(
          "Failed to persist batch audit logs:",
          auditError.message,
        );
      }
    }

    await notifyBatchOverrideSaved(db, changedCells, actorRoleWording(roles));

    return { ok: true as const, count: changedCells.length, warning: null };
  });

/**
 * Approved leave on the day that a punch collides with. A full-day punch collides
 * with any approved leave. A half-day punch collides only with leave on the same
 * half. `null` (the Work Clock, which has no half) collides only with full-day
 * leave, so a half-day leave on the other half is left alone.
 */
export function collidingApprovedLeave<
  T extends { status?: string | null; slot?: string | null },
>(requests: T[], punchSlot: string | null): T[] {
  return requests.filter((r) => {
    if (r.status !== "approved") return false;
    const rSlot = r.slot ?? "full_day";
    if (punchSlot === null) return rSlot === "full_day";
    if (punchSlot === "full_day" || rSlot === "full_day") return true;
    return rSlot === punchSlot;
  });
}

/**
 * The one confirm-and-cancel flow for Start Day and the Work Clock: refuses with
 * LEAVE_COLLISION until the employee confirms, then withdraws the colliding leave.
 */
export async function resolveApprovedLeaveCollision(
  db: any,
  flowFns: any,
  params: {
    employeeId: string;
    requests: { id: string; status?: string | null; slot?: string | null }[];
    punchSlot: string | null;
    confirmCancelLeave: boolean;
  },
): Promise<void> {
  const colliding = collidingApprovedLeave(params.requests, params.punchSlot);
  if (colliding.length === 0) return;
  if (!params.confirmCancelLeave) {
    throw new Error(
      "LEAVE_COLLISION: You have an approved leave for today. Explicit confirmation is required to cancel your leave and start the day.",
    );
  }
  const { supersedeLeaveRequest } =
    await import("@/lib/attendance-correction.server");
  for (const req of colliding) {
    await supersedeLeaveRequest(db, flowFns, {
      requestId: req.id,
      actorEmployeeId: params.employeeId,
      actorRole: "employee",
      comment: "Superseded by employee Start Day confirmation",
    });
  }
}

/** The Work Clock's check: approved leave today that blocks a check-in until confirmed. */
export async function resolveWorkClockLeaveCollision(
  db: AdminClient,
  employeeId: string,
  date: string,
  confirmCancelLeave: boolean,
): Promise<void> {
  const { data: requests, error: requestsErr } = await db
    .from("leave_requests")
    .select("id, status, slot")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .eq("status", "approved");
  if (requestsErr) throw dbError(requestsErr, "Could not load leave requests.");
  if (collidingApprovedLeave(requests ?? [], null).length === 0) return;
  await resolveApprovedLeaveCollision(db, await flow(), {
    employeeId,
    requests: requests ?? [],
    punchSlot: null,
    confirmCancelLeave,
  });
}

export const punchAttendance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      codeId: string;
      mode: "office" | "wfh";
      confirmCancelLeave?: boolean;
      slot?: "full_day" | "first_half" | "second_half";
    }) => {
      if (!input?.codeId) throw new Error("Missing attendance code.");
      if (input.mode !== "office" && input.mode !== "wfh")
        throw new Error("Invalid punch mode.");
      const slot =
        input.slot === "first_half" || input.slot === "second_half"
          ? input.slot
          : "full_day";
      return {
        codeId: String(input.codeId),
        mode: input.mode,
        confirmCancelLeave: Boolean(input.confirmCancelLeave),
        slot,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");
    if (isArchivedStatus(employee.offboarding_status)) {
      throw new Error(
        "Account has completed settlement. Attendance is disabled.",
      );
    }

    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();
    const { checkPunchBounds } = await import("@/lib/punch-bounds");
    const bounds = checkPunchBounds(today, {
      joinDate: employee.join_date ?? null,
      lastWorkingDay: employee.last_working_day ?? employee.exit_date ?? null,
    });
    if (!bounds.allowed) {
      const boundsMessage = bounds.message;
      throw new Error(boundsMessage);
    }

    const db = await admin();
    const flowFns = await flow();

    // Validate punch target code
    const { data: punchTarget, error: punchTargetErr } = await db
      .from("attendance_codes")
      .select(
        "id, short_code, label, requires_approval, self_punchable, archived",
      )
      .eq("id", data.codeId)
      .maybeSingle();
    if (punchTargetErr)
      throw dbError(punchTargetErr, "Could not load attendance codes.");
    if (!punchTarget) throw new Error("Unknown attendance code.");
    if (punchTarget.archived) throw new Error("This code is archived.");

    const isWfhApproval = data.mode === "wfh" && punchTarget.requires_approval;
    if (punchTarget.requires_approval && !isWfhApproval) {
      throw new Error("This attendance code cannot be self-marked.");
    }
    if (!punchTarget.requires_approval && !punchTarget.self_punchable) {
      throw new Error("This attendance code cannot be self-marked.");
    }

    const { payrollLockState } =
      await import("@/lib/attendance-correction.server");
    const punchLock = await payrollLockState(db, [employee.id], [today]);
    if (punchLock.locked) {
      throw new Error(
        "Cannot punch attendance for a finalized or published payroll period.",
      );
    }

    const punchSlot = data.slot ?? "full_day";

    // Check for existing attendance entries for today with conflicting slot
    const { data: existingTodayEntries, error: existingTodayEntriesErr } =
      await db
        .from("attendance_entries")
        .select("id, slot, approval_state")
        .eq("employee_id", employee.id)
        .eq("date", today);
    if (existingTodayEntriesErr)
      throw dbError(
        existingTodayEntriesErr,
        "Could not load attendance entries.",
      );

    const conflictingEntry = (existingTodayEntries ?? []).find((e) => {
      const entrySlot = e.slot ?? "full_day";
      if (punchSlot === "full_day" || entrySlot === "full_day") return true;
      return entrySlot === punchSlot;
    });

    if (conflictingEntry) {
      throw new Error(
        `Attendance is already marked for today in ${(conflictingEntry.slot ?? "full_day").replace("_", " ")}.`,
      );
    }

    // Check for existing leave request for today
    const { data: activeRequests, error: activeRequestsErr } = await db
      .from("leave_requests")
      .select("id, status, code_id, date, slot")
      .eq("employee_id", employee.id)
      .eq("date", today)
      .in("status", ["pending", "approved"]);
    if (activeRequestsErr)
      throw dbError(activeRequestsErr, "Could not load leave requests.");

    const pendingReq = activeRequests?.find((r) => {
      if (r.status !== "pending") return false;
      const rSlot = r.slot ?? "full_day";
      if (punchSlot === "full_day" || rSlot === "full_day") return true;
      return rSlot === punchSlot;
    });
    if (pendingReq && !isWfhApproval) {
      throw new Error(
        "This day is currently awaiting leave approval. Please withdraw the request in My Requests before marking attendance.",
      );
    }

    // A full-day punch can collide with two approved half-day leaves.
    await resolveApprovedLeaveCollision(db, flowFns, {
      employeeId: employee.id,
      requests: activeRequests ?? [],
      punchSlot,
      confirmCancelLeave: data.confirmCancelLeave,
    });

    let createdLeaveId: string | null = null;
    if (isWfhApproval && !pendingReq) {
      const { data: wfhReq, error: wfhErr } = await db
        .from("leave_requests")
        .insert({
          employee_id: employee.id,
          date: today,
          code_id: data.codeId,
          slot: punchSlot,
          status: "pending",
          note: "Work From Home punch (requires approval)",
        })
        .select("id")
        .single();
      if (wfhErr) throw dbError(wfhErr, "Could not load leave requests.");
      createdLeaveId = wfhReq?.id ?? null;
    }

    // Upsert attendance entry
    const approvalState = isWfhApproval ? "applied" : "approved";
    const { error: upsertErr } = await db.from("attendance_entries").upsert(
      {
        employee_id: employee.id,
        date: today,
        code_id: data.codeId,
        slot: punchSlot,
        note: isWfhApproval ? "WFH pending approval" : null,
        approval_state: approvalState,
        leave_request_id: createdLeaveId ?? pendingReq?.id ?? null,
      },
      { onConflict: "employee_id,date,slot" },
    );
    if (upsertErr) throw dbError(upsertErr, "Could not save attendance entry.");

    // One work session per day (D5). Opening today's session is a no-op if it exists.
    const { data: todaySession, error: todaySessionErr } = await db
      .from("work_sessions")
      .select("id")
      .eq("employee_id", employee.id)
      .eq("date", today)
      .maybeSingle();
    if (todaySessionErr)
      throw dbError(todaySessionErr, "Could not load work sessions.");
    if (!todaySession) {
      const { error: sessionErr } = await db.from("work_sessions").insert({
        employee_id: employee.id,
        date: today,
        check_in_at: new Date().toISOString(),
      });
      // 23505 means a concurrent punch opened the session first: that is fine.
      if (sessionErr && sessionErr.code !== "23505")
        throw dbError(sessionErr, "Could not save work sessions.");
    }

    // Comp-off is credited at checkout / auto-checkout, once worked minutes exist.
    // The punch is saved; a failed notice must not report it as failed.
    try {
      const { notifyRunsReady } = await import("@/lib/notify.server");
      await notifyRunsReady(db, { employee_id: employee.id, date: today });
    } catch (err) {
      console.error(
        "Attendance was saved, but the payroll notice failed:",
        err,
      );
    }

    return { ok: true as const };
  });

/** Closes the employee's open Work Session for the given day, if there is one. */
export async function closeTodaysOpenSession(
  db: any,
  employeeId: string,
  date: string,
) {
  const { data: open, error: openErr } = await db
    .from("work_sessions")
    .select("id")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .is("check_out_at", null)
    .maybeSingle();
  if (openErr) throw dbError(openErr, "Could not load work sessions.");
  if (!open) return;
  const { checkOutWorkSessionCore } = await import("@/lib/worktime.functions");
  await checkOutWorkSessionCore(db, { id: employeeId }, date);
}
