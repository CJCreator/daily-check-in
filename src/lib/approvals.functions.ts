import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  pickChain,
  validateChain,
  SKIP_OVERRIDE_APPROVE,
  SKIP_OVERRIDE_REJECT,
  type ChainStage,
} from "@/lib/approval";
import { isoDate } from "@/lib/month";
import type { Role } from "@/lib/roles";
import {
  assertValidOverrideDate,
  assertUsableOverrideCode,
  assertEmployeeEditableOnDate,
  assertNotSelfEditingPastDay,
} from "@/lib/attendance-override-validation.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(fallback?: any): Promise<any> {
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

async function myContext(supabase: any, userId: string) {
  const [{ data: roleRows }, { data: employee }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase
      .from("employees")
      .select(
        "id, name, team_id, offboarding_status, last_working_day, exit_date",
      )
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  return {
    roles,
    employee: employee as {
      id: string;
      name: string | null;
      team_id: string | null;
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
  note?: string | null;
  context: { supabase: any; userId: string };
}

export async function submitLeaveRequestRangeCore({
  startDate,
  endDate,
  codeId,
  note,
  context,
}: SubmitLeaveRangeParams) {
  const { supabase, userId } = context;
  const { employee } = await myContext(supabase, userId);
  if (!employee)
    throw new Error("Your account isn't linked to an employee record.");

  if (employee.offboarding_status === "settled_and_archived") {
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

  const cur = new Date(startDate);
  const end = new Date(endDate);
  const dates: string[] = [];
  while (cur <= end) {
    dates.push(isoDate(cur));
    cur.setDate(cur.getDate() + 1);
  }

  if (dates.length === 0) throw new Error("No dates in range.");
  if (dates.length > 90)
    throw new Error("Cannot request more than 90 days of leave at once.");

  // F87: Use admin client for approver lookup, event writes, attendance upsert, notifications
  const db = await admin(context.supabase);
  const {
    loadStages,
    findActionableStage,
    recordSkips,
    activeApproverUserIds,
  } = await flow();

  // D3 / F37: Filter working days using Week-Off Pattern and Company Holidays
  const { data: holidays } = await db
    .from("company_holidays")
    .select("date")
    .in("date", dates)
    .eq("is_optional", false);
  const holidayDates = new Set((holidays ?? []).map((h: any) => h.date));

  const { data: rules } = await db.from("salary_rules").select("*");
  const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
  const snapshot = buildSnapshot(
    ((rules ?? []) as any[]).map((r) => ({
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
  const workingDates = dates.filter(
    (d) =>
      !holidayDates.has(d) &&
      !isWeekOff(d, empRule.week_off_pattern, empRule.custom_week_off_days),
  );

  if (workingDates.length === 0) {
    throw new Error("No working days in the selected date range.");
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

    const { data: coveredPayslips } = await db
      .from("payslips")
      .select("period_start, period_end")
      .eq("employee_id", employee.id)
      .lte("period_start", maxPast)
      .gte("period_end", minPast);

    if (coveredPayslips && coveredPayslips.length > 0) {
      const conflictingPast = pastDates.filter((d) =>
        coveredPayslips.some(
          (p: any) => p.period_start <= d && d <= p.period_end,
        ),
      );
      if (conflictingPast.length > 0) {
        throw new Error(
          `Cannot request leave for past date(s) (${conflictingPast.join(", ")}): a payslip has already been generated for this period.`,
        );
      }
    }
  }

  const { data: code } = await db
    .from("attendance_codes")
    .select("id, short_code, requires_approval, archived")
    .eq("id", codeId)
    .maybeSingle();
  if (!code || code.archived)
    throw new Error("That status code isn't available.");
  if (!code.requires_approval)
    throw new Error("That status code doesn't need approval.");

  const { weightOf } = await import("@/lib/attendance");
  const codeWeight = weightOf(code.short_code);

  // The team's own route for this code wins; otherwise the org-wide one.
  const { data: chainRows } = await db
    .from("approval_chains")
    .select("id, code_id, team_id")
    .eq("code_id", code.id);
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

  const { data: active } = await db
    .from("leave_requests")
    .select("id, date")
    .eq("employee_id", employee.id)
    .in("date", workingDates)
    .in("status", ["pending", "approved"]);
  if (active && active.length > 0) {
    const conflicted = active.map((a: any) => a.date).join(", ");
    throw new Error(`There is already a request for: ${conflicted}`);
  }

  // Conflict pre-check against attendance_entries
  const { data: existingEntries } = await db
    .from("attendance_entries")
    .select("date, approval_state, code_id")
    .eq("employee_id", employee.id)
    .in("date", workingDates);

  if (existingEntries && existingEntries.length > 0) {
    const conflicted = existingEntries
      .filter(
        (e: any) =>
          e.approval_state === "approved" || e.approval_state === "applied",
      )
      .map((e: any) => e.date);
    if (conflicted.length > 0) {
      throw new Error(
        `Cannot request leave: attendance is already marked for: ${conflicted.join(", ")}`,
      );
    }
  }

  // Enforce leave rule balance check if configured
  const { data: leaveRules } = await db
    .from("leave_rules")
    .select("*")
    .eq("code_id", code.id);
  const { resolveLeaveRule, getOrInitializeLeaveBalance } =
    await import("@/lib/leave-balance.server");
  const rule = resolveLeaveRule(leaveRules ?? [], code.id, employee.team_id);

  if (rule?.requires_balance_check) {
    const years = [
      ...new Set(workingDates.map((d) => parseInt(d.slice(0, 4), 10))),
    ];
    for (const yr of years) {
      const datesInYr = workingDates.filter((d) => d.startsWith(String(yr)));
      const requestedWeight = datesInYr.length * codeWeight;
      const balance = await getOrInitializeLeaveBalance(
        db,
        employee.id,
        yr,
        code.id,
      );
      const { data: pendingRequests } = await db
        .from("leave_requests")
        .select("id, date")
        .eq("employee_id", employee.id)
        .eq("code_id", code.id)
        .eq("status", "pending");

      const pendingCount = (pendingRequests ?? []).filter((r: any) =>
        r.date.startsWith(String(yr)),
      ).length;
      const available = balance.closing_balance - pendingCount * codeWeight;
      if (requestedWeight > available) {
        throw new Error(
          `Insufficient leave balance. Requested ${requestedWeight} day(s), but only ${Math.max(0, available)} day(s) available.`,
        );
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

  const insertedIds = insertedRequests.map((r: any) => r.id as string);

  try {
    // 2. Batch insert submission events
    const eventsToInsert = insertedRequests.map((req: any) => ({
      request_id: req.id,
      stage_order: null,
      action: "submitted",
      actor_employee_id: employee.id,
      comment: effectiveNote,
    }));
    const { error: eventErr } = await db
      .from("leave_request_events")
      .insert(eventsToInsert);
    if (eventErr) throw eventErr;

    // 3. Record skips for all inserted requests
    for (const req of insertedRequests) {
      await recordSkips(db, req.id, skipped);
    }

    // 4. Batch upsert attendance entries
    const entriesToUpsert = insertedRequests.map((req: any) => ({
      employee_id: employee.id,
      date: req.date,
      code_id: code.id,
      note: note ?? null,
      approval_state: "applied",
      leave_request_id: req.id,
    }));
    const { error: entryErr } = await db
      .from("attendance_entries")
      .upsert(entriesToUpsert, {
        onConflict: "employee_id,date",
      });
    if (entryErr) throw entryErr;

    // 5. Consolidated Notification
    const { notify } = await import("@/lib/notify.server");
    const { data: self } = await db
      .from("employees")
      .select("name")
      .eq("id", employee.id)
      .maybeSingle();

    const dateLabel =
      workingDates.length === 1
        ? workingDates[0]
        : `${workingDates.length} days (${startDate} to ${endDate})`;

    if (!first || needsOwnerReview) {
      const adminEvents = insertedRequests.map((req: any) => ({
        request_id: req.id,
        stage_order: null,
        action: "escalated_to_admin",
        actor_role: "hr_admin" as const,
        comment: needsOwnerReview
          ? "No eligible HR / Admin approver available; escalated for owner review."
          : "All configured stages lacked an active approver; escalated to HR / Admin for decision.",
      }));
      await db.from("leave_request_events").insert(adminEvents);

      const { data: hrAdmins } = await db
        .from("user_roles")
        .select("user_id")
        .eq("role", "hr_admin");
      const hrUserIds = (hrAdmins ?? [])
        .map((r: any) => r.user_id as string)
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
    // F87: Compensating rollback so no orphan rows are left on failure
    await db
      .from("attendance_entries")
      .delete()
      .in("leave_request_id", insertedIds);
    await db
      .from("leave_request_events")
      .delete()
      .in("request_id", insertedIds);
    await db.from("leave_requests").delete().in("id", insertedIds);
    throw postInsertErr;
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
    (input: { date: string; codeId: string; note?: string | null }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? "")))
        throw new Error("Invalid date.");
      if (!input?.codeId) throw new Error("Pick a status code.");
      return {
        date: input.date,
        codeId: String(input.codeId),
        note: input.note ? String(input.note).slice(0, 200) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const res = await submitLeaveRequestRangeCore({
      startDate: data.date,
      endDate: data.date,
      codeId: data.codeId,
      note: data.note,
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
      };
    },
  )
  .handler(async ({ data, context }) => {
    return submitLeaveRequestRangeCore({
      startDate: data.startDate,
      endDate: data.endDate,
      codeId: data.codeId,
      note: data.note,
      context,
    });
  });

/* ---------------------------------------------------------------- decide */

async function canActOnStage(
  db: AdminClient,
  stage: ChainStage,
  approver: { id: string; roles: Role[] },
  targetEmployeeId: string,
): Promise<boolean> {
  // 1. HR / Admin has global safety net override authority
  if (approver.roles.includes("hr_admin")) return true;

  const { data: target } = await db
    .from("employees")
    .select("team_id")
    .eq("id", targetEmployeeId)
    .maybeSingle();
  if (!target?.team_id) return false;

  // 2. Manager authority across managed teams (can act on manager stage OR step in for TL)
  if (
    approver.roles.includes("manager") &&
    (stage.approver_role === "manager" || stage.approver_role === "team_lead")
  ) {
    const { data: link } = await db
      .from("manager_teams")
      .select("id")
      .eq("team_id", target.team_id)
      .eq("manager_employee_id", approver.id)
      .maybeSingle();
    if (link) return true;
  }

  // 3. Team Lead authority on team_lead stage for their assigned team
  if (
    approver.roles.includes("team_lead") &&
    stage.approver_role === "team_lead"
  ) {
    const { data: team } = await db
      .from("teams")
      .select("id")
      .eq("id", target.team_id)
      .eq("lead_employee_id", approver.id)
      .maybeSingle();
    return !!team;
  }

  return false;
}

function resolveActorRole(approverRoles: Role[], fallbackRole: Role): Role {
  if (approverRoles.includes("hr_admin")) return "hr_admin";
  if (approverRoles.includes("manager")) return "manager";
  if (approverRoles.includes("team_lead")) return "team_lead";
  return fallbackRole;
}

export async function processLeaveDecision(
  db: AdminClient,
  flowFns: any,
  requestId: string,
  action: "approve" | "reject",
  comment: string | null,
  approverEmployee: { id: string },
  approverRoles: Role[],
) {
  // F90: Require non-empty reason for rejections
  if (action === "reject" && (!comment || !comment.trim())) {
    throw new Error("A reason is required to reject a request.");
  }

  const {
    loadStages,
    findActionableStage,
    recordSkips,
    syncRequest,
    activeApproverUserIds,
  } = flowFns;

  const { data: request } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id, chain_id, current_stage, status")
    .eq("id", requestId)
    .maybeSingle();
  if (!request) throw new Error("Request not found.");
  if (request.status !== "pending")
    throw new Error("This request is already resolved.");

  // F43: Cannot approve or reject your own request
  if (approverEmployee.id === request.employee_id) {
    throw new Error("You cannot approve or reject your own request.");
  }

  const { data: codeRow } = await db
    .from("attendance_codes")
    .select("short_code")
    .eq("id", request.code_id)
    .maybeSingle();
  const { weightOf } = await import("@/lib/attendance");
  const codeWeight = weightOf(codeRow?.short_code ?? "");

  let stages: any[] = [];
  let stage: any = null;
  if (request.chain_id) {
    stages = await loadStages(db, request.chain_id);
    stage = stages.find((s: any) => s.stage_order === request.current_stage);
  }

  if (!stage) {
    if (approverRoles.includes("hr_admin")) {
      const targetStatus = action === "approve" ? "approved" : "rejected";
      // CAS update first
      const { data: casUpdate, error: casErr } = await db
        .from("leave_requests")
        .update({ status: targetStatus })
        .eq("id", request.id)
        .eq("status", "pending")
        .select("id");
      if (casErr) throw casErr;
      if (!casUpdate || casUpdate.length === 0) {
        throw new Error(
          "Concurrent modification: this request was already decided by another user.",
        );
      }

      // HR Admin force-resolve fallback event inserted ONLY after successful CAS
      await db.from("leave_request_events").insert({
        request_id: request.id,
        stage_order: null,
        action: action === "approve" ? "approved" : "rejected",
        actor_employee_id: approverEmployee.id,
        actor_role: "hr_admin",
        comment: comment || "Force-resolved by HR Admin",
      });

      const { notify, notifyRunsReady, employeeUserId } =
        await import("@/lib/notify.server");
      const ownerUserId = await employeeUserId(db, request.employee_id);

      if (action === "reject") {
        const visible = await syncRequest(db, request.id, "rejected");
        await notify(db, [
          {
            userId: ownerUserId,
            type: "request_rejected",
            entityType: "leave_request",
            entityId: request.id as string,
            message: `Your leave request for ${request.date} was rejected by HR Admin: ${comment}`,
          },
        ]);
        await notifyRunsReady(
          db,
          request as { employee_id: string; date: string },
        );
        return { ok: true as const, visible_status: visible };
      }

      const visible = await syncRequest(db, request.id, "approved");
      const year = parseInt(request.date.slice(0, 4), 10);
      const { recordLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      await recordLeaveConsumption(
        db,
        request.employee_id,
        year,
        codeWeight,
        request.code_id,
      );
      await notify(db, [
        {
          userId: ownerUserId,
          type: "request_approved",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `Your leave request for ${request.date} was approved by HR Admin.`,
        },
      ]);
      await notifyRunsReady(
        db,
        request as { employee_id: string; date: string },
      );
      return { ok: true as const, visible_status: visible };
    }
    if (!request.chain_id)
      throw new Error("This request has no approval route.");
    throw new Error("This request's approval stage no longer exists.");
  }

  const allowed = await canActOnStage(
    db,
    stage,
    { id: approverEmployee.id, roles: approverRoles },
    request.employee_id,
  );
  if (!allowed) throw new Error("You can't act on this stage.");

  const actualActorRole = resolveActorRole(approverRoles, stage.approver_role);

  const { notify, notifyRunsReady, employeeUserId } =
    await import("@/lib/notify.server");
  const ownerUserId = await employeeUserId(db, request.employee_id);

  if (action === "reject") {
    // F43: Perform CAS update FIRST before writing event
    const { data: casUpdate, error: casErr } = await db
      .from("leave_requests")
      .update({ status: "rejected" })
      .eq("id", request.id)
      .eq("status", "pending")
      .eq("current_stage", request.current_stage)
      .select("id");
    if (casErr) throw casErr;
    if (!casUpdate || casUpdate.length === 0) {
      throw new Error(
        "Concurrent modification: this request was already decided or advanced by another user.",
      );
    }

    // Insert event only after CAS succeeds
    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: stage.stage_order,
      action: "rejected",
      actor_employee_id: approverEmployee.id,
      actor_role: actualActorRole,
      comment,
    });

    const visible = await syncRequest(db, request.id, "rejected");
    await notify(db, [
      {
        userId: ownerUserId,
        type: "request_rejected",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `Your leave request for ${request.date} was rejected: ${comment}`,
      },
    ]);
    await notifyRunsReady(db, request as { employee_id: string; date: string });
    return { ok: true as const, visible_status: visible };
  }

  const { stage: next, skipped } = await findActionableStage(
    db,
    stages,
    stage.stage_order + 1,
    request.employee_id,
  );
  await recordSkips(db, request.id, skipped);

  if (next) {
    // F43: Perform CAS update FIRST before writing event
    const { data: casUpdate, error: casErr } = await db
      .from("leave_requests")
      .update({
        current_stage: next.stage_order,
        stage_entered_at: new Date().toISOString(),
      })
      .eq("id", request.id)
      .eq("status", "pending")
      .eq("current_stage", request.current_stage)
      .select("id");
    if (casErr) throw casErr;
    if (!casUpdate || casUpdate.length === 0) {
      throw new Error(
        "Concurrent modification: this request was already decided or advanced by another user.",
      );
    }

    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: stage.stage_order,
      action: "approved",
      actor_employee_id: approverEmployee.id,
      actor_role: actualActorRole,
      comment,
    });

    const visible = await syncRequest(db, request.id, "pending");
    await notify(db, [
      {
        userId: ownerUserId,
        type: "request_stage",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `Your leave request for ${request.date} passed stage ${stage.stage_order} and is now with the next approver.`,
      },
    ]);
    const nextApprovers = await activeApproverUserIds(
      db,
      next,
      request.employee_id,
    );
    await notify(
      db,
      nextApprovers.map((uid: string) => ({
        userId: uid,
        type: "approval_waiting",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `A leave request for ${request.date} is waiting for your decision.`,
      })),
    );
    return { ok: true as const, visible_status: visible };
  }

  // F43: Final stage approval - perform CAS update FIRST
  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: "approved" })
    .eq("id", request.id)
    .eq("status", "pending")
    .eq("current_stage", request.current_stage)
    .select("id");
  if (casErr) throw casErr;
  if (!casUpdate || casUpdate.length === 0) {
    throw new Error(
      "Concurrent modification: this request was already decided or advanced by another user.",
    );
  }

  await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: stage.stage_order,
    action: "approved",
    actor_employee_id: approverEmployee.id,
    actor_role: actualActorRole,
    comment,
  });

  const visible = await syncRequest(db, request.id, "approved");
  const year = parseInt(request.date.slice(0, 4), 10);
  const { recordLeaveConsumption } = await import("@/lib/leave-balance.server");
  await recordLeaveConsumption(
    db,
    request.employee_id,
    year,
    codeWeight,
    request.code_id,
  );
  await notify(db, [
    {
      userId: ownerUserId,
      type: "request_approved",
      entityType: "leave_request",
      entityId: request.id as string,
      message: `Your leave request for ${request.date} was approved.`,
    },
  ]);
  await notifyRunsReady(db, request as { employee_id: string; date: string });
  return { ok: true as const, visible_status: visible };
}

export const decideLeaveRequest = createServerFn({ method: "POST" })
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
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const flowFns = await flow();
    return processLeaveDecision(
      db,
      flowFns,
      data.requestId,
      data.action,
      data.comment,
      employee,
      roles,
    );
  });

export const forceResolveLeaveRequest = createServerFn({ method: "POST" })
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
        comment: input.comment
          ? String(input.comment).slice(0, 300)
          : "Force-resolved by HR Admin",
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");
    if (!roles.includes("hr_admin"))
      throw new Error("Only HR Admins can force-resolve requests.");

    const db = await admin();
    const flowFns = await flow();
    return processLeaveDecision(
      db,
      flowFns,
      data.requestId,
      data.action,
      data.comment,
      employee,
      roles,
    );
  });

export const batchDecideLeaveRequests = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      requestIds: string[];
      action: "approve" | "reject";
      comment?: string | null;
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
    const results = await Promise.allSettled(
      data.requestIds.map((requestId) =>
        processLeaveDecision(
          db,
          flowFns,
          requestId,
          data.action,
          data.comment,
          employee,
          roles,
        ),
      ),
    );
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    results.forEach((res, idx) => {
      const id = data.requestIds[idx]!;
      if (res.status === "fulfilled") {
        succeeded.push(id);
      } else {
        failed.push({
          id,
          reason: (res.reason as any)?.message ?? String(res.reason),
        });
      }
    });
    return {
      ok: true as const,
      count: succeeded.length,
      succeeded,
      failed,
      total: data.requestIds.length,
      action: data.action,
    };
  });

