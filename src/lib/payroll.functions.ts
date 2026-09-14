import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { monthRange, monthLabel } from "@/lib/month";
import {
  buildSnapshot,
  computePayslip,
  round2,
  ruleFor,
  type RuleSnapshot,
  type SalaryRule,
} from "@/lib/payroll";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function requireHr(context: any) {
  const { supabase, userId } = context;
  const [{ data: roleRows }, { data: employee }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.from("employees").select("id").eq("user_id", userId).maybeSingle(),
  ]);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin")) throw new Error("Only HR / Admin can do this.");
  return { employeeId: (employee?.id as string | undefined) ?? null };
}

function dayCount(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/* --------------------------------------------------------- base salary */

export const listBaseSalaries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireHr(context);
    const db = await admin();
    const { data } = await db.from("employees").select("id, base_salary");
    const map: Record<string, number | null> = {};
    for (const row of (data ?? []) as { id: string; base_salary: number | null }[]) {
      map[row.id] = row.base_salary === null ? null : Number(row.base_salary);
    }
    return map;
  });

export const setBaseSalary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { employeeId: string; amount: number | null }) => {
    if (!input?.employeeId) throw new Error("Missing employee.");
    const amount =
      input.amount === null || input.amount === undefined || Number.isNaN(Number(input.amount))
        ? null
        : Number(input.amount);
    if (amount !== null && (amount < 0 || amount > 1_000_000_000)) throw new Error("Enter a valid amount.");
    return { employeeId: String(input.employeeId), amount };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { error } = await db
      .from("employees")
      .update({ base_salary: data.amount })
      .eq("id", data.employeeId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ------------------------------------------------------------- scoping */

async function scopeEmployees(db: AdminClient, teamId: string | null) {
  let q = db.from("employees").select("id, name, team_id, join_date, active, base_salary").eq("active", true);
  if (teamId) q = q.eq("team_id", teamId);
  const { data } = await q.order("name");
  return (data ?? []) as {
    id: string;
    name: string;
    team_id: string | null;
    join_date: string;
    active: boolean;
    base_salary: number | null;
  }[];
}

async function loadRun(db: AdminClient, runId: string) {
  const { data } = await db.from("payroll_runs").select("*").eq("id", runId).maybeSingle();
  if (!data) throw new Error("Payroll run not found.");
  return data as any;
}

async function blockersFor(db: AdminClient, run: any) {
  const employees = await scopeEmployees(db, run.team_id);
  const ids = employees.map((e) => e.id);
  if (ids.length === 0) return [];

  const { data: requests } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id, visible_status, status")
    .in("employee_id", ids)
    .eq("visible_status", "applied")
    .gte("date", run.period_start)
    .lte("date", run.period_end);

  const { data: overrides } = await db
    .from("payroll_run_overrides")
    .select("leave_request_id")
    .eq("payroll_run_id", run.id);
  const overridden = new Set((overrides ?? []).map((o: any) => o.leave_request_id as string));

  const nameById = new Map(employees.map((e) => [e.id, e.name]));
  return ((requests ?? []) as any[])
    .filter((r) => !overridden.has(r.id))
    .map((r) => ({
      id: r.id as string,
      employee_id: r.employee_id as string,
      employee_name: nameById.get(r.employee_id) ?? "—",
      date: r.date as string,
      code_id: r.code_id as string,
    }));
}

/* -------------------------------------------------------- payroll runs */

export const createPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { month: string; teamId?: string | null }) => {
    if (!/^\d{4}-\d{2}$/.test(String(input?.month ?? ""))) throw new Error("Pick a month.");
    return { month: input.month, teamId: input.teamId ? String(input.teamId) : null };
  })
  .handler(async ({ data, context }) => {
    const { employeeId } = await requireHr(context);
    const db = await admin();
    const { from, to } = monthRange(data.month);

    let existingQuery = db.from("payroll_runs").select("id").eq("period_start", from);
    existingQuery = data.teamId
      ? existingQuery.eq("team_id", data.teamId)
      : existingQuery.is("team_id", null);
    const { data: existing } = await existingQuery.maybeSingle();
    if (existing) throw new Error("A run already exists for that period and team.");

    const { data: rules } = await db.from("salary_rules").select("*");
    const snapshot = buildSnapshot(((rules ?? []) as any[]).map((r) => ({
      id: r.id,
      team_id: r.team_id,
      standard_days_per_period: Number(r.standard_days_per_period),
      cl_monthly_allowance: Number(r.cl_monthly_allowance),
      late_arrivals_per_lop: Number(r.late_arrivals_per_lop),
    })) as SalaryRule[]);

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
    if (error) throw new Error(error.message);
    return { ok: true as const, runId: run.id as string };
  });

export const listRunBlockers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    return blockersFor(db, run);
  });

