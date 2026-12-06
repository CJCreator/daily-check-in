import { formatRupees } from "@/lib/format";
import { useEffect, useMemo, useRef, useState } from "react";

import { ChevronLeft, ChevronRight, ListPlus } from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatDays } from "@/lib/attendance";

import { Form16Button } from "@/features/tax/components/Form16Button";
import { financialYearOf } from "@/lib/tax-declarations";
import {
  formatMoney,
  PAYSLIP_DAY_COLUMNS,
  payslipSettlementLines,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";
import type { PayslipTotals } from "../helpers";

/** Shape of the proration and itemised-deduction details kept in `payslips.manual_deductions`. */
type SubPeriod = {
  startDate: string;
  endDate: string;
  baseSalary: number | string | null;
  dailyRate: number | string | null;
  grossPay: number | string | null;
};

type ManualDeductions = {
  sub_periods?: SubPeriod[];
  itemized_deductions?: unknown[];
};

function manualDeductionsOf(payslip: Payslip): ManualDeductions | null {
  return (payslip.manual_deductions ?? null) as ManualDeductions | null;
}

function subPeriodsOf(payslip: Payslip): SubPeriod[] {
  return manualDeductionsOf(payslip)?.sub_periods ?? [];
}

/** Separation-slip earnings (0127) shown under Gross, only when non-zero. */
function SettlementEarningsNote({ payslip }: { payslip: Payslip }) {
  const s = payslipSettlementLines(payslip);
  if (s.leaveEncashment <= 0 && s.gratuity <= 0) return null;
  return (
    <div className="text-[11px] font-normal text-muted-foreground">
      {s.leaveEncashment > 0 && (
        <div>+ Leave encashment {formatMoney(s.leaveEncashment)}</div>
      )}
      {s.gratuity > 0 && <div>+ Gratuity {formatMoney(s.gratuity)}</div>}
    </div>
  );
}

/** Separation-slip recoveries (0127) shown under Deductions, only when non-zero. */
function SettlementRecoveriesNote({ payslip }: { payslip: Payslip }) {
  const s = payslipSettlementLines(payslip);
  if (s.noticeRecovery <= 0 && s.assetRecovery <= 0) return null;
  return (
    <div className="text-[11px] font-normal text-muted-foreground">
      {s.noticeRecovery > 0 && (
        <div>incl. Notice recovery {formatMoney(s.noticeRecovery)}</div>
      )}
      {s.assetRecovery > 0 && (
        <div>incl. Asset recovery {formatMoney(s.assetRecovery)}</div>
      )}
    </div>
  );
}

interface Props {
  selected: PayrollRun;
  payslips: Payslip[];
  pagedPayslips: Payslip[];
  totals: PayslipTotals;
  viewMode: "summary" | "detailed";
  setViewMode: (mode: "summary" | "detailed") => void;
  currentPage: number;
  totalPages: number;
  setPage: (updater: (p: number) => number) => void;
  pageSize: number;
  openItemizedModal: (payslip: Payslip) => void;
  saveDeduction: {
    mutate: (vars: { payslipId: string; value?: number }) => void;
  };
}

export function PayslipTable({
  selected,
  payslips,
  pagedPayslips,
  totals,
  viewMode,
  setViewMode,
  currentPage,
  totalPages,
  setPage,
  pageSize,
  openItemizedModal,
  saveDeduction,
}: Props) {
  const PAGE_SIZE = pageSize;

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);

    let frameId: number | null = null;
    const onScroll = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        setScrollTop(el.scrollTop);
      });
    };

    const onResize = () => {
      setViewportHeight(el.clientHeight || 600);
    };
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (observer) {
      observer.observe(el);
    } else {
      window.addEventListener("resize", onResize);
    }

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (observer) {
        observer.disconnect();
      } else {
        window.removeEventListener("resize", onResize);
      }
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, []);

  const ROW_HEIGHT = 40;
  const OVERSCAN = 10;
  const totalRows = pagedPayslips.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);

  const visibleRows = useMemo(() => {
    return pagedPayslips.slice(startIndex, endIndex);
  }, [pagedPayslips, startIndex, endIndex]);

  const totalColumns =
    PAYSLIP_DAY_COLUMNS.length +
    (viewMode === "detailed" ? 14 : 5) +
    (selected.status === "published" ? 1 : 0);

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          Showing {payslips.length} employee payslip
          {payslips.length === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-1 rounded-md border bg-muted/40 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("summary")}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "summary"
                ? "bg-background text-foreground shadow-none"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Summary View
          </button>
          <button
            type="button"
            onClick={() => setViewMode("detailed")}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "detailed"
                ? "bg-background text-foreground shadow-none"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Detailed Breakdown
          </button>
        </div>
      </div>

      {/* Desktop 14-column spreadsheet (lg:block) */}
      <div
        ref={containerRef}
        className="hidden lg:block max-h-[70vh] overflow-auto rounded-md border border-border bg-card text-card-foreground shadow-none"
      >
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-20 bg-muted text-xs">
            <tr>
              <th className="sticky left-0 top-0 z-30 bg-muted px-3 py-2 text-left font-medium">
                Employee
              </th>
              {PAYSLIP_DAY_COLUMNS.map((column) => (
                <th
                  key={column.key}
                  className="whitespace-nowrap px-2 py-2 text-right font-medium"
                >
                  {column.label}
                </th>
              ))}
              <th className="px-2 py-2 text-right font-medium">Base</th>
              <th className="px-2 py-2 text-right font-medium">Gross</th>
              {viewMode === "detailed" ? (
                <>
                  <th className="px-2 py-2 text-right font-medium">Basic</th>
                  <th className="px-2 py-2 text-right font-medium">HRA</th>
                  <th className="px-2 py-2 text-right font-medium">Overtime</th>
                  <th className="px-2 py-2 text-right font-medium">Special</th>
                  <th className="px-2 py-2 text-right font-medium">PF</th>
                  <th className="px-2 py-2 text-right font-medium">ESI</th>
                  <th className="px-2 py-2 text-right font-medium">PT</th>
                  <th className="px-2 py-2 text-right font-medium">TDS</th>
                  <th className="px-2 py-2 text-right font-medium">Other</th>
                  <th className="px-2 py-2 text-right font-medium">
                    Total Ded.
                  </th>
                </>
              ) : (
                <th className="px-2 py-2 text-right font-medium">Deductions</th>
              )}
              <th className="px-2 py-2 text-right font-medium">Net</th>
              {selected.status === "published" && (
                <th className="px-2 py-2 text-right font-medium">Form 16</th>
              )}
            </tr>
          </thead>
          <tbody>
            {topSpacerHeight > 0 && (
              <tr
                aria-hidden="true"
                style={{ height: `${topSpacerHeight}px` }}
                className="pointer-events-none"
              >
                <td
                  colSpan={totalColumns}
                  style={{
                    height: `${topSpacerHeight}px`,
                    padding: 0,
                    border: 0,
                  }}
                />
              </tr>
            )}
            {visibleRows.map((payslip) => (
              <tr key={payslip.id} className="border-t">
                <td className="sticky left-0 z-10 bg-card px-3 py-1.5 font-medium">
                  {payslip.employee_name}
                </td>
                {PAYSLIP_DAY_COLUMNS.map((column) => (
                  <td
                    key={column.key}
                    className="px-2 py-1.5 text-right tabular-nums"
                  >
                    {formatDays(Number(payslip[column.key]))}
                  </td>
                ))}
                <td className="px-2 py-1.5 text-right tabular-nums">
                  <div>{formatMoney(payslip.base_salary)}</div>
                  {subPeriodsOf(payslip).length > 1 && (
                    <div
                      className="text-[11px] text-muted-foreground font-normal cursor-help"
                      title={subPeriodsOf(payslip)
                        .map(
                          (sp) =>
                            `${sp.startDate} to ${sp.endDate}: ${formatRupees(Number(sp.baseSalary), { decimals: 2 })} (${formatRupees(Number(sp.dailyRate), { decimals: 2 })}/day) => ${formatRupees(Number(sp.grossPay), { decimals: 2 })}`,
                        )
                        .join("\n")}
                    >
                      Prorated ({subPeriodsOf(payslip).length} rates)
                    </div>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatMoney(payslip.gross_pay)}
                  <SettlementEarningsNote payslip={payslip} />
                </td>
                {viewMode === "detailed" && (
                  <>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.basic_wage ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.hra ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.overtime_allowance ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.special_allowance ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.deduction_pf ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.deduction_esi ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.deduction_pt ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.deduction_tds ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatMoney(payslip.deduction_other ?? 0)}
                    </td>
                  </>
                )}
                <td className="px-2 py-1.5 text-right">
                  {selected.status === "draft" ? (
                    <div className="flex items-center justify-end gap-1">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        defaultValue={payslip.deductions}
                        onBlur={(e) => {
                          const value = Number(e.target.value);
                          if (value !== payslip.deductions) {
                            saveDeduction.mutate({
                              payslipId: payslip.id,
                              value,
                            });
                          }
                        }}
                        className="h-7 w-20 rounded-md border bg-background px-2 text-right text-sm tabular-nums"
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                        title="Itemize deductions"
                        onClick={() => openItemizedModal(payslip)}
                      >
                        <ListPlus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-end gap-1">
                      <span className="tabular-nums">
                        {formatMoney(payslip.deductions)}
                      </span>
                      {((manualDeductionsOf(payslip)?.itemized_deductions
                        ?.length ?? 0) > 0 ||
                        Number(payslip.deduction_other ?? 0) > 0) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                          title="View itemized deductions"
                          onClick={() => openItemizedModal(payslip)}
                        >
                          <ListPlus className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  )}
                  <SettlementRecoveriesNote payslip={payslip} />
                </td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                  {formatMoney(payslip.net_pay)}
                  {Number(payslip.reimbursements ?? 0) > 0 && (
                    <div className="text-[11px] font-normal text-muted-foreground">
                      incl. {formatMoney(Number(payslip.reimbursements))}{" "}
                      reimbursements
                    </div>
                  )}
                </td>
                {selected.status === "published" && (
                  <td className="px-2 py-1.5 text-right">
                    <Form16Button
                      financialYear={financialYearOf(selected.period_end)}
                      employeeId={payslip.employee_id}
                      label="Form 16"
                    />
                  </td>
                )}
              </tr>
            ))}
            {bottomSpacerHeight > 0 && (
              <tr
                aria-hidden="true"
                style={{ height: `${bottomSpacerHeight}px` }}
                className="pointer-events-none"
              >
                <td
                  colSpan={totalColumns}
                  style={{
                    height: `${bottomSpacerHeight}px`,
                    padding: 0,
                    border: 0,
                  }}
                />
              </tr>
            )}
            {payslips.length === 0 && (
              <tr className="border-t">
                <td
                  colSpan={
                    PAYSLIP_DAY_COLUMNS.length +
                    (viewMode === "detailed" ? 14 : 5) +
                    (selected.status === "published" ? 1 : 0)
                  }
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  No payslips calculated yet — select "Recalculate wages" to
                  compute payable days and deductions.
                </td>
              </tr>
            )}
          </tbody>
          {payslips.length > 0 && (
            <tfoot className="border-t bg-muted/40 text-xs">
              <tr>
                <td className="sticky left-0 z-10 bg-muted/40 px-3 py-2 font-medium">
                  {payslips.length} employee(s)
                </td>
                <td colSpan={PAYSLIP_DAY_COLUMNS.length + 1} />
                <td className="px-2 py-2 text-right font-medium tabular-nums">
                  {formatMoney(totals.gross)}
                </td>
                {viewMode === "detailed" && (
                  <>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.basic)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.hra)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.overtime ?? 0)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.special)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.pf)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.esi)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.pt)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.tds)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {formatMoney(totals.other)}
                    </td>
                  </>
                )}
                <td className="px-2 py-2 text-right font-medium tabular-nums">
                  {formatMoney(totals.gross - totals.net)}
                </td>
                <td className="px-2 py-2 text-right font-medium tabular-nums">
                  {formatMoney(totals.net)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Mobile & Tablet Compact Card List (< lg) */}
      <div className="lg:hidden space-y-2.5">
        {payslips.length === 0 ? (
          <div className="rounded-md border border-border bg-card p-6 text-center text-xs text-muted-foreground shadow-none">
            No payslips calculated yet — select "Recalculate wages" to compute
            payable days and deductions.
          </div>
        ) : (
          <>
            {pagedPayslips.map((payslip) => (
              <div
                key={payslip.id}
                className="rounded-md border border-border bg-card p-3 text-xs shadow-none space-y-2"
              >
                {/* Header: Employee Name & Net Pay / Form 16 */}
                <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2">
                  <div>
                    <div className="font-medium text-sm text-foreground">
                      {payslip.employee_name}
                    </div>
                    {Number(payslip.reimbursements ?? 0) > 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        incl. {formatMoney(Number(payslip.reimbursements))}{" "}
                        reimbursements
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <div className="text-right">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">
                        Net Pay
                      </div>
                      <div className="font-semibold text-sm tabular-nums text-foreground">
                        {formatMoney(payslip.net_pay)}
                      </div>
                    </div>
                    {selected.status === "published" && (
                      <Form16Button
                        financialYear={financialYearOf(selected.period_end)}
                        employeeId={payslip.employee_id}
                        label="Form 16"
                      />
                    )}
                  </div>
                </div>

                {/* Core Figures: Base, Gross, Deductions */}
                <div className="grid grid-cols-3 gap-2 py-1 text-xs">
                  <div>
                    <span className="text-[11px] text-muted-foreground block">
                      Base
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(payslip.base_salary)}
                    </span>
                    {subPeriodsOf(payslip).length > 1 && (
                      <span className="text-[11px] text-muted-foreground block font-normal">
                        Prorated ({subPeriodsOf(payslip).length} rates)
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">
                      Gross
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(payslip.gross_pay)}
                    </span>
                    <SettlementEarningsNote payslip={payslip} />
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">
                      Deductions
                    </span>
                    {selected.status === "draft" ? (
                      <div className="flex items-center gap-1 mt-0.5">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          defaultValue={payslip.deductions}
                          onBlur={(e) => {
                            const value = Number(e.target.value);
                            if (value !== payslip.deductions) {
                              saveDeduction.mutate({
                                payslipId: payslip.id,
                                value,
                              });
                            }
                          }}
                          className="h-7 w-20 rounded-md border bg-background px-1.5 text-right text-xs tabular-nums"
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground shrink-0"
                          title="Itemize deductions"
                          onClick={() => openItemizedModal(payslip)}
                        >
                          <ListPlus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 font-medium tabular-nums">
                        <span>{formatMoney(payslip.deductions)}</span>
                        {((manualDeductionsOf(payslip)?.itemized_deductions
                          ?.length ?? 0) > 0 ||
                          Number(payslip.deduction_other ?? 0) > 0) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground shrink-0"
                            title="View itemized deductions"
                            onClick={() => openItemizedModal(payslip)}
                          >
                            <ListPlus className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    )}
                    <SettlementRecoveriesNote payslip={payslip} />
                  </div>
                </div>

                {/* Attendance Days */}
                <div className="flex flex-wrap gap-x-3 gap-y-1 rounded bg-muted/40 p-2 text-[11px]">
                  {PAYSLIP_DAY_COLUMNS.map((column) => (
                    <div key={column.key} className="flex items-center gap-1">
                      <span className="text-muted-foreground">
                        {column.label}:
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatDays(Number(payslip[column.key]))}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Detailed Breakdown (if detailed viewMode) */}
                {viewMode === "detailed" && (
                  <div className="border-t border-border/60 pt-2 space-y-1.5 text-[11px]">
                    <div className="font-medium text-muted-foreground text-[11px] uppercase tracking-wider">
                      Breakdown
                    </div>
                    <div className="grid grid-cols-3 gap-x-2 gap-y-1">
                      <div>
                        <span className="text-muted-foreground">Basic:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.basic_wage ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">HRA:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.hra ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Overtime:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.overtime_allowance ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Special:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.special_allowance ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">PF:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.deduction_pf ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">ESI:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.deduction_esi ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">PT:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.deduction_pt ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">TDS:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.deduction_tds ?? 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Other:</span>{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(payslip.deduction_other ?? 0)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Run Totals for Mobile */}
            <div className="rounded-md border border-border bg-muted/40 p-3 text-xs shadow-none space-y-2">
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>Run Totals</span>
                <span className="text-muted-foreground text-[11px]">
                  {payslips.length} employee{payslips.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Gross
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(totals.gross)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Total Ded.
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(totals.gross - totals.net)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Net Pay
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatMoney(totals.net)}
                  </span>
                </div>
              </div>
              {viewMode === "detailed" && (
                <div className="border-t border-border pt-2 grid grid-cols-4 gap-1.5 text-[11px]">
                  <div>
                    <span className="text-muted-foreground">Basic:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.basic)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">HRA:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.hra)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Special:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.special)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">PF:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.pf)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">ESI:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.esi)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">PT:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.pt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">TDS:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.tds)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Other:</span>{" "}
                    <span className="tabular-nums font-medium">
                      {formatMoney(totals.other)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {totalPages > 1 && (
        <div className="mt-2 flex items-center justify-between px-2 text-xs text-muted-foreground">
          <div>
            Showing {(currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, payslips.length)} of{" "}
            {payslips.length} payslips
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <span className="px-2 font-medium text-foreground">
              Page {currentPage} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