/* -------------------------------------------------------------- withdraw */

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
    const { syncRequest } = await flow();
    const { data: request } = await db
      .from("leave_requests")
      .select("id, employee_id, date, status, code_id")
      .eq("id", data.requestId)
      .maybeSingle();
    if (!request || request.employee_id !== employee.id)
      throw new Error("Request not found.");
    if (request.status !== "pending" && request.status !== "approved")
      throw new Error(
        "Only a request in progress or approved can be withdrawn.",
      );

    const wasApproved = request.status === "approved";

    // CAS update to withdrawn
    const { data: casUpdate, error: casErr } = await db
      .from("leave_requests")
      .update({ status: "withdrawn" })
      .eq("id", request.id)
      .in("status", ["pending", "approved"])
      .select("id");
    if (casErr) throw casErr;
    if (!casUpdate || casUpdate.length === 0) {
      throw new Error(
        "Could not withdraw request: it may have already been updated.",
      );
    }

    await db.from("leave_request_events").insert({
      request_id: request.id,
      action: "withdrawn",
      actor_employee_id: employee.id,
    });
    await syncRequest(db, request.id, "withdrawn");

    if (wasApproved) {
      const year = parseInt(request.date.slice(0, 4), 10);
      const { data: codeRow } = await db
        .from("attendance_codes")
        .select("short_code")
        .eq("id", request.code_id)
        .maybeSingle();
      const { weightOf } = await import("@/lib/attendance");
      const weight = weightOf(codeRow?.short_code ?? "");
      const { restoreLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      await restoreLeaveConsumption(
        db,
        request.employee_id,
        year,
        weight,
        request.code_id,
      );
    }

    const { notifyRunsReady } = await import("@/lib/notify.server");
    await notifyRunsReady(db, request as { employee_id: string; date: string });
    return { ok: true as const };
  });

