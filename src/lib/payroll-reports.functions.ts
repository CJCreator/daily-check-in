import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  generatePayrollRunSummary,
  generateEpfEcrFile,
  generateEsicReturnCsv,
  generateForm24QCsv,
  type EpfEcrRecord,
  type EsicReturnRecord,
  type Form24QRecord,
  type PayrollRunSummaryReport,
} from "@/lib/payroll-reports";
import {
  buildPtReturnByState,
  parsePtStateRules,
  type PtReturnEmployee,
  type PtReturnPayslip,
} from "@/lib/professional-tax";
import { requirePermission } from "@/lib/authz.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Every statutory export leaves an audit row; if it cannot be written the export fails. */
async function auditExport(
  db: AdminClient,
  actorUserId: string,
  action: string,
  runId: string,
  filename: string | null,
  recordCount: number,
) {
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId,
    action,
    entityType: "payroll_runs",
    entityId: runId,
    metadata: { runId, filename, recordCount },
  });
}

/**
 * Loads payslips for a payroll run, augmenting with any synthesized off-cycle separation
 * payslips (Ticket 05) that fall within the period, ensuring statutory filings capture
 * exit-month wages and statutory withholdings.
 */
export async function loadPayslipsForRunAndStatutoryReports(
  db: AdminClient,
  runId: string,
  periodStart: string,
  periodEnd: string,
  columns: string,
): Promise<any[]> {
  const { data: runPayslips, error: pErr } = await db
    .from("payslips")
    .select(columns)
    .eq("payroll_run_id", runId);
  if (pErr || !runPayslips) throw new Error("Failed to load payslips.");

  const { data: offCycleSlips } = await db
    .from("payslips")
    .select(columns)
    .eq("disbursement_channel", "off_cycle_settlement")
    .gte("period_start", periodStart)
    .lte("period_end", periodEnd);

  const payslips = [...runPayslips];
  const seenEmpIds = new Set(
    runPayslips.map((p: any) => p.employee_id).filter(Boolean),
  );
  for (const slip of (offCycleSlips ?? []) as any[]) {
    if (!slip.employee_id || !seenEmpIds.has(slip.employee_id)) {
      payslips.push(slip);
      if (slip.employee_id) seenEmpIds.add(slip.employee_id);
    }
  }
  return payslips;
}

/**
 * Server function: Generates financial audit summary report of a payroll run.
 */
export const exportPayrollRunSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }): Promise<PayrollRunSummaryReport> => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, finalized_at")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "employee_id, gross_pay, basic_wage, hra, special_allowance, net_pay, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, reimbursements",
    );

    const report = generatePayrollRunSummary({
      payrollRunId: run.id,
      periodStart: run.period_start,
      periodEnd: run.period_end,
      status: run.status,
      finalizedAt: run.finalized_at,
      payslips: payslips.map((p) => ({
        gross_pay: Number(p.gross_pay || 0),
        basic_wage: Number(p.basic_wage || 0),
        hra: Number(p.hra || 0),
        special_allowance: Number(p.special_allowance || 0),
        net_pay: Number(p.net_pay || 0),
        reimbursements: Number((p as any).reimbursements || 0),
        deduction_pf: Number(p.deduction_pf || 0),
        deduction_esi: Number(p.deduction_esi || 0),
        deduction_pt: Number(p.deduction_pt || 0),
        deduction_tds: Number(p.deduction_tds || 0),
        deduction_other: Number(p.deduction_other || 0),
      })),
    });
    await auditExport(
      db,
      context.userId,
      "payroll_export_run_summary",
      data.runId,
      null,
      payslips.length,
    );
    return report;
  });

/**
 * Server function: Generates EPFO Electronic Challan cum Return (ECR #~# text).
 */
