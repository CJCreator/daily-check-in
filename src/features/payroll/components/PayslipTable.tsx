import { formatDayShortIst, formatRupees, plural } from "@/lib/format";
import { useEffect, useMemo, useRef, useState } from "react";

import { Check, ChevronLeft, ChevronRight, ListPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/toggle-group";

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
    <div className="text-xs font-normal text-muted-foreground">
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
    <div className="text-xs font-normal text-muted-foreground">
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
    mutate: (
      vars: { payslipId: string; value?: number },
      options?: {
        onSuccess?: () => void;
        onError?: () => void;
        onSettled?: () => void;
      },
    ) => void;
  };
}

/**
 * Deductions cell input for a draft run. Saves only when the value changed
 * and is valid; an empty box is an error, never a silent 0. The box shows the
 * saved value again if the save fails or the row is refreshed.
 */
export function parseDeductionDraft(
  draft: string,
): { ok: true; value: number } | { ok: false; error: string } {
  if (draft.trim() === "") {
    return { ok: false, error: "Enter an amount, or 0 for none." };
  }
  const value = Number(draft);
  if (!Number.isFinite(value) || value < 0) {
    return { ok: false, error: "Enter 0 or more." };
  }
  return { ok: true, value };
}

function DeductionInput({
  payslip,
  saveDeduction,
  className,
}: {
  payslip: Payslip;
  saveDeduction: Props["saveDeduction"];
  className?: string;
}) {
  const saved = String(payslip.deductions ?? 0);
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const savedRef = useRef(saved);
  savedRef.current = saved;

  // Re-sync when the saved value changes (refresh, or rollback after a failed save).
  useEffect(() => {
    setDraft(saved);
    setError(null);
  }, [saved]);

  const errorId = `deduction-err-${payslip.id}`;

  // A ref, not the status state: Enter then blur can call commit twice before a re-render.
  const savingRef = useRef(false);

  const commit = () => {
    if (savingRef.current) return;
    const parsed = parseDeductionDraft(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    if (parsed.value === Number(payslip.deductions)) return;
    savingRef.current = true;
    setStatus("saving");
    saveDeduction.mutate(
      { payslipId: payslip.id, value: parsed.value },
      {
        onSettled: () => {
          savingRef.current = false;
        },
        onSuccess: () => {
          setStatus("saved");
          window.setTimeout(() => setStatus("idle"), 2000);
        },
        onError: () => {
          setStatus("idle");
          setDraft(savedRef.current);
        },
      },
    );
  };

  return (
    <div className="flex flex-col items-end gap-0.5">
      <div className="flex items-center gap-1">
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={draft}
          aria-label={`Deductions for ${payslip.employee_name}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          aria-busy={status === "saving" || undefined}
          disabled={status === "saving"}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          className={className}
        />
        {status === "saving" && (
          <span className="text-xs text-muted-foreground" role="status">
            Saving…
          </span>
        )}
        {status === "saved" && (
          <span
            className="flex items-center gap-0.5 text-xs text-success-text"
            role="status"
          >
            <Check className="size-3" aria-hidden="true" />
            Saved
          </span>
        )}
      </div>
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  );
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
        <ToggleGroup
          label="Payslip columns"
          value={viewMode}
          onValueChange={setViewMode}
          options={[
            { value: "summary", label: "Summary view" },
            { value: "detailed", label: "Detailed breakdown" },
          ]}
        />
      </div>

      {/* Desktop 14-column spreadsheet (lg:block) */}
      <div
        ref={containerRef}
        className="hidden lg:block max-h-[70vh] overflow-auto rounded-md border border-border bg-card text-card-foreground shadow-none"
      >
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Payslips for this payroll run, one row per employee, with attendance
            days, pay, deductions and net pay.
          </caption>
          <thead className="sticky top-0 z-20 bg-muted text-xs">
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-30 bg-muted px-3 py-2 text-left font-medium"
              >
                Employee
              </th>
              {PAYSLIP_DAY_COLUMNS.map((column) => (
                <th
                  scope="col"
                  key={column.key}
                  className="whitespace-nowrap px-2 py-2 text-right font-medium"
                >
                  {column.label}
                </th>
              ))}
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Base
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Gross
              </th>
              {viewMode === "detailed" ? (
                <>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Basic
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    HRA
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Overtime
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Special
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    PF
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    ESI
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    PT
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    TDS
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Other
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Total deductions
                  </th>
                </>
              ) : (
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Deductions
                </th>
              )}
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Net
              </th>
              {selected.status === "published" && (
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Form 16
                </th>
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
                      className="text-xs text-muted-foreground font-normal cursor-help"
                      title={subPeriodsOf(payslip)
                        .map(
                          (sp) =>
                            `${formatDayShortIst(sp.startDate)} to ${formatDayShortIst(sp.endDate)}: ${formatRupees(Number(sp.baseSalary), { decimals: "auto" })} (${formatRupees(Number(sp.dailyRate), { decimals: "auto" })}/day) => ${formatRupees(Number(sp.grossPay), { decimals: "auto" })}`,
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
                      <DeductionInput
                        payslip={payslip}
                        saveDeduction={saveDeduction}
                        className="h-7 w-24 px-2 text-right tabular-nums"
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-foreground shrink-0"
                        aria-label={`Itemize deductions for ${payslip.employee_name}`}
                        title="Itemize deductions"
                        onClick={() => openItemizedModal(payslip)}
                      >
                        <ListPlus className="size-3.5" aria-hidden="true" />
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
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground shrink-0"
                          aria-label={`View itemized deductions for ${payslip.employee_name}`}
                          title="View itemized deductions"
                          onClick={() => openItemizedModal(payslip)}
                        >
                          <ListPlus className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  )}
                  <SettlementRecoveriesNote payslip={payslip} />
                </td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                  {formatMoney(payslip.net_pay)}
                  {Number(payslip.reimbursements ?? 0) > 0 && (
                    <div className="text-xs font-normal text-muted-foreground">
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
                  {plural(payslips.length, "employee")}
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
                      <div className="text-xs text-muted-foreground">
                        incl. {formatMoney(Number(payslip.reimbursements))}{" "}
                        reimbursements
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <div className="text-right">
                      <div className="text-xs uppercase tracking-wider text-muted-foreground font-medium">
                        Net pay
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
                    <span className="text-xs text-muted-foreground block">
                      Base
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(payslip.base_salary)}
                    </span>
                    {subPeriodsOf(payslip).length > 1 && (
                      <span className="text-xs text-muted-foreground block font-normal">
                        Prorated ({subPeriodsOf(payslip).length} rates)
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">
                      Gross
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(payslip.gross_pay)}
                    </span>
                    <SettlementEarningsNote payslip={payslip} />
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">
                      Deductions
                    </span>
                    {selected.status === "draft" ? (
                      <div className="flex items-center gap-1 mt-0.5">
                        <DeductionInput
                          payslip={payslip}
                          saveDeduction={saveDeduction}
                          className="h-7 w-24 px-1.5 text-right text-xs tabular-nums"
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground shrink-0"
                          aria-label={`Itemize deductions for ${payslip.employee_name}`}
                          title="Itemize deductions"
                          onClick={() => openItemizedModal(payslip)}
                        >
                          <ListPlus className="size-3.5" aria-hidden="true" />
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
                            size="icon-sm"
                            className="text-muted-foreground hover:text-foreground shrink-0"
                            aria-label={`View itemized deductions for ${payslip.employee_name}`}
                            title="View itemized deductions"
                            onClick={() => openItemizedModal(payslip)}
                          >
                            <ListPlus className="size-3.5" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    )}
                    <SettlementRecoveriesNote payslip={payslip} />
                  </div>
                </div>

                {/* Attendance Days */}
                <div className="flex flex-wrap gap-x-3 gap-y-1 rounded bg-muted/40 p-2 text-xs">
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
                  <div className="border-t border-border/60 pt-2 space-y-1.5 text-xs">
                    <div className="font-medium text-muted-foreground text-xs uppercase tracking-wider">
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

            {/* Run totals for Mobile */}
            <div className="rounded-md border border-border bg-muted/40 p-3 text-xs shadow-none space-y-2">
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>Run totals</span>
                <span className="text-muted-foreground text-xs">
                  {payslips.length} employee{payslips.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="text-xs text-muted-foreground block">
                    Gross
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(totals.gross)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">
                    Total deductions
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(totals.gross - totals.net)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">
                    Net pay
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatMoney(totals.net)}
                  </span>
                </div>
              </div>
              {viewMode === "detailed" && (
                <div className="border-t border-border pt-2 grid grid-cols-4 gap-1.5 text-xs">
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
              size="icon-sm"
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
              size="icon-sm"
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