/* --------------------------------------------------------------- timeout */

/** Manual sweep; restricted to HR / Admin (F42). */
export const runApprovalTimeouts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { roles } = await myContext(supabase, userId);
    if (!roles.includes("hr_admin")) {
      throw new Error("Only HR / Admin can run approval timeouts sweep.");
    }

    const db = await admin();
    const startedAt = new Date().toISOString();
    const { sweepApprovalTimeouts } = await flow();
    const advanced = await sweepApprovalTimeouts(db);
    const finishedAt = new Date().toISOString();

    // Record execution into cron_job_runs table
    await db.from("cron_job_runs").insert({
      job_name: "approval_timeouts_manual",
      status: "success",
      items_processed: advanced,
      started_at: startedAt,
      completed_at: finishedAt,
    });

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
    return overrideLeaveRequestCore(
      db,
      flowFns,
      data.requestId,
      data.action,
      data.comment,
      employee,
      roles,
    );
  });

export async function overrideLeaveRequestCore(
  db: any,
  flowFns: any,
  requestId: string,
  action: "approve" | "reject",
  comment: string | null | undefined,
  employee: { id: string; name?: string | null },
  roles: Role[],
) {
  const { syncRequest } = flowFns;

  const { data: request } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id, status")
    .eq("id", requestId)
    .maybeSingle();
  if (!request) throw new Error("Request not found.");
  if (request.status !== "pending")
    throw new Error("This request is already resolved.");

  // F43: Cannot override your own request
  if (employee.id === request.employee_id) {
    throw new Error("You cannot override your own request.");
  }

  const { data: target } = await db
    .from("employees")
    .select("id, name, team_id, reporting_manager_id, skip_level_manager_id")
    .eq("id", request.employee_id)
    .maybeSingle();
  if (!target || target.skip_level_manager_id !== employee.id) {
    throw new Error("You are not the skip-level manager for this person.");
  }

  let leadEmployeeId: string | null = null;
  if (target.team_id) {
    const { data: team } = await db
      .from("teams")
      .select("lead_employee_id")
      .eq("id", target.team_id)
      .maybeSingle();
    leadEmployeeId = team?.lead_employee_id ?? null;
  }

  const approving = action === "approve";
  const recordedRole: Role = roles.includes("hr_admin")
    ? "hr_admin"
    : roles.includes("manager")
      ? "manager"
      : "team_lead";

  const targetStatus = approving ? "approved" : "rejected";

  // F43: CAS update FIRST
  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: targetStatus })
    .eq("id", request.id)
    .eq("status", "pending")
    .select("id");
  if (casErr) throw casErr;
  if (!casUpdate || casUpdate.length === 0) {
    throw new Error(
      "Concurrent modification: this request was already decided or advanced by another user.",
    );
  }

  await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: null,
    action: approving ? SKIP_OVERRIDE_APPROVE : SKIP_OVERRIDE_REJECT,
    actor_employee_id: employee.id,
    actor_role: recordedRole,
    comment: comment ?? null,
  });

  const visible = await syncRequest(db, request.id, targetStatus);
  if (approving) {
    const year = parseInt(request.date.slice(0, 4), 10);
    const { data: codeRow } = await db
      .from("attendance_codes")
      .select("short_code")
      .eq("id", request.code_id)
      .maybeSingle();
    const { weightOf } = await import("@/lib/attendance");
    const weight = weightOf(codeRow?.short_code ?? "");
    const { recordLeaveConsumption } =
      await import("@/lib/leave-balance.server");
    await recordLeaveConsumption(
      db,
      request.employee_id,
      year,
      weight,
      request.code_id,
    );
  }

  const { notify, notifyRunsReady, employeeUserId } =
    await import("@/lib/notify.server");
  const ownerUserId = await employeeUserId(db, request.employee_id);
  const notifications = [
    {
      userId: ownerUserId,
      type: approving ? "request_approved" : "request_rejected",
      entityType: "leave_request",
      entityId: request.id as string,
      message: approving
        ? `Your leave request for ${request.date} was approved by your skip-level manager.`
        : `Your leave request for ${request.date} was rejected by your skip-level manager: ${comment}`,
    },
  ];

  // Proactively notify Team Lead and Reporting Manager of skip-level override
  const bypassedEmployeeIds = new Set<string>();
  if (leadEmployeeId && leadEmployeeId !== employee.id) {
    bypassedEmployeeIds.add(leadEmployeeId);
  }
  if (
    target.reporting_manager_id &&
    target.reporting_manager_id !== employee.id
  ) {
    bypassedEmployeeIds.add(target.reporting_manager_id);
  }

  for (const bypassedId of bypassedEmployeeIds) {
    const bypassedUserId = await employeeUserId(db, bypassedId);
    if (bypassedUserId) {
      notifications.push({
        userId: bypassedUserId,
        type: "leave_override_executed",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `${employee.name ?? "A skip-level manager"} has ${approving ? "approved" : "rejected"} a leave request for ${target.name ?? "a team member"} (${request.date}) via skip-level override.`,
      });
    }
  }

  await notify(db, notifications);
  await notifyRunsReady(db, request as { employee_id: string; date: string });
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
    const { data: reqs } = await db
      .from("leave_requests")
      .select("id, employee_id, chain_id, current_stage, status, date")
      .in("id", data.requestIds);

    if (!reqs || reqs.length === 0) return {};

    const { data: allEmps } = await db.from("employees").select("id, name");
    const nameMap = new Map((allEmps ?? []).map((e: any) => [e.id, e.name]));

    const { data: events } = await db
      .from("leave_request_events")
      .select(
        "id, request_id, stage_order, action, actor_employee_id, actor_role, comment, created_at",
      )
      .in("request_id", data.requestIds)
      .order("created_at", { ascending: true });

    const { data: hrAdmins } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "hr_admin");
    const hrUserIds = new Set((hrAdmins ?? []).map((r: any) => r.user_id));
    const { data: hrEmps } = await db
      .from("employees")
      .select("name, user_id")
      .in("user_id", Array.from(hrUserIds));
    const hrNames = (hrEmps ?? []).map((e: any) => e.name);

    const result: Record<string, any> = {};
    for (const req of reqs) {
      const isOwner = req.employee_id === employee.id;
      const isPrivileged = roles.some(
        (r) => r === "manager" || r === "hr_admin" || r === "team_lead",
      );
      if (!isOwner && !isPrivileged) continue;

      const reqEvents = (events ?? [])
        .filter((e: any) => e.request_id === req.id)
        .map((e: any) => ({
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
        reason: input.reason ? String(input.reason) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee) throw new Error("Employee profile required.");
    const isApprover = roles.some(
      (r) => r === "team_lead" || r === "manager" || r === "hr_admin",
    );
    if (!isApprover)
      throw new Error(
        "Only team leads, managers, or HR can override attendance in reports.",
      );

    const db = await admin();
    const { syncRequest } = await flow();

    // F26/F45: shared date/code/employee-scope validation.
    const { getTodayInIst: getTodayForOverride } =
      await import("@/lib/timezone");
    const overrideToday = getTodayForOverride();
    assertValidOverrideDate(data.date, overrideToday);
    assertNotSelfEditingPastDay(
      employee.id,
      data.employeeId,
      data.date,
      overrideToday,
    );

    const { data: targetEmpFull } = await db
      .from("employees")
      .select(
        "id, team_id, skip_level_manager_id, join_date, exit_date, last_working_day, offboarding_status",
      )
      .eq("id", data.employeeId)
      .maybeSingle();
    if (!targetEmpFull) throw new Error("Employee not found.");
    assertEmployeeEditableOnDate(targetEmpFull, data.date);

    let overrideCodeShort: string | null = null;
    if (data.codeId !== null) {
      const { data: overrideCode } = await db
        .from("attendance_codes")
        .select("id, short_code, archived")
        .eq("id", data.codeId)
        .maybeSingle();
      assertUsableOverrideCode(overrideCode as any);
      overrideCodeShort = overrideCode!.short_code;
    }

    // Enforce role-based scoping boundaries for non-HR callers
    if (!roles.includes("hr_admin")) {
      const targetEmp = targetEmpFull;

      let allowed = false;
      if (roles.includes("manager") && targetEmp?.team_id) {
        const { data: link } = await db
          .from("manager_teams")
          .select("id")
          .eq("team_id", targetEmp.team_id)
          .eq("manager_employee_id", employee?.id)
          .maybeSingle();
        if (link) allowed = true;
      }
      if (!allowed && roles.includes("team_lead") && targetEmp?.team_id) {
        const { data: team } = await db
          .from("teams")
          .select("id")
          .eq("id", targetEmp.team_id)
          .eq("lead_employee_id", employee?.id)
          .maybeSingle();
        if (team) allowed = true;
      }
      if (
        !allowed &&
        employee?.id &&
        targetEmp?.skip_level_manager_id === employee.id
      ) {
        allowed = true;
      }
      if (!allowed) {
        throw new Error(
          "You do not have permission to edit attendance for this employee.",
        );
      }
    }

    // Disallow edits only if this employee is actually covered by a
    // finalized or published payroll run for that date.
    const { data: lockedRuns } = await db
      .from("payroll_runs")
      .select("id")
      .lte("period_start", data.date)
      .gte("period_end", data.date)
      .in("status", ["finalized", "published"]);
    if (lockedRuns && lockedRuns.length > 0) {
      const { data: lockedSlip } = await db
        .from("payslips")
        .select("id")
        .eq("employee_id", data.employeeId)
        .in(
          "payroll_run_id",
          lockedRuns.map((r: any) => r.id),
        )
        .maybeSingle();
      if (lockedSlip) {
        throw new Error(
          "Cannot edit attendance for a finalized or published payroll period.",
        );
      }
    }

    // Look up any leave request for this employee and date (passed in or in DB)
    let targetLeaveReqId = data.leaveRequestId;
    if (!targetLeaveReqId) {
      const { data: existingEntry } = await db
        .from("attendance_entries")
        .select("leave_request_id")
        .eq("employee_id", data.employeeId)
        .eq("date", data.date)
        .maybeSingle();

      if (existingEntry?.leave_request_id) {
        targetLeaveReqId = existingEntry.leave_request_id;
      } else {
        const { data: activeReq } = await db
          .from("leave_requests")
          .select("id")
          .eq("employee_id", data.employeeId)
          .eq("date", data.date)
          .in("status", ["pending", "approved"])
          .maybeSingle();
        if (activeReq) {
          targetLeaveReqId = activeReq.id;
        }
      }
    }

    // If there is an existing leave request attached, close and supersede it
    if (targetLeaveReqId) {
      const { data: existingLeaveReq } = await db
        .from("leave_requests")
        .select("id, status, date, code_id, employee_id")
        .eq("id", targetLeaveReqId)
        .maybeSingle();

      const wasApproved = existingLeaveReq?.status === "approved";

      const actorRole: Role = roles.includes("hr_admin")
        ? "hr_admin"
        : roles.includes("manager")
          ? "manager"
          : "team_lead";

      await db.from("leave_request_events").insert({
        request_id: targetLeaveReqId,
        stage_order: null,
        action: "withdrawn",
        actor_employee_id: employee?.id ?? null,
        actor_role: actorRole,
        comment: "Superseded by attendance override",
      });
      await syncRequest(db, targetLeaveReqId, "withdrawn");

      if (wasApproved && existingLeaveReq) {
        const year = parseInt(existingLeaveReq.date.slice(0, 4), 10);
        const { data: codeRow } = await db
          .from("attendance_codes")
          .select("short_code")
          .eq("id", existingLeaveReq.code_id)
          .maybeSingle();
        const { weightOf } = await import("@/lib/attendance");
        const weight = weightOf(codeRow?.short_code ?? "");
        const { restoreLeaveConsumption } =
          await import("@/lib/leave-balance.server");
        await restoreLeaveConsumption(
          db,
          existingLeaveReq.employee_id,
          year,
          weight,
          existingLeaveReq.code_id,
        );
      }
    }

    // F96: capture the prior code (for the audit row) before writing.
    const { data: priorEntry } = await db
      .from("attendance_entries")
      .select("code_id")
      .eq("employee_id", data.employeeId)
      .eq("date", data.date)
      .maybeSingle();
    const oldCodeId = (priorEntry as any)?.code_id ?? null;

    if (data.codeId === null) {
      const { error } = await db
        .from("attendance_entries")
        .delete()
        .eq("employee_id", data.employeeId)
        .eq("date", data.date);
      if (error) throw error;
    } else {
      const { error } = await db.from("attendance_entries").upsert(
        {
          employee_id: data.employeeId,
          date: data.date,
          code_id: data.codeId,
          approval_state: "approved",
          leave_request_id: null,
          created_by: employee.id,
        },
        { onConflict: "employee_id,date" },
      );
      if (error) throw error;

      // F39: Deduct leave balance if new code requires approval
      const { data: newCode } = await db
        .from("attendance_codes")
        .select("id, short_code, requires_approval")
        .eq("id", data.codeId)
        .maybeSingle();

      if (newCode?.requires_approval) {
        const year = parseInt(data.date.slice(0, 4), 10);
        const { weightOf } = await import("@/lib/attendance");
        const weight = weightOf(newCode.short_code);
        const { recordLeaveConsumption } =
          await import("@/lib/leave-balance.server");
        await recordLeaveConsumption(
          db,
          data.employeeId,
          year,
          weight,
          newCode.id,
        );
      }
    }

    // F96: an approver's correction previously left no audit trail and no
    // notice to the employee whose day was changed.
    if (oldCodeId !== data.codeId) {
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
        },
      });

      // TypeSafe Opportunity #2: Check override integrity and silently record audit alert if flagged
      try {
        const { auditCheckOverrideIntegrity } =
          await import("@/lib/override-integrity.server");
        await auditCheckOverrideIntegrity(db, {
          actorUserId: userId,
          actorEmployeeId: employee.id,
          actorRoles: roles,
          targetEmployeeId: data.employeeId,
          date: data.date,
          today: overrideToday,
          codeShort: overrideCodeShort,
          reason: data.reason,
          isPayrollRunOpen: Boolean(lockedRuns && lockedRuns.length > 0),
        });
      } catch {
        // Non-blocking integrity check
      }

      const actorRoleLabel = roles.includes("hr_admin")
        ? "HR / Admin"
        : roles.includes("manager")
          ? "your manager"
          : "your team lead";
      const { data: targetUser } = await db
        .from("employees")
        .select("user_id")
        .eq("id", data.employeeId)
        .maybeSingle();
      const { notify } = await import("@/lib/notify.server");
      await notify(db, [
        {
          userId: (targetUser as any)?.user_id ?? null,
          type: "attendance_overridden",
          entityType: "attendance_entries",
          entityId: data.employeeId,
          message: overrideCodeShort
            ? `Your attendance for ${data.date} was updated to ${overrideCodeShort} by ${actorRoleLabel}.`
            : `Your attendance for ${data.date} was cleared by ${actorRoleLabel}.`,
        },
      ]);
    }

    const { notifyRunsReady } = await import("@/lib/notify.server");
    await notifyRunsReady(db, {
      employee_id: data.employeeId,
      date: data.date,
    });

    return { ok: true as const };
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
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee, roles } = await myContext(supabase, userId);
    if (!employee) throw new Error("Employee profile required.");
    const isApprover = roles.some(
      (r) => r === "team_lead" || r === "manager" || r === "hr_admin",
    );
    if (!isApprover)
      throw new Error(
        "Only team leads, managers, or HR can override attendance in reports.",
      );

    const db = await admin();
    const { syncRequest } = await flow();

    // F26/F45: same date validation as the single-entry override, applied
    // to every row in the batch, plus a self-edit-of-own-past-day block.
    const { getTodayInIst: getTodayForBatchOverride } =
      await import("@/lib/timezone");
    const batchToday = getTodayForBatchOverride();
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
    const { data: targetEmpsFull } = await db
      .from("employees")
      .select(
        "id, team_id, skip_level_manager_id, join_date, exit_date, last_working_day, offboarding_status",
      )
      .in("id", targetEmployeeIds);
    const targetEmpFullMap = new Map<string, any>(
      (targetEmpsFull ?? []).map((e: any) => [e.id, e]),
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
      const { data: requestedCodes } = await db
        .from("attendance_codes")
        .select("id, short_code, archived")
        .in("id", requestedCodeIds);
      const requestedCodeMap = new Map<string, any>(
        (requestedCodes ?? []).map((c: any) => [c.id, c]),
      );
      for (const codeId of requestedCodeIds) {
        assertUsableOverrideCode(requestedCodeMap.get(codeId));
      }
    }

    // Verify permissions for all target employees
    if (!roles.includes("hr_admin")) {
      const targetEmpMap = targetEmpFullMap;

      const [{ data: managerTeams }, { data: leadTeams }] = await Promise.all([
        roles.includes("manager")
          ? db
              .from("manager_teams")
              .select("team_id")
              .eq("manager_employee_id", employee.id)
          : Promise.resolve({ data: [] }),
        roles.includes("team_lead")
          ? db.from("teams").select("id").eq("lead_employee_id", employee.id)
          : Promise.resolve({ data: [] }),
      ]);

      const managedTeamSet = new Set(
        (managerTeams ?? []).map((m: any) => m.team_id),
      );
      const leadTeamSet = new Set((leadTeams ?? []).map((t: any) => t.id));

      for (const empId of targetEmployeeIds) {
        const targetEmp = targetEmpMap.get(empId);
        let allowed = false;
        if (targetEmp?.team_id) {
          if (
            managedTeamSet.has(targetEmp.team_id) ||
            leadTeamSet.has(targetEmp.team_id)
          ) {
            allowed = true;
          }
        }
        if (!allowed && targetEmp?.skip_level_manager_id === employee.id) {
          allowed = true;
        }
        if (!allowed) {
          throw new Error(
            "You do not have permission to edit attendance for all selected employees.",
          );
        }
      }
    }

    // Check locked runs for all affected dates and employees in a single query
    const dates = data.entries.map((e) => e.date);
    const minDate = dates.reduce((a, b) => (a < b ? a : b));
    const maxDate = dates.reduce((a, b) => (a > b ? a : b));

    const { data: lockedRuns } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end")
      .lte("period_start", maxDate)
      .gte("period_end", minDate)
      .in("status", ["finalized", "published"]);

    if (lockedRuns && lockedRuns.length > 0) {
      const lockedRunIds = lockedRuns.map((r: any) => r.id);
      const { data: lockedSlips } = await db
        .from("payslips")
        .select("payroll_run_id, employee_id")
        .in("employee_id", targetEmployeeIds)
        .in("payroll_run_id", lockedRunIds);

      if (lockedSlips && lockedSlips.length > 0) {
        const lockedKeys = new Set(
          lockedSlips.map((s: any) => `${s.payroll_run_id}:${s.employee_id}`),
        );
        for (const entry of data.entries) {
          for (const run of lockedRuns) {
            if (
              entry.date >= run.period_start &&
              entry.date <= run.period_end &&
              lockedKeys.has(`${run.id}:${entry.employeeId}`)
            ) {
              throw new Error(
                "Cannot edit attendance for a finalized or published payroll period.",
              );
            }
          }
        }
      }
    }

    // F45: resolve which entries supersede a leave request *server-side*
    // instead of trusting the client to send leaveRequestId — the single-
    // entry override already does this lookup; the batch path previously
    // only superseded a request when the client happened to pass its id.
    const entriesMissingLeaveId = data.entries.filter((e) => !e.leaveRequestId);
    const resolvedLeaveIdByKey = new Map<string, string>();
    if (entriesMissingLeaveId.length > 0) {
      const missingEmpIds = Array.from(
        new Set(entriesMissingLeaveId.map((e) => e.employeeId)),
      );
      const [{ data: existingEntries }, { data: activeReqs }] =
        await Promise.all([
          db
            .from("attendance_entries")
            .select("employee_id, date, leave_request_id")
            .in("employee_id", missingEmpIds)
            .gte("date", minDate)
            .lte("date", maxDate),
          db
            .from("leave_requests")
            .select("id, employee_id, date")
            .in("employee_id", missingEmpIds)
            .in("status", ["pending", "approved"])
            .gte("date", minDate)
            .lte("date", maxDate),
        ]);
      for (const row of (existingEntries ?? []) as any[]) {
        if (row.leave_request_id) {
          resolvedLeaveIdByKey.set(
            `${row.employee_id}|${row.date}`,
            row.leave_request_id,
          );
        }
      }
      for (const row of (activeReqs ?? []) as any[]) {
        const key = `${row.employee_id}|${row.date}`;
        if (!resolvedLeaveIdByKey.has(key)) {
          resolvedLeaveIdByKey.set(key, row.id);
        }
      }
    }
    const resolvedEntries = data.entries.map((e) => ({
      ...e,
      leaveRequestId:
        e.leaveRequestId ??
        resolvedLeaveIdByKey.get(`${e.employeeId}|${e.date}`) ??
        null,
    }));

    // Process superseded leave requests in batch
    const requestsToSupersede = resolvedEntries.filter((e) => e.leaveRequestId);
    if (requestsToSupersede.length > 0) {
      const supersededIds = requestsToSupersede.map((e) => e.leaveRequestId!);
      const { data: supersededReqs } = await db
        .from("leave_requests")
        .select("id, status, date, code_id, employee_id")
        .in("id", supersededIds);

      const actorRole: Role = roles.includes("hr_admin")
        ? "hr_admin"
        : roles.includes("manager")
          ? "manager"
          : "team_lead";

      const events = requestsToSupersede.map((e) => ({
        request_id: e.leaveRequestId!,
        stage_order: null,
        action: "withdrawn" as const,
        actor_employee_id: employee?.id ?? null,
        actor_role: actorRole,
        comment: "Superseded by attendance bulk override in Report view",
      }));
      await db.from("leave_request_events").insert(events);

      for (const e of requestsToSupersede) {
        await syncRequest(db, e.leaveRequestId!, "withdrawn");
      }

      // F39: Restore leave consumption for any approved requests that were superseded
      const { restoreLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      const { weightOf } = await import("@/lib/attendance");
      const { data: codes } = await db
        .from("attendance_codes")
        .select("id, short_code");
      const shortById = new Map<string, string>(
        (codes ?? []).map((c: any) => [c.id, c.short_code]),
      );

      for (const req of (supersededReqs ?? []).filter(
        (r: any) => r.status === "approved",
      )) {
        const year = parseInt(req.date.slice(0, 4), 10);
        const short = shortById.get(req.code_id) ?? "";
        const weight = weightOf(short);
        await restoreLeaveConsumption(
          db,
          req.employee_id,
          year,
          weight,
          req.code_id,
        );
      }
    }

    // Split into upserts and deletes
    const toUpsert = data.entries
      .filter((e) => e.codeId !== null)
      .map((e) => ({
        employee_id: e.employeeId,
        date: e.date,
        code_id: e.codeId!,
        approval_state: "approved",
        leave_request_id: null,
        created_by: employee.id,
      }));

    const toDelete = data.entries.filter((e) => e.codeId === null);

    if (toUpsert.length > 0) {
      const { error: upsertErr } = await db
        .from("attendance_entries")
        .upsert(toUpsert, { onConflict: "employee_id,date" });
      if (upsertErr) throw upsertErr;

      const { data: codes } = await db
        .from("attendance_codes")
        .select("id, short_code, requires_approval");
      const codeMap = new Map<string, any>(
        (codes ?? []).map((c: any) => [c.id, c]),
      );
      const { creditCompOffIfEligible, recordLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      const { weightOf } = await import("@/lib/attendance");

      for (const entry of toUpsert) {
        const c = codeMap.get(entry.code_id);
        if (c?.short_code) {
          await creditCompOffIfEligible(db, {
            employeeId: entry.employee_id,
            date: entry.date,
            codeShortCode: c.short_code,
          });
        }
        if (c?.requires_approval) {
          const year = parseInt(entry.date.slice(0, 4), 10);
          const weight = weightOf(c.short_code);
          await recordLeaveConsumption(
            db,
            entry.employee_id,
            year,
            weight,
            c.id,
          );
        }
      }
    }

    if (toDelete.length > 0) {
      const datesByEmp = new Map<string, string[]>();
      for (const item of toDelete) {
        const list = datesByEmp.get(item.employeeId);
        if (list) list.push(item.date);
        else datesByEmp.set(item.employeeId, [item.date]);
      }
      await Promise.all(
        Array.from(datesByEmp.entries()).map(([empId, dates]) =>
          db
            .from("attendance_entries")
            .delete()
            .eq("employee_id", empId)
            .in("date", dates),
        ),
      );
    }

    // F96: one audit row per changed cell, and one notification per
    // affected employee (not per cell — a bulk edit shouldn't spam them).
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "batch_override_attendance_entries",
      entityType: "attendance_entries",
      entityId: null,
      metadata: {
        count: data.entries.length,
        employeeIds: targetEmployeeIds,
        dates: Array.from(new Set(data.entries.map((e) => e.date))),
      },
    });

    // TypeSafe Opportunity #2: Check batch override integrity
    try {
      const { auditCheckOverrideIntegrity } =
        await import("@/lib/override-integrity.server");
      for (const entry of data.entries.slice(0, 5)) {
        await auditCheckOverrideIntegrity(db, {
          actorUserId: userId,
          actorEmployeeId: employee.id,
          actorRoles: roles,
          targetEmployeeId: entry.employeeId,
          date: entry.date,
          today: batchToday,
          codeShort: entry.codeId
            ? (codeMap.get(entry.codeId)?.short_code ?? null)
            : null,
          reason: "Batch report override",
          isPayrollRunOpen: Boolean(lockedRuns && lockedRuns.length > 0),
        });
      }
    } catch {
      // Non-blocking integrity check
    }

    const actorRoleLabel = roles.includes("hr_admin")
      ? "HR / Admin"
      : roles.includes("manager")
        ? "your manager"
        : "your team lead";
    const { data: targetUsers } = await db
      .from("employees")
      .select("id, user_id")
      .in("id", targetEmployeeIds);
    const userIdByEmp = new Map<string, string | null>(
      (targetUsers ?? []).map((u: any) => [u.id, u.user_id]),
    );
    const { notify } = await import("@/lib/notify.server");
    await notify(
      db,
      targetEmployeeIds.map((empId) => ({
        userId: userIdByEmp.get(empId) ?? null,
        type: "attendance_overridden",
        entityType: "attendance_entries",
        entityId: empId,
        message: `Your attendance was updated by ${actorRoleLabel}.`,
      })),
    );

    // Trigger run notification for affected dates
    const { notifyRunsReady } = await import("@/lib/notify.server");
    const uniquePairs = Array.from(
      new Set(data.entries.map((e) => `${e.employeeId}|${e.date}`)),
    );
    const samples = uniquePairs.slice(0, 5);
    for (const pair of samples) {
      const [empId, d] = pair.split("|");
      await notifyRunsReady(db, { employee_id: empId ?? "", date: d ?? "" });
    }

    return { ok: true as const, count: data.entries.length };
  });

