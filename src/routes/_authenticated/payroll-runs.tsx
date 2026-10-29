import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ListPlus,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDays } from "@/lib/attendance";
import {
  isHrAdmin,
  meQuery,
  payrollRunsQuery,
  runPayslipsQuery,
  teamsQuery,
} from "@/lib/data";
import { monthLabel, previousMonthKey } from "@/lib/month";
import {
  formatMoney,
  PAYSLIP_DAY_COLUMNS,
  RUN_STATUS_LABEL,
  type CustomDeductionItem,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";
import {
  calculatePayrollRun,
  createPayrollRun,
  deletePayrollRun,
  finalizePayrollRun,
  listRunBlockers,
  overrideBlocker,
  publishPayrollRun,
  listPayPeriodConflicts,
  setPayslipDeduction,
} from "@/lib/payroll.functions";
import { listStatutoryDetails } from "@/lib/employee.functions";
import {
  exportEpfEcrFn,
  exportEsicReturnFn,
  exportPtReturnFn,
  exportForm24QFn,
  exportPayrollRunSummaryFn,
} from "@/lib/payroll-reports.functions";

export const Route = createFileRoute("/_authenticated/payroll-runs")({
  head: () => ({
    meta: [
      { title: "Payroll Runs — Attendance Tracker" },
      {
        name: "description",
        content:
          "Create, review, finalize and publish payroll runs built from approved attendance.",
      },
      { property: "og:title", content: "Payroll Runs" },
      {
        property: "og:description",
        content: "Review and publish payroll runs from approved attendance.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PayrollRunsPage,
});

function PayrollRunsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: runs = [] } = useQuery(payrollRunsQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // F65: default to the last completed month, not the running one — a run
  // can no longer be created for the current month anyway (F36).
  const [month, setMonth] = useState(previousMonthKey());
  const [teamId, setTeamId] = useState("");
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [publishConfirmText, setPublishConfirmText] = useState("");
  const [editingPayslip, setEditingPayslip] = useState<Payslip | null>(null);
  const [customItems, setCustomItems] = useState<CustomDeductionItem[]>([]);
  const [viewMode, setViewMode] = useState<"summary" | "detailed">("summary");
  const [isExportingBank, setIsExportingBank] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  function openItemizedModal(payslip: Payslip) {
    setEditingPayslip(payslip);
    const existing = (payslip.manual_deductions as any)?.itemized_deductions;
    if (Array.isArray(existing) && existing.length > 0) {
      setCustomItems(existing.map((item: any) => ({ ...item })));
    } else if (Number(payslip.deduction_other ?? 0) > 0) {
      setCustomItems([
        {
          id: Math.random().toString(36).slice(2),
          name: "Other Deductions",
          amount: Number(payslip.deduction_other),
        },
      ]);
    } else {
      setCustomItems([]);
    }
  }

  const isHr = isHrAdmin(me?.roles ?? []);
  const selected = runs.find((r) => r.id === selectedId) ?? runs[0] ?? null;
  const runId = selected?.id ?? null;

  const { data: payslips = [] } = useQuery(runPayslipsQuery(runId));
  const blockersFn = useServerFn(listRunBlockers);
  const { data: blockers = [] } = useQuery({
    queryKey: ["payroll-blockers", runId ?? "none"],
    enabled: !!runId && isHr && selected?.status === "draft",
    queryFn: async () => (runId ? blockersFn({ data: { runId } }) : []),
  });

  const conflictsFn = useServerFn(listPayPeriodConflicts);
  const { data: conflicts = [] } = useQuery({
    queryKey: ["payroll-conflicts", runId ?? "none"],
    enabled: !!runId && isHr && selected?.status !== "published",
    queryFn: async () => (runId ? conflictsFn({ data: { runId } }) : []),
  });
  const hasConflicts = conflicts.length > 0;

  const create = useServerFn(createPayrollRun);
  const calculate = useServerFn(calculatePayrollRun);
  const finalize = useServerFn(finalizePayrollRun);
  const publish = useServerFn(publishPayrollRun);
  const override = useServerFn(overrideBlocker);
  const deduct = useServerFn(setPayslipDeduction);
  const listStatutory = useServerFn(listStatutoryDetails);
  const exportEpf = useServerFn(exportEpfEcrFn);
  const exportEsic = useServerFn(exportEsicReturnFn);
  const exportPt = useServerFn(exportPtReturnFn);
  const exportForm24Q = useServerFn(exportForm24QFn);
  const exportSummary = useServerFn(exportPayrollRunSummaryFn);
  const [isExportingReport, setIsExportingReport] = useState(false);

  function downloadTextFile(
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

  async function handleExportReport(
    type: "ecr" | "esic" | "pt" | "form24q" | "summary",
  ) {
    if (!selected) return;
    try {
      setIsExportingReport(true);
      if (type === "ecr") {
        const res = await exportEpf({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/plain;charset=utf-8");
        toast.success(`Exported EPFO ECR (${res.recordCount} records)`);
      } else if (type === "esic") {
        const res = await exportEsic({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/csv;charset=utf-8");
        toast.success(`Exported ESIC Return (${res.recordCount} records)`);
      } else if (type === "pt") {
        const res = await exportPt({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/csv;charset=utf-8");
        toast.success(
          `Exported Karnataka PT Form 5 (${res.recordCount} records)`,
        );
      } else if (type === "form24q") {
        const res = await exportForm24Q({ data: { runId: selected.id } });
        downloadTextFile(res.content, res.filename, "text/csv;charset=utf-8");
        toast.success(
          `Exported Form 24Q Annexure-II (${res.recordCount} records)`,
        );
      } else if (type === "summary") {
        const res = await exportSummary({ data: { runId: selected.id } });
        downloadTextFile(
          JSON.stringify(res, null, 2),
          `run_summary_${selected.period_start.slice(0, 7)}.json`,
          "application/json",
        );
        toast.success("Exported Run Financial Summary");
      }
    } catch (err: any) {
      toast.error(`Export failed: ${err.message}`);
    } finally {
      setIsExportingReport(false);
    }
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["payroll-runs"] });
    queryClient.invalidateQueries({ queryKey: ["payslips"] });
    queryClient.invalidateQueries({ queryKey: ["payroll-blockers"] });
    queryClient.invalidateQueries({ queryKey: ["payroll-conflicts"] });
  }

  const deleteDraft = useServerFn(deletePayrollRun);
  const deleteRunMutation = useMutation({
    mutationFn: async (id: string) => deleteDraft({ data: { runId: id } }),
    onSuccess: () => {
      setDeleteModalOpen(false);
      setSelectedId(null);
      refresh();
      toast.success("Draft payroll run deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createRun = useMutation({
    mutationFn: async () => {
      const result = await create({ data: { month, teamId: teamId || null } });
      let calculated = false;
      let calcError: string | null = null;
      if (!result.existed) {
        try {
          await calculate({ data: { runId: result.runId } });
          calculated = true;
        } catch (err: any) {
          calcError = err.message;
        }
      }
      return { ...result, calculated, calcError };
    },
    onSuccess: (result) => {
      setSelectedId(result.runId);
      setPage(1);
      refresh();
      if (result.existed) {
        toast.info("That run already exists — opened it for you");
      } else if (result.calcError) {
        toast.warning(
          `Draft run created with items requiring attention: ${result.calcError}`,
        );
      } else {
        toast.success("Draft run created and calculated");
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const action = useMutation({
    mutationFn: async (kind: "calculate" | "finalize" | "publish") => {
      if (!runId) throw new Error("Pick a run.");
      if (kind === "calculate")
        return {
          message: "Wages recalculated",
          ...(await calculate({ data: { runId } })),
        };
      if (kind === "finalize")
        return {
          message: "Payroll run finalized",
          ...(await finalize({ data: { runId } })),
        };
      return {
        message: "Payslips published",
        ...(await publish({ data: { runId } })),
      };
    },
    onSuccess: (result: any) => {
      refresh();
      setPublishModalOpen(false);
      setFinalizeModalOpen(false);
      setPublishConfirmText("");
      toast.success(result.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const forceLop = useMutation({
    mutationFn: async (leaveRequestId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({
        data: {
          runId,
          leaveRequestId,
          kind: "pending_leave",
          note: "Unresolved at period close",
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("Counted as loss of pay for this run");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const overrideSalary = useMutation({
    mutationFn: async (employeeId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({
        data: {
          runId,
          employeeId,
          kind: "missing_salary",
          note: "Authorized unpaid/zero salary by HR",
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast.success("Zero salary authorized for this run");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveDeduction = useMutation({
    mutationFn: async ({
      payslipId,
      value,
      itemizedDeductions,
    }: {
      payslipId: string;
      value?: number;
      itemizedDeductions?: CustomDeductionItem[];
    }) =>
      deduct({
        data: {
          payslipId,
          ...(value !== undefined ? { deductions: value } : {}),
          ...(itemizedDeductions !== undefined ? { itemizedDeductions } : {}),
        },
      }),
    onMutate: async ({ payslipId, value, itemizedDeductions }) => {
      const queryKey = ["payslips", "run", runId ?? "none"];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<any[]>(queryKey);
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.map((p) => {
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
            const net = Math.max(0, Math.round(p.gross_pay - deductionValue));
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
          }),
        );
      }
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["payslips"] });
    },
  });

  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );
  const teamName = useCallback(
    (id: string | null) =>
      id ? (teamById.get(id) ?? "Team") : "All employees",
    [teamById],
  );

  const totals = useMemo(() => {
    let gross = 0;
    let net = 0;
    let basic = 0;
    let hra = 0;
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
      basic += Number((p as any).basic_wage || 0);
      hra += Number((p as any).hra || 0);
      special += Number((p as any).special_allowance || 0);
      pf += Number(p.deduction_pf || 0);
      esi += Number(p.deduction_esi || 0);
      pt += Number(p.deduction_pt || 0);
      tds += Number(p.deduction_tds || 0);
      other += Number(p.deduction_other || 0);
    }
    return { gross, net, basic, hra, special, pf, esi, pt, tds, other };
  }, [payslips]);

  const totalPages = Math.max(1, Math.ceil(payslips.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedPayslips = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return payslips.slice(start, start + PAGE_SIZE);
  }, [payslips, currentPage]);

  if (!isHr) {
    return (
      <AppShell title="Payroll Runs">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can open payroll runs.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell wide title="Payroll Runs">
      {/* Cockpit Operational Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            HR Operations: Monthly Payroll &amp; Statutory Settlement Cockpit
          </span>
          <span>• Asia/Kolkata (IST)</span>
        </div>
        <div className="flex items-center gap-2">
          {/* allowed exception: status dot */}
          <span className="inline-block size-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
          <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
            Compliant Pipeline
          </span>
        </div>
      </div>

      <section className="mb-6 flex flex-wrap items-end gap-2 rounded-md border border-border/80 bg-card p-4 shadow-xs">
        <div className="space-y-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="run-month"
          >
            Period
          </label>
          <Input
            id="run-month"
            type="month"
            value={month}
            max={previousMonthKey()}
            onChange={(e) => setMonth(e.target.value)}
            className="h-8 w-44 text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="run-team"
          >
            Scope
          </label>
          <select
            id="run-team"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs tabular-nums"
          >
            <option value="">All employees</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <Button
          size="sm"
          onClick={() => createRun.mutate()}
          disabled={createRun.isPending}
        >
          Create draft run
        </Button>
      </section>

      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-1">
          <h2 className="mb-2 text-xs font-semibold text-muted-foreground">
            History
          </h2>
          {runs.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No payroll runs recorded yet.
            </p>
          )}
          <div className="flex lg:flex-col overflow-x-auto gap-2 lg:gap-1 pb-2 lg:pb-0">
            {runs.map((run) => (
              <button
                key={run.id}
                onClick={() => setSelectedId(run.id)}
                className={`shrink-0 lg:w-full rounded-md border border-border px-3 py-2 text-left text-xs transition-colors hover:bg-accent ${
                  run.id === runId
                    ? "bg-accent font-medium border-primary/40"
                    : "bg-card shadow-none"
                }`}
              >
                <div className="font-medium">
                  {monthLabel(run.period_start.slice(0, 7))}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="truncate max-w-[100px]">
                    {teamName(run.team_id)}
                  </span>
                  <StatusChip status={run.status} />
                </div>
              </button>
            ))}
          </div>
        </aside>

        <div className="min-w-0">
          {!selected && (
            <p className="text-sm text-muted-foreground">
              Select a payroll run from the history or generate a new batch.
            </p>
          )}

          {selected && (
            <>
              {hasConflicts && (
                <div
                  role="alert"
                  className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
                >
                  <p className="font-semibold text-destructive">
                    Overlapping pay periods — this run can't be finalized or
                    published
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {conflicts.map((c) => (
                      <li
                        key={c.otherRunId}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          Clashes with the {c.otherStatus}{" "}
                          {teamName(c.otherTeamId)} run ({c.otherStart} to{" "}
                          {c.otherEnd})
                          {c.employees.length > 0
                            ? `: ${c.employees.map((e) => e.name).join(", ")} would be paid twice.`
                            : " — it covers the same people and dates."}
                        </div>
                        {c.otherRunId && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 text-xs px-2 shrink-0"
                            onClick={() => setSelectedId(c.otherRunId)}
                          >
                            Open conflicting run
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-muted-foreground">
                    Remove the duplicate run before continuing.
                  </p>
                </div>
              )}
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className="mr-auto">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    {monthLabel(selected.period_start.slice(0, 7))} —{" "}
                    {teamName(selected.team_id)}
                  </h2>
                </div>
                {selected.status === "draft" && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => action.mutate("calculate")}
                      disabled={action.isPending}
                    >
                      Recalculate wages
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => setFinalizeModalOpen(true)}
                      disabled={
                        action.isPending ||
                        payslips.length === 0 ||
                        hasConflicts
                      }
                    >
                      Finalize payroll run
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive-text hover:bg-destructive/10"
                      onClick={() => setDeleteModalOpen(true)}
                      disabled={deleteRunMutation.isPending}
                    >
                      <Trash2 className="mr-1.5 size-4" />
                      Delete draft
                    </Button>
                  </>
                )}
                {selected.status === "finalized" && (
                  <Button
                    size="sm"
                    onClick={() => setPublishModalOpen(true)}
                    disabled={action.isPending || hasConflicts}
                  >
                    Publish payslips
                  </Button>
                )}
                {selected.status === "published" && (
                  <StatusChip
                    status="published"
                    label={`Published on ${selected.published_at?.slice(0, 10)}`}
                  />
                )}
                {payslips.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const XLSX = await import("xlsx");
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
                        "PF",
                        "ESI",
                        "PT",
                        "TDS",
                        "Other Deductions",
                        "Total Deductions",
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
                        (p as any).basic_wage ?? 0,
                        (p as any).hra ?? 0,
                        (p as any).special_allowance ?? 0,
                        p.deduction_pf ?? 0,
                        p.deduction_esi ?? 0,
                        p.deduction_pt ?? 0,
                        p.deduction_tds ?? 0,
                        p.deduction_other ?? 0,
                        p.total_deductions ?? p.deductions,
                        p.net_pay,
                      ]);
                      const ws = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
                      const wb = XLSX.utils.book_new();
                      const period = selected.period_start.slice(0, 7);
                      XLSX.utils.book_append_sheet(wb, ws, "Payroll Register");
                      XLSX.writeFile(wb, `payroll_register_${period}.xlsx`);
                    }}
                  >
                    <Download className="mr-1.5 size-4" /> Export Register
                  </Button>
                )}

                {selected && payslips.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isExportingBank}
                    onClick={async () => {
                      try {
                        setIsExportingBank(true);
                        const statutoryDetails = await listStatutory();
                        const statById = new Map(
                          statutoryDetails.map((s) => [s.id, s]),
                        );
                        const XLSX = await import("xlsx");
                        const header = [
                          "Employee Name",
                          "Beneficiary Account Holder",
                          "Bank Name",
                          "Account Number",
                          "IFSC Code",
                          "Disbursable Net Amount (INR)",
                          "Payment Narration",
                        ];
                        const period = selected.period_start.slice(0, 7);
                        const dataRows = payslips.map((p) => {
                          const stat = statById.get(p.employee_id);
                          return [
                            p.employee_name,
                            stat?.bank_account_holder_name || p.employee_name,
                            stat?.bank_name || "N/A",
                            stat?.bank_account_number || "N/A",
                            stat?.bank_ifsc || "N/A",
                            p.net_pay,
                            `Salary for ${period}`,
                          ];
                        });
                        const ws = XLSX.utils.aoa_to_sheet([
                          header,
                          ...dataRows,
                        ]);
                        const wb = XLSX.utils.book_new();
                        XLSX.utils.book_append_sheet(
                          wb,
                          ws,
                          "Bank Payout Batch",
                        );
                        XLSX.writeFile(wb, `bank_payout_${period}.xlsx`);
                        toast.success("Bank payout batch file generated");
                      } catch (err: any) {
                        toast.error(
                          `Could not export bank payout: ${err.message}`,
                        );
                      } finally {
                        setIsExportingBank(false);
                      }
                    }}
                  >
                    <Download className="mr-1.5 size-4" /> Export Bank Payout
                  </Button>
                )}

                {selected &&
                  (selected.status === "finalized" ||
                    selected.status === "published") &&
                  payslips.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isExportingReport}
                        >
                          <FileText className="mr-1.5 size-4" /> Statutory
                          Reports
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuLabel>
                          Compliance Returns
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => handleExportReport("ecr")}
                        >
                          EPFO ECR Text (#~#)
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleExportReport("esic")}
                        >
                          ESIC Return (CSV)
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleExportReport("pt")}
                        >
                          Karnataka PT Form 5 (CSV)
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleExportReport("form24q")}
                        >
                          Form 24Q Annexure-II (CSV)
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => handleExportReport("summary")}
                        >
                          Run Audit Summary (JSON)
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
              </div>

              {selected.status === "draft" && blockers.length > 0 && (
                <section className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-300 shadow-none">
                  <h3 className="text-sm font-semibold text-foreground">
                    {blockers.length} item(s) require attention before
                    calculation
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Resolve pending leave requests or missing employee salaries,
                    or authorize an override.
                  </p>
                  <ul className="mt-3 space-y-2">
                    {blockers.map((blocker: any) => (
                      <li
                        key={blocker.id}
                        className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">
                            {blocker.employee_name}
                          </span>
                          <StatusChip status={blocker.kind} />
                          {blocker.suggestedActionLabel && (
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                                blocker.suggestedAction ===
                                "override_and_proceed"
                                  ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400"
                                  : blocker.suggestedAction ===
                                      "must_resolve_first"
                                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                                    : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-400"
                              }`}
                            >
                              {blocker.suggestedActionLabel}
                            </span>
                          )}
                          <span className="text-muted-foreground">
                            {blocker.reason}
                          </span>
                        </div>
                        {blocker.kind === "missing_salary" ? (
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={overrideSalary.isPending}
                              onClick={() =>
                                overrideSalary.mutate(blocker.employee_id)
                              }
                            >
                              Authorize Zero Salary
                            </Button>
                            <Link
                              to="/employees"
                              className="text-xs text-primary underline hover:text-primary/80"
                            >
                              Edit in People
                            </Link>
                          </div>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={forceLop.isPending}
                            onClick={() => forceLop.mutate(blocker.id)}
                          >
                            Record as Loss of Pay
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {selected.items_requiring_attention &&
                selected.items_requiring_attention.length > 0 && (
                  <section className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground shadow-none">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-400" />
                      <div>
                        <h4 className="font-semibold text-amber-950 dark:text-amber-200">
                          {selected.items_requiring_attention.length} attendance
                          code(s) defaulted to Loss of Pay
                        </h4>
                        <p className="mt-1 text-muted-foreground">
                          The following codes have no configured Payroll
                          Treatment and were treated as Unpaid Loss of Pay
                          during payroll calculation:
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {selected.items_requiring_attention.map(
                            (item, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-950 dark:text-amber-100"
                              >
                                {item.shortCode ?? item.codeId}
                              </span>
                            ),
                          )}
                        </div>
                        <p className="mt-2 text-muted-foreground">
                          Configure their treatment in{" "}
                          <Link
                            to="/codes"
                            className="font-medium text-primary underline hover:text-primary/80"
                          >
                            Attendance Codes
                          </Link>{" "}
                          and recalculate wages if needed.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

              {payslips.length > 0 && (
                <StatRow className="mb-4">
                  <Stat label="Total Employees" value={payslips.length} />
                  <Stat
                    label="Gross Remuneration"
                    value={formatMoney(totals.gross)}
                  />
                  <Stat
                    label="Total Deductions"
                    value={formatMoney(totals.gross - totals.net)}
                  />
                  <Stat
                    label="Net Disbursable"
                    value={formatMoney(totals.net)}
                  />
                </StatRow>
              )}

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
                        ? "bg-background text-foreground shadow-xs"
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
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Detailed Breakdown
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border border-border bg-card text-card-foreground shadow-none">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-muted text-xs">
                    <tr>
                      <th className="sticky left-0 z-10 bg-muted px-3 py-2 text-left font-medium">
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
                      <th className="px-2 py-2 text-right font-medium">
                        Gross
                      </th>
                      {viewMode === "detailed" ? (
                        <>
                          <th className="px-2 py-2 text-right font-medium">
                            Basic
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            HRA
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            Special
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            PF
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            ESI
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            PT
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            TDS
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            Other
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            Total Ded.
                          </th>
                        </>
                      ) : (
                        <th className="px-2 py-2 text-right font-medium">
                          Deductions
                        </th>
                      )}
                      <th className="px-2 py-2 text-right font-medium">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPayslips.map((payslip) => (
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
                          {formatMoney(payslip.base_salary)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">
                          {formatMoney(payslip.gross_pay)}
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
                              {(((payslip.manual_deductions as any)
                                ?.itemized_deductions?.length ?? 0) > 0 ||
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
                        </td>
                        <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                          {formatMoney(payslip.net_pay)}
                        </td>
                      </tr>
                    ))}
                    {payslips.length === 0 && (
                      <tr className="border-t">
                        <td
                          colSpan={
                            PAYSLIP_DAY_COLUMNS.length +
                            (viewMode === "detailed" ? 13 : 5)
                          }
                          className="px-3 py-6 text-center text-muted-foreground"
                        >
                          No payslips calculated yet — select "Recalculate
                          wages" to compute payable days and deductions.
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
                      onClick={() =>
                        setPage((p) => Math.min(totalPages, p + 1))
                      }
                      aria-label="Next page"
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Publish Verification Modal */}
      <Dialog open={publishModalOpen} onOpenChange={setPublishModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Confirm Payroll Publication
            </DialogTitle>
            <DialogDescription>
              Publishing this run permanently locks it into PostgreSQL as
              immutable financial history.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="rounded border bg-muted/40 p-3 space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Period:</span>
                <span className="font-semibold">
                  {selected?.period_start} – {selected?.period_end}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Employees Included:
                </span>
                <span className="font-semibold">{payslips.length}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Total Net Disbursement:
                </span>
                <span className="font-semibold">{formatMoney(totals.net)}</span>
              </div>
            </div>

            <div className="rounded border border-destructive/30 bg-destructive/10 p-2.5 text-destructive-text">
              <strong>Irrevocable Legal Lock:</strong> Once published, payslips
              become visible to employees and database triggers permanently
              abort any update or deletion. Future corrections must be processed
              as adjustments in subsequent months.
            </div>

            <div className="space-y-1">
              <Label htmlFor="confirm-publish" className="text-xs">
                Type <strong className="text-foreground">PUBLISH</strong> to
                confirm:
              </Label>
              <Input
                id="confirm-publish"
                value={publishConfirmText}
                onChange={(e) => setPublishConfirmText(e.target.value)}
                placeholder="PUBLISH"
                className="h-8 text-xs font-mono"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPublishModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={action.isPending || publishConfirmText !== "PUBLISH"}
              onClick={() => action.mutate("publish")}
            >
              Confirm &amp; Publish Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Finalize Confirmation Modal */}
      <Dialog open={finalizeModalOpen} onOpenChange={setFinalizeModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Payroll Finalization</DialogTitle>
            <DialogDescription>
              Review net disbursable totals before finalizing this payroll run.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="rounded border bg-muted/40 p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Period:</span>
                <span className="font-semibold">
                  {selected?.period_start} – {selected?.period_end}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Scope:</span>
                <span className="font-semibold">
                  {teamName(selected?.team_id ?? null)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Employees Included:
                </span>
                <span className="font-semibold">{payslips.length}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Gross Remuneration:
                </span>
                <span className="font-semibold">
                  {formatMoney(totals.gross)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Total Deductions:</span>
                <span className="font-semibold">
                  {formatMoney(totals.gross - totals.net)}
                </span>
              </div>
              <div className="flex justify-between border-t pt-1.5 font-bold text-foreground">
                <span>Net Disbursable:</span>
                <span className="text-emerald-800 dark:text-emerald-400">
                  {formatMoney(totals.net)}
                </span>
              </div>
            </div>

            <p className="text-muted-foreground">
              Finalizing locks calculations and validates attendance. You can
              then review and publish payslips to employees.
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFinalizeModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={action.isPending}
              onClick={() => action.mutate("finalize")}
            >
              Confirm Finalize
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Draft Modal */}
      <Dialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Delete Draft Payroll Run
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this draft run? All calculated
              payslips and custom deduction overrides in this draft will be
              removed.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text">
            Period: {selected?.period_start} to {selected?.period_end} (
            {teamName(selected?.team_id ?? null)})
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleteModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleteRunMutation.isPending || !selected}
              onClick={() => selected && deleteRunMutation.mutate(selected.id)}
            >
              Delete Draft Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!editingPayslip}
        onOpenChange={(open) => {
          if (!open) setEditingPayslip(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Itemized Deductions</DialogTitle>
            <DialogDescription>
              {editingPayslip?.employee_name} — Gross Pay:{" "}
              {formatMoney(editingPayslip?.gross_pay ?? 0)}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="rounded-md border bg-muted/30 p-2.5 text-xs space-y-1">
              <span className="font-semibold text-muted-foreground block mb-1">
                Statutory Deductions
              </span>
              <div className="grid grid-cols-2 gap-1 tabular-nums">
                <div>PF: {formatMoney(editingPayslip?.deduction_pf ?? 0)}</div>
                <div>
                  ESI: {formatMoney(editingPayslip?.deduction_esi ?? 0)}
                </div>
                <div>PT: {formatMoney(editingPayslip?.deduction_pt ?? 0)}</div>
                <div>
                  TDS: {formatMoney(editingPayslip?.deduction_tds ?? 0)}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">
                Custom / Other Deductions
              </Label>
              {customItems.length === 0 ? (
                <p className="text-xs text-muted-foreground italic py-1">
                  No custom deduction items added.
                </p>
              ) : (
                customItems.map((item, idx) => (
                  <div key={item.id || idx} className="flex items-center gap-2">
                    <Input
                      placeholder="Deduction name (e.g. Loan, Advance)"
                      value={item.name}
                      disabled={selected?.status !== "draft"}
                      onChange={(e) => {
                        const updated = [...customItems];
                        updated[idx] = { ...item, name: e.target.value };
                        setCustomItems(updated);
                      }}
                      className="h-8 flex-1 text-xs"
                    />
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="Amount"
                      value={item.amount || ""}
                      disabled={selected?.status !== "draft"}
                      onChange={(e) => {
                        const updated = [...customItems];
                        updated[idx] = {
                          ...item,
                          amount: Math.max(0, Number(e.target.value) || 0),
                        };
                        setCustomItems(updated);
                      }}
                      className="h-8 w-24 text-right text-xs tabular-nums"
                    />
                    {selected?.status === "draft" && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          setCustomItems(
                            customItems.filter((_, i) => i !== idx),
                          );
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                ))
              )}

              {selected?.status === "draft" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 text-xs"
                  onClick={() => {
                    setCustomItems([
                      ...customItems,
                      {
                        id: Math.random().toString(36).slice(2),
                        name: "",
                        amount: 0,
                      },
                    ]);
                  }}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Add Deduction Item
                </Button>
              )}
            </div>

            <div className="mt-4 rounded-md bg-muted/50 p-2.5 text-xs space-y-1">
              <div className="flex justify-between">
                <span>Itemized Subtotal:</span>
                <span className="font-medium tabular-nums">
                  {formatMoney(
                    customItems.reduce(
                      (s, it) => s + (Number(it.amount) || 0),
                      0,
                    ),
                  )}
                </span>
              </div>
              <div className="flex justify-between font-semibold border-t pt-1">
                <span>Total Deductions:</span>
                <span className="tabular-nums">
                  {formatMoney(
                    Number(editingPayslip?.deduction_pf ?? 0) +
                      Number(editingPayslip?.deduction_esi ?? 0) +
                      Number(editingPayslip?.deduction_pt ?? 0) +
                      Number(editingPayslip?.deduction_tds ?? 0) +
                      customItems.reduce(
                        (s, it) => s + (Number(it.amount) || 0),
                        0,
                      ),
                  )}
                </span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditingPayslip(null)}
            >
              Cancel
            </Button>
            {selected?.status === "draft" && (
              <Button
                size="sm"
                disabled={saveDeduction.isPending}
                onClick={async () => {
                  if (!editingPayslip) return;
                  for (const it of customItems) {
                    if (!it.name.trim()) {
                      toast.error("Every deduction item requires a name.");
                      return;
                    }
                  }
                  await saveDeduction.mutateAsync({
                    payslipId: editingPayslip.id,
                    itemizedDeductions: customItems,
                  });
                  setEditingPayslip(null);
                  toast.success("Deductions updated");
                }}
              >
                Save Deductions
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
