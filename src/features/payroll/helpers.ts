import { downloadWorkbook } from "@/lib/bulk-upload";
import { formatDateIst, formatInr as sharedFormatInr } from "@/lib/format";
import type { CustomDeductionItem, PayrollRun, Payslip } from "@/lib/payroll";
import {
  oneTimeTotalsByEmployee,
  REGISTER_ONE_TIME_HEADERS,
  registerOneTimeCells,
  type OneTimeEmployeeTotals,
} from "@/lib/payroll-reports";

export const PAGE_SIZE = 50;

export interface PayslipTotals {
  gross: number;
  net: number;
  basic: number;
  hra: number;
  overtime?: number;
  special: number;
  pf: number;
  esi: number;
  pt: number;
  tds: number;
  other: number;
}

export type TeamNameFn = (id: string | null) => string;

export function downloadTextFile(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8",
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Seed the itemized-deductions editor from a payslip. */
export function initialCustomItems(payslip: Payslip): CustomDeductionItem[] {
  const existing: unknown = payslip.manual_deductions?.["itemized_deductions"];
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((item: CustomDeductionItem) => ({ ...item }));
  } else if (Number(payslip.deduction_other ?? 0) > 0) {
    return [
      {
        id: Math.random().toString(36).slice(2),
        name: "Other Deductions",
        amount: Number(payslip.deduction_other),
      },
    ];
  } else {
    return [];
  }
}

export function computePayslipTotals(payslips: Payslip[]): PayslipTotals {
  let gross = 0;
  let net = 0;
  let basic = 0;
  let hra = 0;
  let overtime = 0;
  let special = 0;
  let pf = 0;
  let esi = 0;
  let pt = 0;
  let tds = 0;
  let other = 0;
  for (let i = 0; i < payslips.length; i++) {
    const p = payslips[i]!;
    gross += Number(p.gross_pay || 0);
    net += Number(p.net_pay || 0);
    basic += Number(p.basic_wage || 0);
    hra += Number(p.hra || 0);
    overtime += Number(p.overtime_allowance || 0);
    special += Number(p.special_allowance || 0);
    pf += Number(p.deduction_pf || 0);
    esi += Number(p.deduction_esi || 0);
    pt += Number(p.deduction_pt || 0);
    tds += Number(p.deduction_tds || 0);
    other += Number(p.deduction_other || 0);
  }
  return { gross, net, basic, hra, overtime, special, pf, esi, pt, tds, other };
}

/**
 * Builds header and data rows for the payroll register export. `oneTime` holds each employee's
 * One-Time Earning totals for the run (from oneTimeTotalsByEmployee); the three one-time columns
 * sit just before Net Pay, which already includes them.
 */
export function buildPayrollRegisterGrid(
  payslips: Payslip[],
  oneTime?: Map<string, OneTimeEmployeeTotals>,
): {
  header: string[];
  dataRows: (string | number)[][];
} {
  const header = [
    "Employee",
    "PAN",
    "UAN",
    "ESI Number",
    "Present Days",
    "Paid Holidays",
    "Week Offs",
    "OD / WFH",
    "Comp Off",
    "Casual Leave",
    "Late Arrivals",
    "Loss of Pay",
    "Payable Days",
    "Base Salary",
    "Gross Pay",
    "Basic Wage",
    "HRA",
    "Special Allowance",
    "Overtime Hours",
    "Overtime Allowance",
    "PF",
    "ESI",
    "PT",
    "TDS",
    "Other Deductions",
    "Leave Encashment",
    "Gratuity",
    "Notice Recovery",
    "Asset Recovery",
    "Total Deductions",
    "Reimbursements (non-taxable)",
    "Reimbursement Details",
    ...REGISTER_ONE_TIME_HEADERS,
    "Net Pay",
  ];
  const dataRows = payslips.map((p) => [
    p.employee_name,
    p.pan ?? "",
    p.uan ?? "",
    p.esi_number ?? "",
    p.present_days,
    p.paid_holidays,
    p.week_offs,
    p.on_duty_wfh_days,
    p.comp_off_days,
    p.casual_leave_days,
    p.late_arrivals,
    p.loss_of_pay_days,
    p.payable_days,
    p.base_salary,
    p.gross_pay,
    p.basic_wage ?? 0,
    p.hra ?? 0,
    p.special_allowance ?? 0,
    p.overtime_hours ?? 0,
    p.overtime_allowance ?? 0,
    p.deduction_pf ?? 0,
    p.deduction_esi ?? 0,
    p.deduction_pt ?? 0,
    p.deduction_tds ?? 0,
    p.deduction_other ?? 0,
    Number(p.leave_encashment ?? 0),
    Number(p.gratuity ?? 0),
    Number(p.notice_recovery ?? 0),
    Number(p.asset_recovery ?? 0),
    p.total_deductions ?? p.deductions,
    p.reimbursements ?? 0,
    (p.reimbursement_items ?? [])
      .map((i) => `${i.category} ${i.expense_date}: ${i.amount}`)
      .join("; "),
    ...registerOneTimeCells(oneTime?.get(p.employee_id)),
    p.net_pay,
  ]);
  return { header, dataRows };
}