export const punchAttendance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { codeId: string; mode: "office" | "wfh" }) => {
    if (!input?.codeId) throw new Error("Missing attendance code.");
    if (input.mode !== "office" && input.mode !== "wfh")
      throw new Error("Invalid punch mode.");
    return { codeId: String(input.codeId), mode: input.mode };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee)
      throw new Error("Your account isn't linked to an employee record.");
    if (employee.offboarding_status === "settled_and_archived") {
      throw new Error(
        "Account has completed settlement. Attendance is disabled.",
      );
    }

    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();

    const db = await admin();
    const { syncRequest } = await flow();

    // F17: `mode` was validated but never actually used to restrict which
    // code a 1-tap punch may write — an employee could punch any code
    // (including approval-required leave codes) straight to "approved".
    // Only a code explicitly marked self-punchable (Present/WFH/OD-style
    // codes) may be written here; a database trigger (migration 0036)
    // enforces the same rule for any direct client write.
    const { data: punchTarget } = await db
      .from("attendance_codes")
      .select("id, requires_approval, self_punchable, archived")
      .eq("id", data.codeId)
      .maybeSingle();
    if (!punchTarget) throw new Error("Unknown attendance code.");
    if (punchTarget.archived) throw new Error("This code is archived.");
    if (punchTarget.requires_approval || !punchTarget.self_punchable) {
      throw new Error("This attendance code cannot be self-marked.");
    }

    // Finalized/published payroll check
    const { data: lockedRuns } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end")
      .lte("period_start", today)
      .gte("period_end", today)
      .in("status", ["finalized", "published"]);
    if (lockedRuns && lockedRuns.length > 0) {
      const { data: lockedSlip } = await db
        .from("payslips")
        .select("id")
        .eq("employee_id", employee.id)
        .in(
          "payroll_run_id",
          lockedRuns.map((r: any) => r.id),
        )
        .maybeSingle();
      if (lockedSlip) {
        throw new Error(
          "Cannot punch attendance for a finalized or published payroll period.",
        );
      }
    }

    // Check for existing leave request for today
    const { data: activeRequests } = await db
      .from("leave_requests")
      .select("id, status, code_id, date")
      .eq("employee_id", employee.id)
      .eq("date", today)
      .in("status", ["pending", "approved"]);

    const pendingReq = activeRequests?.find((r: any) => r.status === "pending");
    if (pendingReq) {
      throw new Error(
        "This day is currently awaiting leave approval. Please withdraw the request in My Requests before marking attendance.",
      );
    }

    const approvedReq = activeRequests?.find(
      (r: any) => r.status === "approved",
    );
    if (approvedReq) {
      await db.from("leave_request_events").insert({
        request_id: approvedReq.id,
        stage_order: null,
        action: "withdrawn",
        actor_employee_id: employee.id,
        actor_role: "employee",
        comment: "Superseded by 1-tap attendance punch",
      });
      await syncRequest(db, approvedReq.id, "withdrawn");

      // F39: Restore leave consumption when punch supersedes approved leave
      const year = parseInt(approvedReq.date.slice(0, 4), 10);
      const { data: codeRow } = await db
        .from("attendance_codes")
        .select("short_code")
        .eq("id", approvedReq.code_id)
        .maybeSingle();
      const { weightOf } = await import("@/lib/attendance");
      const weight = weightOf(codeRow?.short_code ?? "");
      const { restoreLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      await restoreLeaveConsumption(
        db,
        employee.id,
        year,
        weight,
        approvedReq.code_id,
      );
    }

    // Upsert attendance entry
    const { error: upsertErr } = await db.from("attendance_entries").upsert(
      {
        employee_id: employee.id,
        date: today,
        code_id: data.codeId,
        note: null,
        approval_state: "approved",
        leave_request_id: null,
      },
      { onConflict: "employee_id,date" },
    );
    if (upsertErr) throw upsertErr;

    // Work session insert if not already open
    const { data: existingSession } = await db
      .from("work_sessions")
      .select("id")
      .eq("employee_id", employee.id)
      .eq("date", today)
      .maybeSingle();
    if (!existingSession) {
      await db.from("work_sessions").insert({
        employee_id: employee.id,
        date: today,
        check_in_at: new Date().toISOString(),
      });
    }

    const { data: punchCode } = await db
      .from("attendance_codes")
      .select("short_code")
      .eq("id", data.codeId)
      .maybeSingle();
    if (punchCode?.short_code) {
      const { creditCompOffIfEligible } =
        await import("@/lib/leave-balance.server");
      await creditCompOffIfEligible(db, {
        employeeId: employee.id,
        date: today,
        codeShortCode: punchCode.short_code,
      });
    }

    const { notifyRunsReady } = await import("@/lib/notify.server");
    await notifyRunsReady(db, { employee_id: employee.id, date: today });

    return { ok: true as const };
  });

