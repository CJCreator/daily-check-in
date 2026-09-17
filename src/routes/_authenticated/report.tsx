import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckSquare, ChevronLeft, ChevronRight, Download, Pencil, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { contrastText, formatDays, summarize, SUMMARY_COLUMNS } from "@/lib/attendance";
import { cellStyle, neutralCellClass, type VisibleStatus } from "@/lib/approval";
import { overrideAttendanceEntry } from "@/lib/approvals.functions";
import { codesQuery, employeesQuery, managedTeamsQuery, meQuery, monthEntriesQuery, payrollRunsQuery, payslipRunEmployeeKeysQuery, teamsQuery } from "@/lib/data";
import { currentMonthKey, daysInMonth, isoDate, monthLabel, shiftMonth } from "@/lib/month";
import { canEditEmployeeAttendance } from "@/lib/nav";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/report")({
  head: () => ({
    meta: [
      { title: "Attendance Report — Attendance Tracker" },
      {
        name: "description",
        content: "Spreadsheet-style monthly attendance report across employees with CSV export.",
      },
      { property: "og:title", content: "Attendance Report" },
      {
        property: "og:description",
        content: "Monthly attendance grid with per-employee summaries.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ReportPage,
});

function ReportPage() {
  const [month, setMonth] = useState(currentMonthKey());
  const [team, setTeam] = useState("all");
  const [search, setSearch] = useState("");
  const [cell, setCell] = useState<{
    employeeId: string;
    date: string;
    name: string;
    leaveRequestId: string | null;
  } | null>(null);
  const [pendingOverrideCode, setPendingOverrideCode] = useState<string | null | "CLEAR">(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  const queryClient = useQueryClient();
  const overrideFn = useServerFn(overrideAttendanceEntry);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: entries = [] } = useQuery(monthEntriesQuery(month));
  const { data: me } = useQuery(meQuery);
  const { data: managedTeams = [] } = useQuery(managedTeamsQuery(me?.employee?.id));
  const managedTeamIds = useMemo(() => new Set(managedTeams), [managedTeams]);

  const { data: payrollRuns = [] } = useQuery(payrollRunsQuery);
  const { data: payslipKeys } = useQuery(payslipRunEmployeeKeysQuery);
  /**
   * A date is locked for an employee only when a finalized or published run
   * covering that date actually produced a payslip for them.
   */
  const isLockedDate = useMemo(() => {
    const locked = payrollRuns.filter(
      (r) => r.status === "finalized" || r.status === "published",
    );
    const keys = new Set<string>(payslipKeys ?? []);
    return (date: string, employeeId: string) =>
      locked.some(
        (r) =>
          date >= r.period_start &&
          date <= r.period_end &&
          keys.has(`${r.id}:${employeeId}`),
      );
  }, [payrollRuns, payslipKeys]);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const days = daysInMonth(month);

  type Cell = {
    codeId: string;
    state: VisibleStatus;
    leaveRequestId: string | null;
    createdBy: string | null;
  };

  const grid = useMemo(() => {
    const map = new Map<string, Map<string, Cell>>(); // employeeId -> date -> cell
    for (const e of entries) {
      if (!map.has(e.employee_id)) map.set(e.employee_id, new Map());
      map.get(e.employee_id)!.set(e.date, {
        codeId: e.code_id,
        state: (e.approval_state ?? "approved") as VisibleStatus,
        leaveRequestId: (e as any).leave_request_id ?? null,
        createdBy: (e as any).created_by ?? null,
      });
    }
    return map;
  }, [entries]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees
      .filter((e) => (team === "all" ? true : e.team_id === team))
      .filter((e) =>
        term ? e.name.toLowerCase().includes(term) || e.email.toLowerCase().includes(term) : true,
      )
      .map((employee) => {
        const byDate = grid.get(employee.id) ?? new Map<string, Cell>();
        // Only approved days count towards the totals.
        const shortCodes = days
          .map((d) => byDate.get(isoDate(d)))
          .filter((c): c is Cell => !!c && c.state === "approved")
          .map((c) => codeById.get(c.codeId)?.short_code)
          .filter((c): c is string => !!c);
        return { employee, byDate, summary: summarize(shortCodes) };
      });
  }, [employees, team, search, grid, days, codeById]);

  const setCode = useMutation({
    mutationFn: async ({
      employeeId,
      date,
      codeId,
      leaveRequestId,
    }: {
      employeeId: string;
      date: string;
      codeId: string | null;
      leaveRequestId?: string | null;
    }) => {
      await overrideFn({
        data: {
          employeeId,
          date,
          codeId,
          leaveRequestId: leaveRequestId ?? null,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      setCell(null);
      setPendingOverrideCode(null);
      toast.success("Attendance updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function exportCsv() {
    const header = [
      "Employee",
      "Team",
      ...days.map((d) => String(d.getDate())),
      ...SUMMARY_COLUMNS.map((c) => c.label),
    ];
    const lines = rows.map((row) => [
      row.employee.name,
      row.employee.team_id ? (teamById.get(row.employee.team_id) ?? "") : "",
      ...days.map((d) => {
        const cellValue = row.byDate.get(isoDate(d));
        if (!cellValue) return "";
        const short = codeById.get(cellValue.codeId)?.short_code ?? "";
        return cellValue.state === "approved" ? short : `${short} (${cellValue.state})`;
      }),
      ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
    ]);
    const csv = [header, ...lines]
      .map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const header = [
      "Employee",
      "Employee ID",
      "Team",
      ...days.map((d) => String(d.getDate())),
      ...SUMMARY_COLUMNS.map((c) => c.label),
    ];
    const dataRows = rows.map((row) => [
      row.employee.name,
      row.employee.employee_code ?? "",
      row.employee.team_id ? (teamById.get(row.employee.team_id) ?? "") : "",
      ...days.map((d) => {
        const cellValue = row.byDate.get(isoDate(d));
        if (!cellValue) return "";
        const short = codeById.get(cellValue.codeId)?.short_code ?? "";
        return cellValue.state === "approved" ? short : `${short} (${cellValue.state})`;
      }),
      ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Attendance");
    XLSX.writeFile(wb, `attendance-${month}.xlsx`);
  }

  const activeCodes = codes.filter((c) => !c.archived);
  const today = isoDate(new Date());

  const canEdit = (employee: (typeof employees)[number], date: string) =>
    canEditEmployeeAttendance({
      roles: me?.roles ?? [],
      myEmployeeId: me?.employee?.id ?? null,
      targetEmployee: employee,
      teams,
      managedTeamIds,
    }) &&
    date <= today &&
    !isLockedDate(date, employee.id);

  const keyOf = (employeeId: string, date: string) => `${employeeId}|${date}`;

  function toggleKeys(keys: string[], force?: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      const add = force ?? !keys.every((k) => next.has(k));
      for (const k of keys) {
        if (add) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  }

  function selectRow(employee: (typeof employees)[number]) {
    const keys = days
      .map((d) => isoDate(d))
      .filter((date) => canEdit(employee, date))
      .map((date) => keyOf(employee.id, date));
    toggleKeys(keys);
  }

  function selectColumn(date: string) {
    const keys = rows
      .filter(({ employee }) => canEdit(employee, date))
      .map(({ employee }) => keyOf(employee.id, date));
    toggleKeys(keys);
  }

  function exitBulk() {
    setBulkMode(false);
    setSelected(new Set());
    setBulkProgress(null);
  }

  /** Apply one code (or clear) to every selected cell, one call per cell. */
  async function applyBulk(codeId: string | null) {
    const keys = Array.from(selected);
    if (keys.length === 0) return;
    setBulkProgress({ done: 0, total: keys.length });
    let ok = 0;
    let failed = 0;
    let lastError = "";
    for (const [i, key] of keys.entries()) {
      const [employeeId, date] = key.split("|") as [string, string];
      const existing = grid.get(employeeId)?.get(date) ?? null;
      try {
        await overrideFn({
          data: {
            employeeId,
            date,
            codeId,
            leaveRequestId: existing?.leaveRequestId ?? null,
          },
        });
        ok += 1;
      } catch (e) {
        failed += 1;
        lastError = e instanceof Error ? e.message : String(e);
      }
      setBulkProgress({ done: i + 1, total: keys.length });
    }
    await queryClient.invalidateQueries({ queryKey: ["entries"] });
    await queryClient.invalidateQueries({ queryKey: ["requests"] });
    setBulkProgress(null);
    setSelected(new Set());
    if (failed === 0) toast.success(`Updated ${ok} ${ok === 1 ? "day" : "days"}`);
    else toast.error(`${ok} updated, ${failed} failed. ${lastError}`);
  }


  return (
    <AppShell
      wide
      title="Attendance Report"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee"
            className="h-8 w-44"
          />
          <select
            aria-label="Filter by team"
            value={team}
            onChange={(e) => setTeam(e.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-sm"
          >
            <option value="all">All teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            <Button
              aria-label="Previous month"
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-32 text-center text-sm font-medium">{monthLabel(month)}</span>
            <Button
              aria-label="Next month"
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="mr-1.5 size-4" /> CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportExcel}>
            <Download className="mr-1.5 size-4" /> Excel
          </Button>
          <Button
            variant={bulkMode ? "default" : "outline"}
            size="sm"
            onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
          >
            <CheckSquare className="mr-1.5 size-4" />
            {bulkMode ? "Exit bulk edit" : "Bulk edit"}
          </Button>
        </div>
      }
    >
      <div
        tabIndex={0}
        role="region"
        aria-label="Monthly attendance report"
        className="max-h-[72vh] overflow-auto rounded-md border border-border bg-card text-card-foreground shadow-none focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <table className="w-max border-collapse text-xs">
          <thead>
            <tr className="bg-muted">
              <th className="sticky left-0 top-0 z-30 min-w-48 border-r border-b border-border bg-muted px-3 py-2 text-left font-medium text-foreground">
                Employee
              </th>
              {days.map((d) => {
                const date = isoDate(d);
                return (
                  <th
                    key={date}
                    className={cn(
                      "sticky top-0 z-20 w-8 border-r border-b border-border bg-muted px-0 py-2 text-center text-[11px] font-medium text-foreground tabular-nums",
                      [0, 6].includes(d.getDay()) && "text-muted-foreground",
                    )}
                  >
                    {bulkMode ? (
                      <button
                        type="button"
                        title={`Select ${date} for everyone shown`}
                        onClick={() => selectColumn(date)}
                        className="w-full rounded px-1 py-0.5 hover:bg-primary/15"
                      >
                        {d.getDate()}
                      </button>
                    ) : (
                      d.getDate()
                    )}
                  </th>
                );
              })}
              {SUMMARY_COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className="sticky top-0 z-20 min-w-20 border-r border-b border-border bg-muted px-2 py-2 text-center text-[11px] font-semibold text-foreground"
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ employee, byDate, summary }) => (
              <tr key={employee.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                <td className="sticky left-0 z-10 border-r border-border bg-card px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    {bulkMode && (
                      <button
                        type="button"
                        title="Select every editable day in this row"
                        onClick={() => selectRow(employee)}
                        className="rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                      >
                        Row
                      </button>
                    )}
                    <div>
                      <div className="font-medium text-foreground">{employee.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {employee.team_id ? teamById.get(employee.team_id) : "No team"}
                      </div>
                    </div>
                  </div>
                </td>
                {days.map((d) => {
                  const date = isoDate(d);
                  const cellValue = byDate.get(date);
                  const code = cellValue ? codeById.get(cellValue.codeId) : undefined;
                  const state = cellValue?.state ?? null;
                  const future = date > today;
                  const locked = isLockedDate(date, employee.id);
                  const canEditCell = canEdit(employee, date);
                  const isSelected = selected.has(keyOf(employee.id, date));
                  const manual =
                    !!cellValue?.createdBy &&
                    !!employee.user_id &&
                    cellValue.createdBy !== employee.user_id;
                  return (
                    <td key={date} className="border-r border-border p-0">
                      <button
                        type="button"
                        aria-label={`${employee.name} ${date}: ${code?.label ?? (future ? "Future date" : "Not marked")}${state && state !== "approved" ? ` (${state})` : ""}${manual ? " (edited by admin)" : ""}`}
                        aria-pressed={bulkMode ? isSelected : undefined}
                        data-attendance-cell={code && (!state || state === "approved") ? "true" : undefined}
                        title={
                          locked
                            ? `${code?.label ?? "Not marked"} — payroll for this period is closed`
                            : [
                                code?.label ?? (future ? "Future date" : "Not marked"),
                                state && state !== "approved" ? `(${state})` : "",
                                manual ? "• manually edited" : "",
                              ]
                                .filter(Boolean)
                                .join(" ")
                        }
                        disabled={!canEditCell}
                        onClick={() => {
                          if (!canEditCell) return;
                          if (bulkMode) {
                            toggleKeys([keyOf(employee.id, date)]);
                            return;
                          }
                          setCell({
                            employeeId: employee.id,
                            date,
                            name: employee.name,
                            leaveRequestId: cellValue?.leaveRequestId ?? null,
                          });
                        }}
                        style={code ? cellStyle(state, code.color, contrastText) : undefined}
                        className={cn(
                          "relative flex h-7 w-8 items-center justify-center text-[10px] font-semibold tabular-nums transition-opacity",
                          canEditCell ? "hover:opacity-80 cursor-pointer" : "cursor-default",
                          code && neutralCellClass(state),
                          !code && future && "bg-muted/30",
                          bulkMode && canEditCell && !isSelected && "ring-1 ring-inset ring-border/60",
                          isSelected && "outline outline-2 -outline-offset-2 outline-primary",
                        )}
                      >
                        {manual && (
                          <span
                            aria-hidden
                            className="absolute right-0 top-0 size-0 border-t-[5px] border-l-[5px] border-t-primary border-l-transparent"
                          />
                        )}
                        {code?.short_code ?? (!future ? <span className="text-muted-foreground/40 text-xs font-bold leading-none select-none">·</span> : "")}
                      </button>
                    </td>
                  );
                })}
                {SUMMARY_COLUMNS.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      "border-r bg-muted/15 px-2 py-1.5 text-center tabular-nums text-xs text-foreground",
                      c.key === "payable" && "font-semibold text-primary",
                    )}
                  >
                    {formatDays(summary[c.key])}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  className="px-3 py-8 text-center text-xs text-muted-foreground"
                  colSpan={2 + days.length + SUMMARY_COLUMNS.length}
                >
                  No employees match this filter. Adjust your search or team selector.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {activeCodes.map((c) => (
          <StatusChip
            key={c.id}
            code={c.short_code}
            status={c.short_code}
            label={`${c.short_code} — ${c.label}`}
          />
        ))}
        <span className="ml-1 inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground">
          <span className="relative inline-block size-3 rounded-sm bg-muted">
            <span className="absolute right-0 top-0 size-0 border-t-[5px] border-l-[5px] border-t-primary border-l-transparent" />
          </span>
          Manually edited by an approver
        </span>
      </div>

      {bulkMode && (
        <div className="sticky bottom-3 z-40 mt-3 rounded-lg border border-border bg-card p-3 shadow-lg">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">
              {selected.size} {selected.size === 1 ? "day" : "days"} selected
            </span>
            <span className="text-xs text-muted-foreground">
              Click cells, a date header, or “Row” to select. Then pick a status below.
            </span>
            <div className="ml-auto flex items-center gap-2">
              {bulkProgress && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  Updating {bulkProgress.done}/{bulkProgress.total}…
                </span>
              )}
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear selection
              </Button>
              <Button size="sm" variant="ghost" onClick={exitBulk}>
                <X className="mr-1 size-4" /> Done
              </Button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {activeCodes.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={selected.size === 0 || !!bulkProgress}
                onClick={() => void applyBulk(c.id)}
                style={{ borderColor: c.color }}
                className="rounded-md border-2 px-3 py-1.5 text-xs transition-colors hover:bg-accent disabled:opacity-40"
              >
                <span className="font-semibold">{c.short_code}</span>
                <span className="ml-1.5 text-[10px] text-muted-foreground">{c.label}</span>
              </button>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={selected.size === 0 || !!bulkProgress}
              onClick={() => void applyBulk(null)}
            >
              <Pencil className="mr-1.5 size-4" /> Clear entries
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={!!cell}
        onOpenChange={(open) => {
          if (!open) {
            setCell(null);
            setPendingOverrideCode(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cell?.name} — {cell?.date}
            </DialogTitle>
            <DialogDescription>Set or clear the status for this day.</DialogDescription>
          </DialogHeader>

          {cell?.leaveRequestId && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1 text-amber-900 dark:text-amber-200">
              <div className="font-semibold flex items-center gap-1.5">
                <span>⚠️</span> Active Leave Request Attached
              </div>
              <p className="text-[11px] opacity-90">
                This date has an active leave request. Changing or clearing this status will cancel
                and supersede that leave request.
              </p>
            </div>
          )}

          {cell?.leaveRequestId && pendingOverrideCode !== null ? (
            <div className="rounded border border-destructive/40 bg-destructive/10 p-3 space-y-2 text-xs">
              <p className="font-medium text-destructive">
                Confirm override: Replace leave request with{" "}
                {pendingOverrideCode === "CLEAR"
                  ? "clearing this date"
                  : (codeById.get(pendingOverrideCode)?.label ?? pendingOverrideCode)}
                ?
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={setCode.isPending}
                  onClick={() => {
                    if (!cell) return;
                    setCode.mutate({
                      employeeId: cell.employeeId,
                      date: cell.date,
                      codeId: pendingOverrideCode === "CLEAR" ? null : pendingOverrideCode,
                      leaveRequestId: cell.leaveRequestId,
                    });
                  }}
                >
                  {setCode.isPending ? "Updating..." : "Yes, supersede leave request"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPendingOverrideCode(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2">
                {activeCodes.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (!cell) return;
                      if (cell.leaveRequestId) {
                        setPendingOverrideCode(c.id);
                      } else {
                        setCode.mutate({
                          employeeId: cell.employeeId,
                          date: cell.date,
                          codeId: c.id,
                        });
                      }
                    }}
                    style={{ borderColor: c.color }}
                    className="rounded-md border-2 px-2 py-2 text-xs transition-colors hover:bg-accent"
                  >
                    <div className="font-semibold">{c.short_code}</div>
                    <div className="text-[10px] text-muted-foreground">{c.label}</div>
                  </button>
                ))}
              </div>
              <Button
                variant="outline"
                onClick={() => {
                  if (!cell) return;
                  if (cell.leaveRequestId) {
                    setPendingOverrideCode("CLEAR");
                  } else {
                    setCode.mutate({
                      employeeId: cell.employeeId,
                      date: cell.date,
                      codeId: null,
                    });
                  }
                }}
              >
                Clear entry
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