export const overrideBlocker = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { runId: string; leaveRequestId: string; note?: string | null }) => {
    if (!input?.runId || !input?.leaveRequestId) throw new Error("Missing request.");
    return {
      runId: String(input.runId),
      leaveRequestId: String(input.leaveRequestId),
      note: input.note ? String(input.note).slice(0, 200) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { employeeId } = await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft") throw new Error("Only a draft run can be changed.");
    const { error } = await db.from("payroll_run_overrides").upsert(
      {
        payroll_run_id: data.runId,
        leave_request_id: data.leaveRequestId,
        overridden_by: employeeId,
        note: data.note,
      },
      { onConflict: "payroll_run_id,leave_request_id" },
    );
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const calculatePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft") throw new Error("Only a draft run can be recalculated.");

    const blockers = await blockersFor(db, run);
    if (blockers.length > 0) {
      throw new Error(
        `${blockers.length} leave request(s) are still awaiting approval. Resolve or override them first.`,
      );
    }

    const employees = await scopeEmployees(db, run.team_id);
    if (employees.length === 0) throw new Error("No active employees in this scope.");

    const { data: codes } = await db.from("attendance_codes").select("id, short_code");
    const shortById = new Map(((codes ?? []) as any[]).map((c) => [c.id as string, c.short_code as string]));

    const { data: entries } = await db
      .from("attendance_entries")
      .select("employee_id, date, code_id, approval_state")
      .in("employee_id", employees.map((e) => e.id))
      .gte("date", run.period_start)
      .lte("date", run.period_end);

    const byEmployee = new Map<string, string[]>();
    for (const entry of (entries ?? []) as any[]) {
      if (entry.approval_state !== "approved") continue;
      const code = shortById.get(entry.code_id);
      if (!code) continue;
      byEmployee.set(entry.employee_id, [...(byEmployee.get(entry.employee_id) ?? []), code]);
    }

    // keep any manual deduction already entered on a draft payslip
    const { data: previous } = await db
      .from("payslips")
      .select("employee_id, deductions")
      .eq("payroll_run_id", run.id);
    const deductionByEmployee = new Map(
      ((previous ?? []) as any[]).map((p) => [p.employee_id as string, Number(p.deductions ?? 0)]),
    );

    const snapshot = (run.rule_snapshot ?? null) as RuleSnapshot | null;
    const rows = employees.map((employee) => {
      const start = employee.join_date > run.period_start ? employee.join_date : run.period_start;
      const scopedDays = dayCount(start, run.period_end);
      const breakdown = computePayslip({
        approvedCodes: byEmployee.get(employee.id) ?? [],
        scopedDays,
        baseSalary: Number(employee.base_salary ?? 0),
        deductions: deductionByEmployee.get(employee.id) ?? 0,
        rule: ruleFor(snapshot, employee.team_id),
      });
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
        deductions: breakdown.deductions,
        net_pay: breakdown.net_pay,
        pdf_url: null,
      };
    });

    await db.from("payslips").delete().eq("payroll_run_id", run.id);
    const { error } = await db.from("payslips").insert(rows as any);
    if (error) throw new Error(error.message);
    return { ok: true as const, count: rows.length };
  });