export const clearAttendanceEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { date: string }) => {
    if (!input?.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      throw new Error("Invalid date.");
    }
    return { date: input.date };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }
    if (employee.offboarding_status === "settled_and_archived") {
      throw new Error(
        "Account has completed settlement. Attendance is disabled.",
      );
    }

    const db = await admin();

    // Check if entry exists and whether it's part of a leave request
    const { data: entry } = await db
      .from("attendance_entries")
      .select("id, leave_request_id, date, code_id")
      .eq("employee_id", employee.id)
      .eq("date", data.date)
      .maybeSingle();

    if (!entry) {
      return { ok: true as const };
    }

    if (entry.leave_request_id) {
      throw new Error(
        "This day is part of a request — withdraw it from My Requests.",
      );
    }

    // Finalized/published payroll check
    const { data: lockedRuns } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end")
      .lte("period_start", data.date)
      .gte("period_end", data.date)
      .in("status", ["finalized", "published"]);
    if (lockedRuns && lockedRuns.length > 0) {
      const { data: lockedSlip } = await db
        .from("payslips")
        .select("id")
        .eq("employee_id", employee.id)
        .in(
          "payroll_run_id",
          lockedRuns.map((r: any) => r.id),
        )
        .maybeSingle();
      if (lockedSlip) {
        throw new Error(
          "Cannot clear attendance for a finalized or published payroll period.",
        );
      }
    }

    const { error: delErr } = await db
      .from("attendance_entries")
      .delete()
      .eq("employee_id", employee.id)
      .eq("date", data.date);
    if (delErr) throw delErr;

    return { ok: true as const };
  });

/**
 * TypeSafe Opportunity #1: Evaluates leave requests and notes for risk and sentiment.
 */
export const assessLeaveRiskBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (
      items: Array<{
        id: string;
        note?: string | null;
        code?: string | null;
      }>,
    ) => items,
  )
  .handler(async ({ data }) => {
    const { assessLeaveRisk } = await import("@/lib/leave-risk.server");
    return assessLeaveRisk(data);
  });

/**
 * TypeSafe Opportunity #3: Evaluates coverage conflict severities for pending requests.
 */
export const assessCoverageSeveritiesBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (
      items: Array<{
        requestId: string;
        teamSize: number;
        approvedOutCount: number;
        pendingCount: number;
        isMonthEnd?: boolean;
      }>,
    ) => items,
  )
  .handler(async ({ data }) => {
    const { assessCoverageSeverities } =
      await import("@/lib/coverage-severity.server");
    return assessCoverageSeverities(data);
  });