/** Download the payroll register for a run as an .xlsx workbook. */
export async function exportPayrollRegister(
  payslips: Payslip[],
  period: string,
  runId?: string,
) {
  let oneTime: Map<string, OneTimeEmployeeTotals> | undefined;
  if (runId) {
    const { listRunOneTimeLinesFn } =
      await import("./one-time-earnings.functions");
    const res = await listRunOneTimeLinesFn({ data: { runId } });
    oneTime = oneTimeTotalsByEmployee(res.lines);
  }
  const { header, dataRows } = buildPayrollRegisterGrid(payslips, oneTime);
  const { exportPayrollRegisterXlsxFn } =
    await import("@/lib/exportPayrollXlsx.functions");
  const filename = `payroll_register_${period}.xlsx`;
  const res = await exportPayrollRegisterXlsxFn({
    data: { header, dataRows, filename },
  });
  await downloadWorkbook(res.base64, res.filename);
}

/** Exclude off-cycle settlement payslips to prevent double payment in regular monthly bank export. */
export function filterDisbursablePayslips(payslips: Payslip[]): Payslip[] {
  return payslips.filter(
    (p) => p.disbursement_channel !== "off_cycle_settlement",
  );
}

/**
 * Download the bank sheet for a run as an .xlsx workbook. The server records it as a
 * Payment Batch and refuses a second one while an earlier batch is still active.
 */
export async function exportBankPayoutBatch(runId: string) {
  const { exportBankPayoutBatchXlsxFn } =
    await import("@/lib/exportPayrollXlsx.functions");
  const res = await exportBankPayoutBatchXlsxFn({ data: { runId } });
  await downloadWorkbook(res.base64, res.filename);
  return res;
}

/** Cache key for a run's One-Time Earning lines. */
export function oneTimeLinesQueryKey(runId: string) {
  return ["payroll", "one-time-lines", runId] as const;
}

/** Cache key for a run's payment batches. */
export function paymentBatchesQueryKey(runId: string) {
  return ["payroll", "payment-batches", runId] as const;
}

/** Money as INR in en-IN format, paise only when there are any: "₹1,23,456" or "₹1,23,456.50". */
export function formatInr(amount: number): string {
  return sharedFormatInr(Number(amount ?? 0), { decimals: "auto" });
}

/** A pay period for display, for example "1 Nov 2026 – 30 Nov 2026". */
export function formatPeriodRange(
  start: string | null | undefined,
  end: string | null | undefined,
): string {
  return `${formatDateIst(start)} – ${formatDateIst(end)}`;
}

/** A timestamp as an IST date and time, for example "1 Dec 2026, 3:45 pm IST". */
export function formatIstDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d)} IST`;
}

/** Optimistic update of a payslip's deductions in the cached run payslips. */
export function applyDeductionToPayslips(
  previous: Payslip[],
  payslipId: string,
  value: number | undefined,
  itemizedDeductions: CustomDeductionItem[] | undefined,
) {
  return previous.map((p) => {
    if (p.id !== payslipId) return p;
    let deductionValue = p.deductions;
    if (itemizedDeductions !== undefined) {
      const itemSum = itemizedDeductions.reduce(
        (sum, it) => sum + (Number(it.amount) || 0),
        0,
      );
      deductionValue =
        Number(p.deduction_pf || 0) +
        Number(p.deduction_esi || 0) +
        Number(p.deduction_pt || 0) +
        Number(p.deduction_tds || 0) +
        itemSum;
    } else if (value !== undefined) {
      deductionValue = Math.max(0, Number(value) || 0);
    }
    // Shift the stored net by the change in deductions, so one-time lines and reimbursements
    // already in net_pay stay counted. The server recomputes the exact value.
    const previousDeductions = Number(p.deductions ?? p.total_deductions ?? 0);
    const net = Math.max(
      0,
      Math.round(
        (Number(p.net_pay ?? 0) - (deductionValue - previousDeductions)) * 100,
      ) / 100,
    );
    return {
      ...p,
      deductions: deductionValue,
      net_pay: net,
      manual_deductions: itemizedDeductions
        ? {
            ...(p.manual_deductions || {}),
            itemized_deductions: itemizedDeductions,
            other: true,
          }
        : p.manual_deductions,
    };
  });
}
const OVERLAP_REASON =
  "Another run covers the same dates. Remove the duplicate run first.";

/** Why Finalize is off, in plain words. Null when it can be used. */
export function finalizeBlockedReason(
  run: Pick<PayrollRun, "needs_recalc">,
  payslipCount: number,
  hasConflicts: boolean,
): string | null {
  if (payslipCount === 0)
    return "There are no payslips yet. Recalculate wages first.";
  if (hasConflicts) return OVERLAP_REASON;
  if (run.needs_recalc)
    return "Attendance changed after this run was calculated. Recalculate wages first.";
  return null;
}

/** Why Publish is off, in plain words. Null when it can be used. */
export function publishBlockedReason(hasConflicts: boolean): string | null {
  return hasConflicts ? OVERLAP_REASON : null;
}

/** Plain-English warning when statutory deductions were reduced to fit available pay. Null when none were capped. */
export function statutoryCapWarning(
  payslips: ReadonlyArray<
    Pick<Payslip, "statutoryCapped"> & { employee_name?: string }
  >,
): string | null {
  const parts: string[] = [];
  for (const p of payslips) {
    if (!Array.isArray(p.statutoryCapped) || p.statutoryCapped.length === 0) {
      continue;
    }
    const list = p.statutoryCapped.join(", ");
    parts.push(p.employee_name ? `${p.employee_name} (${list})` : list);
  }
  if (parts.length === 0) return null;
  return `Statutory deductions were reduced to avoid negative net pay: ${parts.join("; ")}.`;
}