export const setPayslipDeduction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { payslipId: string; deductions: number }) => {
    if (!input?.payslipId) throw new Error("Missing payslip.");
    const value = Number(input.deductions);
    if (!Number.isFinite(value) || value < 0) throw new Error("Enter a valid deduction.");
    return { payslipId: String(input.payslipId), deductions: round2(value) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { data: payslip } = await db
      .from("payslips")
      .select("id, gross_pay, payroll_run_id")
      .eq("id", data.payslipId)
      .maybeSingle();
    if (!payslip) throw new Error("Payslip not found.");
    const run = await loadRun(db, (payslip as any).payroll_run_id);
    if (run.status !== "draft") throw new Error("This run is locked.");
    const { error } = await db
      .from("payslips")
      .update({
        deductions: data.deductions,
        net_pay: round2(Number((payslip as any).gross_pay) - data.deductions),
      })
      .eq("id", data.payslipId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const finalizePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft") throw new Error("Only a draft run can be finalized.");
    const { count } = await db
      .from("payslips")
      .select("id", { count: "exact", head: true })
      .eq("payroll_run_id", run.id);
    if (!count) throw new Error("Calculate the run before finalizing it.");
    const { error } = await db
      .from("payroll_runs")
      .update({ status: "finalized", finalized_at: new Date().toISOString() })
      .eq("id", run.id)
      .eq("status", "draft");
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ------------------------------------------------------------- publish */

async function renderPayslipPdf(payslip: any, teamName: string | null) {
  const { buildPdf } = await import("@/lib/pdf.server");
  const { formatMoney, PAYSLIP_DAY_COLUMNS } = await import("@/lib/payroll");
  const period = `${payslip.period_start} to ${payslip.period_end}`;
  const lines: any[] = [
    { kind: "text", text: "PAYSLIP", size: 18, bold: true },
    { kind: "text", text: period, size: 10 },
    { kind: "rule" },
    { kind: "text", text: payslip.employee_name, size: 13, bold: true },
    { kind: "text", text: teamName ? `Team: ${teamName}` : "Team: —", size: 10 },
    { kind: "gap", height: 8 },
    { kind: "text", text: "Attendance breakdown", size: 11, bold: true },
  ];
  for (const column of PAYSLIP_DAY_COLUMNS) {
    lines.push({
      kind: "text",
      text: `${column.label.padEnd(24, ".")} ${Number(payslip[column.key] ?? 0)}`,
      size: 10,
      indent: 8,
    });
  }
  lines.push({ kind: "rule" });
  lines.push({ kind: "text", text: "Pay", size: 11, bold: true });
  lines.push({ kind: "text", text: `Base salary${" ".repeat(13)} ${formatMoney(Number(payslip.base_salary))}`, size: 10, indent: 8 });
  lines.push({ kind: "text", text: `Gross pay${" ".repeat(15)} ${formatMoney(Number(payslip.gross_pay))}`, size: 10, indent: 8 });
  lines.push({ kind: "text", text: `Deductions${" ".repeat(14)} ${formatMoney(Number(payslip.deductions))}`, size: 10, indent: 8 });
  lines.push({ kind: "gap", height: 4 });
  lines.push({ kind: "text", text: `Net pay ${formatMoney(Number(payslip.net_pay))}`, size: 13, bold: true, indent: 8 });
  lines.push({ kind: "gap", height: 16 });
  lines.push({
    kind: "text",
    text: "Computer generated payslip. No signature required.",
    size: 8,
  });
  return buildPdf(lines);
}

export const publishPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "finalized") throw new Error("Finalize the run before publishing it.");

    const { data: payslips } = await db.from("payslips").select("*").eq("payroll_run_id", run.id);
    if (!payslips || payslips.length === 0) throw new Error("This run has no payslips.");

    const { data: teams } = await db.from("teams").select("id, name");
    const { data: employees } = await db.from("employees").select("id, team_id");
    const teamById = new Map(((teams ?? []) as any[]).map((t) => [t.id as string, t.name as string]));
    const teamOf = new Map(((employees ?? []) as any[]).map((e) => [e.id as string, e.team_id as string | null]));

    // Generate every PDF first; only flip the run once they all exist.
    const uploaded: { id: string; path: string }[] = [];
    for (const payslip of payslips as any[]) {
      const teamId = teamOf.get(payslip.employee_id) ?? null;
      const bytes = await renderPayslipPdf(payslip, teamId ? (teamById.get(teamId) ?? null) : null);
      const path = `${payslip.employee_id}/${run.id}.pdf`;
      const { error } = await db.storage.from("payslips").upload(path, bytes, {
        contentType: "application/pdf",
        upsert: true,
      });
      if (error) throw new Error(`Could not generate payslip PDFs: ${error.message}`);
      uploaded.push({ id: payslip.id, path });
    }

    for (const item of uploaded) {
      await db.from("payslips").update({ pdf_url: item.path }).eq("id", item.id);
    }

    const { error } = await db
      .from("payroll_runs")
      .update({ status: "published", published_at: new Date().toISOString() })
      .eq("id", run.id)
      .eq("status", "finalized");
    if (error) throw new Error(error.message);
    return { ok: true as const, count: uploaded.length, period: monthLabel(run.period_start.slice(0, 7)) };
  });

/* ------------------------------------------------------------ download */

export const payslipDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { payslipId: string }) => {
    if (!input?.payslipId) throw new Error("Missing payslip.");
    return { payslipId: String(input.payslipId) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const [{ data: roleRows }, { data: me }] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", userId),
      supabase.from("employees").select("id").eq("user_id", userId).maybeSingle(),
    ]);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = roles.includes("hr_admin");

    const db = await admin();
    const { data: payslip } = await db
      .from("payslips")
      .select("id, employee_id, pdf_url, payroll_run_id")
      .eq("id", data.payslipId)
      .maybeSingle();
    if (!payslip || !(payslip as any).pdf_url) throw new Error("This payslip isn't published yet.");

    const run = await loadRun(db, (payslip as any).payroll_run_id);
    const isOwner = me?.id && (payslip as any).employee_id === me.id;
    if (!isHr && !(isOwner && run.status === "published")) throw new Error("You can't open this payslip.");

    const { data: signed, error } = await db.storage
      .from("payslips")
      .createSignedUrl((payslip as any).pdf_url as string, 120);
    if (error || !signed) throw new Error("Could not open the payslip.");
    return { url: signed.signedUrl };
  });
