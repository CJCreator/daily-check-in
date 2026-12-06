import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createServerFn, useServerFn } from "@tanstack/react-start";
import { Activity, ShieldAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  isHrAdmin,
  meQuery,
  payrollRunsQuery,
  runPayslipsQuery,
  teamsQuery,
} from "@/lib/data";
import { monthLabel, previousMonthKey } from "@/lib/month";
import { payrollScreenAccess } from "@/lib/permissions";
import {
  formatMoney,
  type CustomDeductionItem,
  type Payslip,
} from "@/lib/payroll";
import {
  listRunBlockers,
  listPayPeriodConflicts,
  publishPayrollRun,
} from "@/lib/payroll.functions";
import { toUserMessage } from "@/lib/user-message";
import { AttentionPanel } from "@/features/payroll/components/AttentionPanel";
import { BlockersPanel } from "@/features/payroll/components/BlockersPanel";
import { ConflictsBanner } from "@/features/payroll/components/ConflictsBanner";
import { RecalcBanner } from "@/features/payroll/components/RecalcBanner";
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

/* ------------------------------------------------------------------ server functions */
// Owner Override and Admin confirm-only. The bodies live in src/lib/payroll.server.ts, which checks
// permissions; the database (migration 0123) re-checks the owner flag and the maker-checker rule.

const listRunsForConfirm = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    (await import("@/lib/payroll.server")).listRunsForConfirmCore(context),
  );

const payrollOwnerStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    (await import("@/lib/payroll.server")).payrollOwnerStatusCore(context),
  );

const publishRunAsOwner = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string; reason: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId), reason: String(input.reason ?? "") };
  })
  .handler(async ({ data, context }) =>
    (await import("@/lib/payroll.server")).publishPayrollRunCore(
      { runId: data.runId, ownerOverride: { reason: data.reason } },
      context,
    ),
  );

const payrollOwnerSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    (await import("@/lib/payroll.server")).payrollOwnerSettingsCore(context),
  );

const setPayrollOwner = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { userId: string; isOwner: boolean; reason: string }) => {
    if (!input?.userId) throw new Error("Choose a user.");
    return {
      userId: String(input.userId),
      isOwner: Boolean(input.isOwner),
      reason: String(input.reason ?? ""),
    };
  })
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return (await import("@/lib/payroll.server")).setPayrollOwnerCore(
      data,
      context,
    );
  });

const OWNER_CONFIRM_PHRASE = "PUBLISH AS OWNER";

