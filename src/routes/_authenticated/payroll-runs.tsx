import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDays } from "@/lib/attendance";
import { isHrAdmin, meQuery, payrollRunsQuery, runPayslipsQuery, teamsQuery } from "@/lib/data";
import { currentMonthKey, monthLabel } from "@/lib/month";
import { formatMoney, PAYSLIP_DAY_COLUMNS, RUN_STATUS_LABEL, type PayrollRun } from "@/lib/payroll";
import {
  calculatePayrollRun,
  createPayrollRun,
  finalizePayrollRun,
  listRunBlockers,
  overrideBlocker,
  publishPayrollRun,
  setPayslipDeduction,
} from "@/lib/payroll.functions";

export const Route = createFileRoute("/_authenticated/payroll-runs")({
  head: () => ({
    meta: [
      { title: "Payroll Runs — Attendance Tracker" },
      {
        name: "description",
        content: "Create, review, finalize and publish payroll runs built from approved attendance.",
      },
      { property: "og:title", content: "Payroll Runs" },
      { property: "og:description", content: "Review and publish payroll runs from approved attendance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PayrollRunsPage,
});

const STATUS_CLASS: Record<PayrollRun["status"], string> = {
  draft: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  finalized: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  published: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
};

function PayrollRunsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: runs = [] } = useQuery(payrollRunsQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [month, setMonth] = useState(currentMonthKey());
  const [teamId, setTeamId] = useState("");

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

  const create = useServerFn(createPayrollRun);
  const calculate = useServerFn(calculatePayrollRun);
  const finalize = useServerFn(finalizePayrollRun);
  const publish = useServerFn(publishPayrollRun);
  const override = useServerFn(overrideBlocker);
  const deduct = useServerFn(setPayslipDeduction);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["payroll-runs"] });
    queryClient.invalidateQueries({ queryKey: ["payslips"] });
    queryClient.invalidateQueries({ queryKey: ["payroll-blockers"] });
  }

  const createRun = useMutation({
    mutationFn: async () => create({ data: { month, teamId: teamId || null } }),
    onSuccess: (result) => {
      setSelectedId(result.runId);
      refresh();
      toast.success("Draft run created");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const action = useMutation({
    mutationFn: async (kind: "calculate" | "finalize" | "publish") => {
      if (!runId) throw new Error("Pick a run.");
      if (kind === "calculate") return { message: "Payslips calculated", ...(await calculate({ data: { runId } })) };
      if (kind === "finalize") return { message: "Run finalized", ...(await finalize({ data: { runId } })) };
      return { message: "Run published — payslips are now visible to employees", ...(await publish({ data: { runId } })) };
    },
    onSuccess: (result: any) => {
      refresh();
      toast.success(result.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const forceLop = useMutation({
    mutationFn: async (leaveRequestId: string) => {
      if (!runId) throw new Error("Pick a run.");
      return override({ data: { runId, leaveRequestId, note: "Unresolved at period close" } });
    },
    onSuccess: () => {
      refresh();
      toast.success("Counted as loss of pay for this run");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveDeduction = useMutation({
    mutationFn: async ({ payslipId, value }: { payslipId: string; value: number }) =>
      deduct({ data: { payslipId, deductions: value } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payslips"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isHr) {
    return (
      <AppShell title="Payroll Runs">
        <p className="text-sm text-muted-foreground">Only HR / Admin can open payroll runs.</p>
      </AppShell>
    );
  }

  const teamName = (id: string | null) => (id ? (teams.find((t) => t.id === id)?.name ?? "Team") : "All employees");
  const totals = payslips.reduce(
    (acc, p) => ({ gross: acc.gross + p.gross_pay, net: acc.net + p.net_pay }),
    { gross: 0, net: 0 },
  );

  return (
    <AppShell wide title="Payroll Runs">
      <section className="mb-6 flex flex-wrap items-end gap-2 rounded-lg border bg-card p-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="run-month">
            Period
          </label>
          <Input
            id="run-month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 w-44"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="run-team">
            Scope
          </label>
          <select
            id="run-team"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">All employees</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <Button onClick={() => createRun.mutate()} disabled={createRun.isPending}>
          New run
        </Button>
      </section>

      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-1">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">History</h2>
          {runs.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
          {runs.map((run) => (
            <button
              key={run.id}
              onClick={() => setSelectedId(run.id)}
              className={`w-full rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent ${
                run.id === runId ? "bg-accent" : "bg-card"
              }`}
            >
              <div className="font-medium">{monthLabel(run.period_start.slice(0, 7))}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                <span>{teamName(run.team_id)}</span>
                <span className={`rounded-full border px-1.5 py-0.5 ${STATUS_CLASS[run.status]}`}>
                  {RUN_STATUS_LABEL[run.status]}
                </span>
              </div>
            </button>
          ))}
        </aside>

        <div className="min-w-0">
          {!selected && <p className="text-sm text-muted-foreground">Create a run to get started.</p>}

          {selected && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-base font-semibold tracking-tight">
                  {monthLabel(selected.period_start.slice(0, 7))} · {teamName(selected.team_id)}
                </h2>
                {selected.status === "draft" && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => action.mutate("calculate")}
                      disabled={action.isPending}
                    >
                      Calculate
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => action.mutate("finalize")}
                      disabled={action.isPending || payslips.length === 0}
                    >
                      Finalize
                    </Button>
                  </>
                )}
                {selected.status === "finalized" && (
                  <Button size="sm" onClick={() => action.mutate("publish")} disabled={action.isPending}>
                    Publish
                  </Button>
                )}
                {selected.status === "published" && (
                  <span className="text-xs text-muted-foreground">
                    Published {selected.published_at?.slice(0, 10)}
                  </span>
                )}
              </div>

              {selected.status === "draft" && blockers.length > 0 && (
                <section className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
                  <h3 className="text-sm font-semibold">
                    {blockers.length} leave request(s) still awaiting approval
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Resolve them in Approvals, or count a day as loss of pay for this run only.
                  </p>
                  <ul className="mt-3 space-y-1.5">
                    {blockers.map((blocker: any) => (
                      <li key={blocker.id} className="flex items-center gap-3 text-sm">
                        <span className="font-medium">{blocker.employee_name}</span>
                        <span className="text-muted-foreground">{blocker.date}</span>
                        <Button
                          className="ml-auto"
                          variant="outline"
                          size="sm"
                          onClick={() => forceLop.mutate(blocker.id)}
                        >
                          Count as loss of pay
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-muted/60 text-xs">
                    <tr>
                      <th className="sticky left-0 z-10 bg-muted/60 px-3 py-2 text-left font-medium">Employee</th>
                      {PAYSLIP_DAY_COLUMNS.map((column) => (
                        <th key={column.key} className="whitespace-nowrap px-2 py-2 text-right font-medium">
                          {column.label}
                        </th>
                      ))}
                      <th className="px-2 py-2 text-right font-medium">Base</th>
                      <th className="px-2 py-2 text-right font-medium">Gross</th>
                      <th className="px-2 py-2 text-right font-medium">Deductions</th>
                      <th className="px-2 py-2 text-right font-medium">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payslips.map((payslip) => (
                      <tr key={payslip.id} className="border-t">
                        <td className="sticky left-0 z-10 bg-card px-3 py-1.5 font-medium">
                          {payslip.employee_name}
                        </td>
                        {PAYSLIP_DAY_COLUMNS.map((column) => (
                          <td key={column.key} className="px-2 py-1.5 text-right tabular-nums">
                            {formatDays(Number(payslip[column.key]))}
                          </td>
                        ))}
                        <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(payslip.base_salary)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(payslip.gross_pay)}</td>
                        <td className="px-2 py-1.5 text-right">
                          {selected.status === "draft" ? (
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              defaultValue={payslip.deductions}
                              onBlur={(e) => {
                                const value = Number(e.target.value);
                                if (value !== payslip.deductions) {
                                  saveDeduction.mutate({ payslipId: payslip.id, value });
                                }
                              }}
                              className="h-7 w-24 rounded-md border bg-background px-2 text-right text-sm tabular-nums"
                            />
                          ) : (
                            <span className="tabular-nums">{formatMoney(payslip.deductions)}</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                          {formatMoney(payslip.net_pay)}
                        </td>
                      </tr>
                    ))}
                    {payslips.length === 0 && (
                      <tr className="border-t">
                        <td colSpan={PAYSLIP_DAY_COLUMNS.length + 5} className="px-3 py-6 text-center text-muted-foreground">
                          No payslips yet — run Calculate.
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
                        <td className="px-2 py-2 text-right font-medium tabular-nums">{formatMoney(totals.gross)}</td>
                        <td />
                        <td className="px-2 py-2 text-right font-medium tabular-nums">{formatMoney(totals.net)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
