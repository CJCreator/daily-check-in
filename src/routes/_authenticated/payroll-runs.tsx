import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import { Input } from "@/components/ui/input";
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
  type CustomDeductionItem,
  type Payslip,
} from "@/lib/payroll";
import {
  listRunBlockers,
  listPayPeriodConflicts,
} from "@/lib/payroll.functions";
import { AttentionPanel } from "@/features/payroll/components/AttentionPanel";
import { BlockersPanel } from "@/features/payroll/components/BlockersPanel";
import { ConflictsBanner } from "@/features/payroll/components/ConflictsBanner";
import { DeleteDraftDialog } from "@/features/payroll/components/DeleteDraftDialog";
import { FinalizeDialog } from "@/features/payroll/components/FinalizeDialog";
import { ItemizedDeductionsDialog } from "@/features/payroll/components/ItemizedDeductionsDialog";
import { PayslipTable } from "@/features/payroll/components/PayslipTable";
import { PublishDialog } from "@/features/payroll/components/PublishDialog";
import { RunHistory } from "@/features/payroll/components/RunHistory";
import { RunToolbar } from "@/features/payroll/components/RunToolbar";
import { usePayrollExports } from "@/features/payroll/hooks/usePayrollExports";
import { usePayrollMutations } from "@/features/payroll/hooks/usePayrollMutations";
import {
  computePayslipTotals,
  initialCustomItems,
  PAGE_SIZE,
} from "@/features/payroll/helpers";

export const Route = createFileRoute("/_authenticated/payroll-runs")({
  head: () => ({
    meta: [
      { title: "Payroll Runs — CheckInDaily" },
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
  const { data: me } = useQuery(meQuery);
  const runsQuery = useQuery(payrollRunsQuery);
  const runs = runsQuery.data ?? [];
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
  const [page, setPage] = useState(1);

  function openItemizedModal(payslip: Payslip) {
    setEditingPayslip(payslip);
    setCustomItems(initialCustomItems(payslip));
  }

  const isHr = isHrAdmin(me?.roles ?? []);
  const selected = runs.find((r) => r.id === selectedId) ?? runs[0] ?? null;
  const runId = selected?.id ?? null;

  const payslipsQuery = useQuery(runPayslipsQuery(runId));
  const payslips = useMemo(
    () => payslipsQuery.data ?? [],
    [payslipsQuery.data],
  );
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

  const {
    deleteRunMutation,
    createRun,
    action,
    forceLop,
    overrideSalary,
    saveDeduction,
  } = usePayrollMutations({
    runId,
    month,
    teamId,
    onDeleted: () => {
      setDeleteModalOpen(false);
      setSelectedId(null);
    },
    onCreated: (newRunId) => {
      setSelectedId(newRunId);
      setPage(1);
    },
    onActionDone: () => {
      setPublishModalOpen(false);
      setFinalizeModalOpen(false);
      setPublishConfirmText("");
    },
  });
  const {
    isExportingReport,
    isExportingBank,
    handleExportReport,
    handleExportRegister,
    handleExportBank,
  } = usePayrollExports(selected, payslips);

  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );
  const teamName = useCallback(
    (id: string | null) =>
      id ? (teamById.get(id) ?? "Team") : "All employees",
    [teamById],
  );

  const totals = useMemo(() => computePayslipTotals(payslips), [payslips]);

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
          <QueryState
            query={runsQuery}
            className="py-4"
            empty={{ heading: "No payroll runs recorded yet." }}
          >
            {() => (
              <RunHistory
                runs={runs}
                runId={runId}
                teamName={teamName}
                setSelectedId={setSelectedId}
              />
            )}
          </QueryState>
        </aside>

        <div className="min-w-0">
          <QueryState
            query={runsQuery}
            className="py-4"
            empty={{
              heading:
                "Select a payroll run from the history or generate a new batch.",
            }}
          >
            {() =>
              selected && (
                <>
                  {hasConflicts && (
                    <ConflictsBanner
                      conflicts={conflicts}
                      teamName={teamName}
                      setSelectedId={setSelectedId}
                    />
                  )}
                  <RunToolbar
                    selected={selected}
                    payslips={payslips}
                    teamName={teamName}
                    hasConflicts={hasConflicts}
                    actionPending={action.isPending}
                    deletePending={deleteRunMutation.isPending}
                    isExportingBank={isExportingBank}
                    isExportingReport={isExportingReport}
                    onRecalculate={() => action.mutate("calculate")}
                    onOpenFinalize={() => setFinalizeModalOpen(true)}
                    onOpenPublish={() => setPublishModalOpen(true)}
                    onOpenDelete={() => setDeleteModalOpen(true)}
                    handleExportRegister={handleExportRegister}
                    handleExportBank={handleExportBank}
                    handleExportReport={handleExportReport}
                  />

                  {selected.status === "draft" && blockers.length > 0 && (
                    <BlockersPanel
                      blockers={blockers}
                      overrideSalary={overrideSalary}
                      forceLop={forceLop}
                    />
                  )}

                  {selected.items_requiring_attention &&
                    selected.items_requiring_attention.length > 0 && (
                      <AttentionPanel selected={selected} />
                    )}

                  <QueryState query={payslipsQuery} className="py-4">
                    {() => (
                      <>
                        {payslips.length > 0 && (
                          <StatRow className="mb-4">
                            <Stat
                              label="Total Employees"
                              value={payslips.length}
                            />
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
                        <PayslipTable
                          selected={selected}
                          payslips={payslips}
                          pagedPayslips={pagedPayslips}
                          totals={totals}
                          viewMode={viewMode}
                          setViewMode={setViewMode}
                          currentPage={currentPage}
                          totalPages={totalPages}
                          setPage={setPage}
                          pageSize={PAGE_SIZE}
                          openItemizedModal={openItemizedModal}
                          saveDeduction={saveDeduction}
                        />
                      </>
                    )}
                  </QueryState>
                </>
              )
            }
          </QueryState>
        </div>
      </div>

      <PublishDialog
        open={publishModalOpen}
        onOpenChange={setPublishModalOpen}
        selected={selected}
        payslips={payslips}
        totals={totals}
        confirmText={publishConfirmText}
        setConfirmText={setPublishConfirmText}
        actionPending={action.isPending}
        onConfirm={() => action.mutate("publish")}
      />
      <FinalizeDialog
        open={finalizeModalOpen}
        onOpenChange={setFinalizeModalOpen}
        selected={selected}
        payslips={payslips}
        totals={totals}
        teamName={teamName}
        actionPending={action.isPending}
        onConfirm={() => action.mutate("finalize")}
      />
      <DeleteDraftDialog
        open={deleteModalOpen}
        onOpenChange={setDeleteModalOpen}
        selected={selected}
        teamName={teamName}
        deletePending={deleteRunMutation.isPending}
        onConfirm={(id) => deleteRunMutation.mutate(id)}
      />
      <ItemizedDeductionsDialog
        editingPayslip={editingPayslip}
        setEditingPayslip={setEditingPayslip}
        customItems={customItems}
        setCustomItems={setCustomItems}
        selected={selected}
        saveDeduction={saveDeduction}
      />
    </AppShell>
  );
}