export const exportEpfEcrFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, basic_wage, deduction_pf, loss_of_pay_days, uan",
    );

    const empIds = [
      ...new Set(payslips.map((p) => p.employee_id).filter(Boolean)),
    ];
    const { data: emps } = empIds.length
      ? await db
          .from("employees")
          .select("id, name, uan, pf_capped")
          .in("id", empIds)
      : { data: [] };
    const empMap = new Map((emps || []).map((e) => [e.id, e]));

    const records: EpfEcrRecord[] = payslips.map((p) => {
      const emp = empMap.get(p.employee_id);
      const uan = p.uan || emp?.uan || "000000000000";
      const memberName = p.employee_name || emp?.name || "EMPLOYEE";
      const gross = Math.round(Number(p.gross_pay || 0));
      const basic = Math.round(Number(p.basic_wage || 0));
      const pfWage = emp?.pf_capped === false ? basic : Math.min(basic, 15000);
      const epsWage = Math.min(basic, 15000);
      const eeShare = Math.round(Number(p.deduction_pf || 0));
      const epsShare = Math.round((epsWage * 8.33) / 100);
      const erShare = Math.max(0, eeShare - epsShare);
      const ncp = Math.max(0, Number(p.loss_of_pay_days ?? 0));

      return {
        uan: String(uan),
        memberName,
        grossWages: gross,
        epfWages: pfWage,
        epsWages: epsWage,
        edliWages: epsWage,
        eeShare,
        epsShare,
        erShare,
        ncpDays: ncp,
        refundOfAdvances: 0,
      };
    });

    const content = generateEpfEcrFile(records);
    const filename = `epfo_ecr_${run.period_start.slice(0, 7)}.txt`;
    await auditExport(
      db,
      context.userId,
      "statutory_export_epf_ecr",
      data.runId,
      filename,
      records.length,
    );
    return { content, filename, recordCount: records.length };
  });

/**
 * Server function: Generates ESIC Monthly Contribution Return CSV.
 */
export const exportEsicReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, deduction_esi, payable_days, esi_number",
    );

    const empIds = [
      ...new Set(payslips.map((p) => p.employee_id).filter(Boolean)),
    ];
    const { data: emps } = empIds.length
      ? await db
          .from("employees")
          .select("id, name, esi_number, is_esi_eligible")
          .in("id", empIds)
      : { data: [] };
    const empMap = new Map((emps || []).map((e) => [e.id, e]));

    const records: EsicReturnRecord[] = payslips
      .filter((p) => {
        const emp = empMap.get(p.employee_id);
        const esiDed = Number(p.deduction_esi || 0);
        return (
          esiDed > 0 ||
          emp?.is_esi_eligible ||
          Number(p.gross_pay || 0) <= 21000
        );
      })
      .map((p) => {
        const emp = empMap.get(p.employee_id);
        const ipNumber = p.esi_number || emp?.esi_number || "00000000000000000";
        const ipName = p.employee_name || emp?.name || "EMPLOYEE";
        const paidDays = Number(p.payable_days || 0);
        const gross = Number(p.gross_pay || 0);
        const eeContrib = Number(p.deduction_esi || 0);
        const erContrib = Math.round(((gross * 3.25) / 100) * 100) / 100;

        return {
          ipNumber: String(ipNumber),
          ipName,
          paidDays,
          totalMonthlyWages: gross,
          employeeContribution: eeContrib,
          employerContribution: erContrib,
          reasonForZeroWorkingDays:
            paidDays === 0 ? "Loss of pay / Leave" : undefined,
        };
      });

    const content = generateEsicReturnCsv(records);
    const filename = `esic_return_${run.period_start.slice(0, 7)}.csv`;
    await auditExport(
      db,
      context.userId,
      "statutory_export_esic_return",
      data.runId,
      filename,
      records.length,
    );
    return { content, filename, recordCount: records.length };
  });

/**
 * Server function: the Professional Tax return for a run, one CSV per work-location state, plus
 * a list of employees whose PT used the company default because their state is missing or not
 * set up (CONTEXT.md: PT is governed by the work location's state and returned per state).
 */
