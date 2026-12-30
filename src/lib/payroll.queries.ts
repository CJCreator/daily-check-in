import { collectInChunks } from "@/lib/in-chunks";
import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { fetchAll } from "@/lib/fetch-all";
import { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";
import type {
  PayDivisorStrategy,
  PayrollRun,
  Payslip,
  PtSlab,
  SalaryRule,
} from "@/lib/payroll";
import { dbError } from "@/lib/user-message";

type SalaryRuleRow = Database["public"]["Tables"]["salary_rules"]["Row"];
type PayslipRow = Database["public"]["Tables"]["payslips"]["Row"];

const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

export const salaryRulesQuery = queryOptions({
  queryKey: queryKeys.salaryRules(),
  queryFn: async (): Promise<SalaryRule[]> => {
    const { data, error } = await supabase.from("salary_rules").select("*");
    if (error) throw dbError(error, "Could not load salary rules.");
    return (data ?? []).map((r: SalaryRuleRow) => ({
      id: r.id as string,
      team_id: (r.team_id as string | null) ?? null,
      standard_days_per_period: num(r.standard_days_per_period),
      cl_monthly_allowance: num(r.cl_monthly_allowance),
      late_arrivals_per_lop: num(r.late_arrivals_per_lop),
      basic_percentage: num(r.basic_percentage),
      pt_amount: num(r.pt_amount),
      pt_threshold_gross: num(r.pt_threshold_gross),
      max_cl_carry_forward: num(r.max_cl_carry_forward),
      pf_rate_percentage: num(r.pf_rate_percentage),
      pf_wage_ceiling: num(r.pf_wage_ceiling),
      esi_rate_percentage: num(r.esi_rate_percentage),
      esi_wage_ceiling: num(r.esi_wage_ceiling),
      week_off_pattern: (r.week_off_pattern as string | null) ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
      payroll_cutoff_day: num(r.payroll_cutoff_day),
      pay_divisor_strategy:
        (r.pay_divisor_strategy as PayDivisorStrategy | null) ?? null,
      hra_percentage: num(r.hra_percentage),
      pt_slabs: Array.isArray(r.pt_slabs) ? (r.pt_slabs as PtSlab[]) : null,
    }));
  },
  staleTime: REFERENCE_DATA_TTL_MS,
});

export const payrollRunsQuery = queryOptions({
  queryKey: queryKeys.payrollRuns(),
  queryFn: async (): Promise<PayrollRun[]> => {
    // Page past PostgREST's 1,000-row cap.
    return fetchAll<PayrollRun>((rangeFrom, rangeTo) => {
      const q = supabase
        .from("payroll_runs")
        .select("*")
        .order("period_start", { ascending: false })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      return q as unknown as PromiseLike<{
        data: PayrollRun[] | null;
        error: { message: string } | null;
      }>;
    });
  },
});

/** Keys of `${payroll_run_id}:${employee_id}` for every payslip the viewer can read. */
export function payslipRunEmployeeKeysQuery(runIds?: string[]) {
  return queryOptions({
    queryKey: queryKeys.payslips.runEmployeeKeys(runIds),
    queryFn: async (): Promise<string[]> => {
      if (runIds !== undefined && runIds.length === 0) return [];
      const load = (runs?: string[]) =>
        fetchAll<{
          payroll_run_id: string;
          employee_id: string;
        }>((rangeFrom, rangeTo) => {
          let q = supabase
            .from("payslips")
            .select("payroll_run_id,employee_id")
            .order("payroll_run_id", { ascending: true })
            .order("employee_id", { ascending: true })
            .range(rangeFrom, rangeTo);
          if (runs) q = q.in("payroll_run_id", runs);
          return q as unknown as PromiseLike<{
            data: { payroll_run_id: string; employee_id: string }[] | null;
            error: { message: string } | null;
          }>;
        });
      const rows = runIds ? await collectInChunks(runIds, load) : await load();
      return rows.map((r) => `${r.payroll_run_id}:${r.employee_id}`);
    },
  });
}

export function mapPayslips(rows: PayslipRow[]): Payslip[] {
  return rows.map((row) => {
    // A database without 0127 does not have these columns yet; read them as optional keys.
    const optional: Record<string, unknown> = row;
    return {
      ...(row as unknown as Payslip),
      present_days: Number(row.present_days),
      paid_holidays: Number(row.paid_holidays),
      week_offs: Number(row.week_offs),
      on_duty_wfh_days: Number(row.on_duty_wfh_days),
      comp_off_days: Number(row.comp_off_days),
      casual_leave_days: Number(row.casual_leave_days),
      late_arrivals: Number(row.late_arrivals),
      loss_of_pay_days: Number(row.loss_of_pay_days),
      payable_days: Number(row.payable_days),
      base_salary: Number(row.base_salary),
      gross_pay: Number(row.gross_pay),
      basic_wage: Number(row.basic_wage ?? 0),
      hra: Number(row.hra ?? 0),
      special_allowance: Number(row.special_allowance ?? 0),
      overtime_hours: Number(row.overtime_hours ?? 0),
      overtime_allowance: Number(row.overtime_allowance ?? 0),
      deduction_pf: Number(row.deduction_pf ?? 0),
      deduction_esi: Number(row.deduction_esi ?? 0),
      deduction_pt: Number(row.deduction_pt ?? 0),
      deduction_tds: Number(row.deduction_tds ?? 0),
      deduction_other: Number(row.deduction_other ?? 0),
      // 0127 separation-slip lines: select("*") returns them once the migration has run; absent is 0.
      leave_encashment: Number(optional["leave_encashment"] ?? 0),
      gratuity: Number(optional["gratuity"] ?? 0),
      notice_recovery: Number(optional["notice_recovery"] ?? 0),
      asset_recovery: Number(optional["asset_recovery"] ?? 0),
      total_deductions: Number(row.total_deductions ?? row.deductions ?? 0),
      deductions: Number(row.deductions),
      net_pay: Number(row.net_pay),
      reimbursements: Number(row.reimbursements ?? 0),
      reimbursement_items: Array.isArray(row.reimbursement_items)
        ? (row.reimbursement_items as NonNullable<
            Payslip["reimbursement_items"]
          >)
        : [],
      manual_deductions: (row.manual_deductions ?? null) as NonNullable<
        Payslip["manual_deductions"]
      > | null,
    };
  });
}

export function runPayslipsQuery(runId: string | null) {
  return queryOptions({
    queryKey: queryKeys.payslips.run(runId),
    queryFn: async (): Promise<Payslip[]> => {
      if (!runId) return [];
      const rows = await fetchAll<PayslipRow>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("payslips")
          .select("*")
          .eq("payroll_run_id", runId)
          .order("employee_name", { ascending: true })
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: PayslipRow[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapPayslips(rows);
    },
  });
}

export function myPayslipsQuery(employeeId?: string | null) {
  return queryOptions({
    queryKey: queryKeys.payslips.mine(employeeId),
    queryFn: async (): Promise<Payslip[]> => {
      if (!employeeId) return [];
      const rows = await fetchAll<PayslipRow>((rangeFrom, rangeTo) => {
        const q = supabase
          .from("payslips")
          .select("*")
          .eq("employee_id", employeeId)
          .order("period_start", { ascending: false })
          .order("id", { ascending: true })
          .range(rangeFrom, rangeTo);
        return q as unknown as PromiseLike<{
          data: PayslipRow[] | null;
          error: { message: string } | null;
        }>;
      });
      return mapPayslips(rows);
    },
  });
}
