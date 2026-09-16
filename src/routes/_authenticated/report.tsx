import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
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
import { codesQuery, employeesQuery, meQuery, monthEntriesQuery, teamsQuery } from "@/lib/data";
import { currentMonthKey, daysInMonth, isoDate, monthLabel, shiftMonth } from "@/lib/month";
import { canEditReport } from "@/lib/nav";
import { isSkipLevelOverrider } from "@/lib/approval";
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
  const [cell, setCell] = useState<{ employeeId: string; date: string; name: string } | null>(null);

  const queryClient = useQueryClient();
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: entries = [] } = useQuery(monthEntriesQuery(month));
  const { data: me } = useQuery(meQuery);
  const editable = canEditReport(me?.roles ?? []);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const days = daysInMonth(month);

  type Cell = { codeId: string; state: VisibleStatus };

  const grid = useMemo(() => {
    const map = new Map<string, Map<string, Cell>>(); // employeeId -> date -> cell
    for (const e of entries) {
      if (!map.has(e.employee_id)) map.set(e.employee_id, new Map());
      map.get(e.employee_id)!.set(e.date, {
        codeId: e.code_id,
        state: (e.approval_state ?? "approved") as VisibleStatus,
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
    }: {
      employeeId: string;
      date: string;
      codeId: string | null;
    }) => {
      if (codeId === null) {
        const { error } = await supabase
          .from("attendance_entries")
          .delete()
          .eq("employee_id", employeeId)
          .eq("date", date);
        if (error) throw error;
        return;
      }
      const { error } = await supabase.from("attendance_entries").upsert(
        {
          employee_id: employeeId,
          date,
          code_id: codeId,
          approval_state: "approved",
          leave_request_id: null,
        },
        { onConflict: "employee_id,date" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setCell(null);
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
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-32 text-center text-sm font-medium">{monthLabel(month)}</span>
            <Button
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
        </div>
      }
    >
      <div className="max-h-[72vh] overflow-auto rounded-md border bg-card text-card-foreground">
        <table className="w-max border-collapse text-xs">
          <thead>
            <tr className="bg-muted/60">
              <th className="sticky left-0 top-0 z-30 min-w-48 border-r bg-muted/95 px-3 py-2 text-left font-medium text-foreground">
                Employee
              </th>
              {days.map((d) => (
                <th
                  key={isoDate(d)}
                  className={cn(
                    "sticky top-0 z-20 w-8 border-r bg-muted/95 px-0 py-2 text-center text-[11px] font-medium text-foreground tabular-nums",
                    [0, 6].includes(d.getDay()) && "bg-muted text-muted-foreground",
                  )}
                >
                  {d.getDate()}
                </th>
              ))}
              {SUMMARY_COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className="sticky top-0 z-20 min-w-20 border-r bg-muted/90 px-2 py-2 text-center text-[11px] font-semibold text-foreground"
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ employee, byDate, summary }) => (
              <tr key={employee.id} className="border-t hover:bg-muted/30 transition-colors">
                <td className="sticky left-0 z-10 border-r bg-card px-3 py-1.5">
                  <div className="font-medium text-foreground">{employee.name}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {employee.team_id ? teamById.get(employee.team_id) : "No team"}
                  </div>
                </td>
                {days.map((d) => {
                  const date = isoDate(d);
                  const cellValue = byDate.get(date);
                  const code = cellValue ? codeById.get(cellValue.codeId) : undefined;
                  const state = cellValue?.state ?? null;
                  const future = date > today;
                  const canEditCell =
                    (editable || isSkipLevelOverrider(employee, me?.employee?.id ?? null)) &&
                    !future;
                  return (
                    <td key={date} className="border-r p-0">
                      <button
                        type="button"
                        title={
                          state && state !== "approved"
                            ? `${code?.label ?? "Status"} (${state})`
                            : code?.label
                        }
                        disabled={!canEditCell}
                        onClick={() =>
                          canEditCell &&
                          setCell({ employeeId: employee.id, date, name: employee.name })
                        }
                        style={code ? cellStyle(state, code.color, contrastText) : undefined}
                        className={cn(
                          "flex h-7 w-8 items-center justify-center text-[10px] font-semibold tabular-nums transition-opacity focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                          canEditCell ? "hover:opacity-80 cursor-pointer" : "cursor-default",
                          code && neutralCellClass(state),
                          !code && future && "bg-muted/30",
                        )}
                      >
                        {code?.short_code ?? ""}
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
      </div>

      <Dialog open={!!cell} onOpenChange={(open) => !open && setCell(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cell?.name} — {cell?.date}
            </DialogTitle>
            <DialogDescription>Set or clear the status for this day.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2">
            {activeCodes.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  cell &&
                  setCode.mutate({ employeeId: cell.employeeId, date: cell.date, codeId: c.id })
                }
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
            onClick={() =>
              cell && setCode.mutate({ employeeId: cell.employeeId, date: cell.date, codeId: null })
            }
          >
            Clear entry
          </Button>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