export const exportPtReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, rule_snapshot")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "employee_id, employee_name, gross_pay, deduction_pt",
    );

    // Each employee's state comes from their work location (employees.location_id ->
    // locations.state). Both exist before migration 0125.
    const empIds = [
      ...new Set(
        payslips.map((p: any) => p.employee_id).filter(Boolean) as string[],
      ),
    ];
    const { data: emps, error: empErr } = empIds.length
      ? await db
          .from("employees")
          .select("id, name, location_id")
          .in("id", empIds)
      : { data: [] as any[], error: null };
    if (empErr) throw new Error("Could not load employees for the PT return.");
    const locationIds = [
      ...new Set(
        ((emps ?? []) as any[])
          .map((e) => e.location_id)
          .filter(Boolean) as string[],
      ),
    ];
    const { data: locs, error: locErr } = locationIds.length
      ? await db.from("locations").select("id, state").in("id", locationIds)
      : { data: [] as any[], error: null };
    if (locErr) throw new Error("Could not load work locations for the PT return.");
    const stateByLocation = new Map<string, string | null>(
      ((locs ?? []) as any[]).map((l) => [l.id as string, l.state ?? null]),
    );
    const employees = new Map<string, PtReturnEmployee>();
    for (const e of (emps ?? []) as any[]) {
      employees.set(e.id, {
        name: e.name ?? null,
        location: e.location_id
          ? { state: stateByLocation.get(e.location_id) ?? null }
          : null,
      });
    }

    // State slabs as frozen in the run; runs created before 0125 fall back to today's settings.
    let ptStateRules = parsePtStateRules(
      (run as any).rule_snapshot?.org?.pt_state_rules,
    );
    if (!ptStateRules) {
      const { data: orgRule } = await db
        .from("salary_rules")
        .select("*")
        .is("team_id", null)
        .maybeSingle();
      ptStateRules = parsePtStateRules((orgRule as any)?.pt_state_rules);
    }

    const monthStr = run.period_end.slice(0, 7);
    const result = buildPtReturnByState({
      monthStr,
      payslips: payslips as PtReturnPayslip[],
      employees,
      ptStateRules,
    });
    const filenames = [
      ...result.files.map((f) => f.filename),
      ...(result.needsFixingFile ? [result.needsFixingFile.filename] : []),
    ];
    await auditExport(
      db,
      context.userId,
      "statutory_export_pt_return",
      data.runId,
      filenames.join(", ") || null,
      payslips.length,
    );
    return {
      files: result.files.map((f) => ({
        state: f.state,
        filename: f.filename,
        content: f.content,
        employeeCount: f.employeeCount,
        totalPt: f.totalPt,
      })),
      needsFixingFile: result.needsFixingFile,
      needsFixingCount: result.needsFixing.length,
      noPtStates: result.noPtStates,
      recordCount: payslips.length,
    };
  });

/**
 * Server function: Generates Form 24Q Annexure-II TDS Return CSV.
 */
export const exportForm24QFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, deduction_pf, deduction_pt, deduction_tds, pan",
    );

    const empIds = [
      ...new Set(payslips.map((p) => p.employee_id).filter(Boolean)),
    ];
    const { data: emps } = empIds.length
      ? await db.from("employees").select("id, name, pan").in("id", empIds)
      : { data: [] };
    const empMap = new Map((emps || []).map((e) => [e.id, e]));

    const year = parseInt(run.period_start.slice(0, 4), 10);
    const month = parseInt(run.period_start.slice(5, 7), 10);
    const fyStart = month >= 4 ? year : year - 1;
    const financialYear = `${fyStart}-${fyStart + 1}`;
    const quarter =
      month >= 4 && month <= 6
        ? "Q1"
        : month >= 7 && month <= 9
          ? "Q2"
          : month >= 10 && month <= 12
            ? "Q3"
            : "Q4";

    const records: Form24QRecord[] = payslips.map((p) => {
      const emp = empMap.get(p.employee_id);
      const pan = p.pan || emp?.pan || "PANNOTAVBL";
      const employeeName = p.employee_name || emp?.name || "EMPLOYEE";
      const grossSalary = Number(p.gross_pay || 0);
      const pt = Number(p.deduction_pt || 0);
      const pf = Number(p.deduction_pf || 0);
      const tds = Number(p.deduction_tds || 0);
      const stdDeduction = 6250; // monthly std deduction proportion (75k / 12)
      const section16Deductions = pt + stdDeduction;
      const chapterViaDeductions = pf;
      const taxableIncome = Math.max(
        0,
        grossSalary - section16Deductions - chapterViaDeductions,
      );

      return {
        pan: String(pan),
        employeeName,
        grossSalary,
        section16Deductions,
        chapterViaDeductions,
        taxableIncome,
        tdsDeducted: tds,
      };
    });

    const content = generateForm24QCsv(financialYear, quarter, records);
    const filename = `form24q_${financialYear}_${quarter}_${run.period_start.slice(0, 7)}.csv`;
    await auditExport(
      db,
      context.userId,
      "statutory_export_form24q",
      data.runId,
      filename,
      records.length,
    );
    return { content, filename, recordCount: records.length };
  });