function formatIst(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function PayrollRunsPage() {
  const { data: me } = useQuery(meQuery);
  const access = payrollScreenAccess(me?.roles ?? []);
  if (access === "confirm") return <ConfirmOnlyPayrollPage />;
  return <HrPayrollRunsPage />;
}

function HrPayrollRunsPage() {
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
                  {/* needs_recalc arrives with 0134; before it the column is absent and this hides. */}
                  <RecalcBanner
                    needsRecalc={selected.needs_recalc}
                    status={selected.status}
                  />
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

                  {selected.status === "finalized" &&
                    !!me?.userId &&
                    (selected as { prepared_by_user_id?: string | null })
                      .prepared_by_user_id === me.userId && (
                      <OwnerPublishBar runId={selected.id} />
                    )}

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

      {/* A person who is both HR and Admin (a one-person company) chooses the owner here. */}
      {(me?.roles ?? []).includes("admin") && (
        <div className="mt-6">
          <PayrollOwnerCard />
        </div>
      )}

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

/* ------------------------------------------------------------------ Owner Override */

/**
 * Shown to the person who finalized the run. Only the designated payroll owner gets the button,
 * and it always needs a reason and a typed confirmation. The database refuses anyone else.
 */
function OwnerPublishBar({ runId }: { runId: string }) {
  const queryClient = useQueryClient();
  const statusFn = useServerFn(payrollOwnerStatus);
  const { data: status } = useQuery({
    queryKey: ["payroll-owner-status"],
    queryFn: () => statusFn(),
  });
  const [open, setOpen] = useState(false);

  if (!status) return null;
  if (!status.available || !status.isOwner) {
    return (
      <p className="mb-4 rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        You finalized this run, so a different HR or Admin user must publish it.
      </p>
    );
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs">
      <ShieldAlert className="size-4 text-destructive-text" />
      <span className="mr-auto">
        You finalized this run. If no second approver is available, you can
        publish it as the payroll owner. This is recorded as a critical audit
        event.
      </span>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Publish as owner
      </Button>
      <OwnerPublishDialog
        open={open}
        onOpenChange={setOpen}
        runId={runId}
        onDone={() => {
          void queryClient.invalidateQueries();
        }}
      />
    </div>
  );
}

function OwnerPublishDialog({
  open,
  onOpenChange,
  runId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  runId: string;
  onDone: () => void;
}) {
  const publishFn = useServerFn(publishRunAsOwner);
  const [reason, setReason] = useState("");
  const [phrase, setPhrase] = useState("");
  const mutation = useMutation({
    mutationFn: () => publishFn({ data: { runId, reason } }),
    onSuccess: (res) => {
      toast.success(`Published ${res.count} payslips as owner`);
      if (res.pdfLinkWarning) toast.warning(res.pdfLinkWarning);
      onOpenChange(false);
      setReason("");
      setPhrase("");
      onDone();
    },
    onError: (e) =>
      toast.error(toUserMessage(e, "Could not publish this run as owner.")),
  });
  const ready =
    reason.trim().length >= 10 && phrase.trim() === OWNER_CONFIRM_PHRASE;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive-text">
            Publish as payroll owner
          </DialogTitle>
          <DialogDescription>
            Normally a second person checks payroll before it is published. Use
            this only when no other HR or Admin user can confirm. Your name and
            reason go into the audit log as a critical event.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label
              className="text-xs font-medium text-muted-foreground"
              htmlFor="owner-reason"
            >
              Why can no one else confirm this run?
            </label>
            <Textarea
              id="owner-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              placeholder="For example: the only other approver is on leave until the 10th and salaries are due on the 7th."
            />
          </div>
          <div className="space-y-1.5">
            <label
              className="text-xs font-medium text-muted-foreground"
              htmlFor="owner-phrase"
            >
              Type {OWNER_CONFIRM_PHRASE} to confirm
            </label>
            <Input
              id="owner-phrase"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!ready || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Publish as owner
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Admin confirm-only */

/**
 * Admin (payroll.publish without payroll.run) sees finalized and published runs with totals and can
 * publish. No edit controls are rendered; the server refuses payroll edits without payroll.run.
 */
function ConfirmOnlyPayrollPage() {
  const queryClient = useQueryClient();
  const listFn = useServerFn(listRunsForConfirm);
  const runsQuery = useQuery({
    queryKey: ["payroll-confirm-runs"],
    queryFn: () => listFn(),
  });
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    runs.find((r) => r.id === selectedId) ??
    runs.find((r) => r.status === "finalized") ??
    runs[0] ??
    null;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const publishFn = useServerFn(publishPayrollRun);
  const publish = useMutation({
    mutationFn: (runId: string) => publishFn({ data: { runId } }),
    onSuccess: (res) => {
      toast.success(`Published ${res.count} payslips`);
      if (res.pdfLinkWarning) toast.warning(res.pdfLinkWarning);
      setConfirmOpen(false);
      setConfirmText("");
      void queryClient.invalidateQueries({
        queryKey: ["payroll-confirm-runs"],
      });
    },
    onError: (e) => toast.error(toUserMessage(e, "Could not publish payroll.")),
  });

  return (
    <AppShell wide title="Payroll Runs">
      <p className="mb-4 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground">
        Confirm-only view. HR prepares and finalizes payroll; you check the
        totals and publish. Times are in IST.
      </p>
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-1">
          <h2 className="mb-2 text-xs font-semibold text-muted-foreground">
            Runs to confirm
          </h2>
          <QueryState
            query={runsQuery}
            className="py-4"
            empty={{ heading: "No finalized payroll runs yet." }}
          >
            {() => (
              <ul className="space-y-1">
                {runs.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(r.id)}
                      className={`w-full rounded-md px-3 py-2 text-left text-xs ${
                        selected?.id === r.id
                          ? "bg-primary/10 font-semibold text-foreground"
                          : "text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {monthLabel(r.period_start.slice(0, 7))} — {r.teamName}
                      <span className="block font-normal">
                        {r.status === "finalized"
                          ? "Waiting for you to publish"
                          : "Published"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </aside>
        <div className="min-w-0 space-y-4">
          {selected && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-base font-semibold tracking-tight text-foreground">
                  {monthLabel(selected.period_start.slice(0, 7))} —{" "}
                  {selected.teamName}
                </h2>
                {selected.status === "finalized" ? (
                  <Button
                    size="sm"
                    onClick={() => setConfirmOpen(true)}
                    disabled={publish.isPending || selected.employees === 0}
                  >
                    Publish payslips
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Published {formatIst(selected.published_at)}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Finalized {formatIst(selected.finalized_at)}
                {selected.preparedByName
                  ? ` by ${selected.preparedByName}`
                  : ""}
                .
              </p>
              <StatRow>
                <Stat label="Total Employees" value={selected.employees} />
                <Stat
                  label="Gross Remuneration"
                  value={formatMoney(selected.gross)}
                />
                <Stat
                  label="Total Deductions"
                  value={formatMoney(selected.deductions)}
                />
                <Stat
                  label="Net Disbursable"
                  value={formatMoney(selected.net)}
                />
              </StatRow>
            </>
          )}
          <PayrollOwnerCard />
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Confirm payroll publication
            </DialogTitle>
            <DialogDescription>
              Publishing locks this run for good and sends every employee their
              payslip. Net pay: {selected ? formatMoney(selected.net) : ""}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label
              className="text-xs font-medium text-muted-foreground"
              htmlFor="confirm-publish"
            >
              Type PUBLISH to confirm
            </label>
            <Input
              id="confirm-publish"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                confirmText.trim() !== "PUBLISH" ||
                publish.isPending ||
                !selected
              }
              onClick={() => selected && publish.mutate(selected.id)}
            >
              Publish payslips
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

/** Admin only: choose who may use Owner Override. Every change needs a reason and is audit-logged. */
function PayrollOwnerCard() {
  const queryClient = useQueryClient();
  const settingsFn = useServerFn(payrollOwnerSettings);
  const setFn = useServerFn(setPayrollOwner);
  const settings = useQuery({
    queryKey: ["payroll-owner-settings"],
    queryFn: () => settingsFn(),
    retry: false,
  });
  const [reason, setReason] = useState("");
  const change = useMutation({
    mutationFn: (v: { userId: string; isOwner: boolean }) =>
      setFn({ data: { ...v, reason } }),
    onSuccess: () => {
      toast.success("Payroll owner updated");
      setReason("");
      void queryClient.invalidateQueries({
        queryKey: ["payroll-owner-settings"],
      });
    },
    onError: (e) =>
      toast.error(toUserMessage(e, "Could not change the payroll owner.")),
  });

  if (!settings.data) return null;
  return (
    <section className="space-y-3 rounded-md border border-border/80 bg-card p-4 text-xs">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Payroll owner</h3>
        <p className="text-muted-foreground">
          The payroll owner may publish a run they prepared themselves, but only
          when no second approver is available, and only with a written reason.
          Each use is a critical audit event.
        </p>
      </div>
      {!settings.data.available ? (
        <p className="text-muted-foreground">
          This is not switched on yet. The database update for Owner Override
          has to be applied first.
        </p>
      ) : (
        <>
          <div className="space-y-1.5">
            <label
              className="font-medium text-muted-foreground"
              htmlFor="owner-change-reason"
            >
              Reason for the change
            </label>
            <Input
              id="owner-change-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
            />
          </div>
          <ul className="divide-y divide-border/70">
            {settings.data.people.map((p) => (
              <li key={p.userId} className="flex items-center gap-2 py-1.5">
                <span className="mr-auto">
                  {p.name}
                  {p.isOwner ? " (payroll owner)" : ""}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={change.isPending || reason.trim().length < 5}
                  onClick={() =>
                    change.mutate({ userId: p.userId, isOwner: !p.isOwner })
                  }
                >
                  {p.isOwner ? "Remove as owner" : "Make owner"}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
