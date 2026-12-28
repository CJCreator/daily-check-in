import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  MoreHorizontal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { getTodayInIst } from "@/lib/timezone";
import { CodeLegend } from "@/components/CodeLegend";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toastError } from "@/lib/friendly-error";
import { Input } from "@/components/ui/input";
import type { Employee } from "@/lib/data";
import { primaryRole } from "@/lib/roles";
import {
  currentMonthKey,
  isoDate,
  monthLabel,
  sanitizeMonthParam,
  shiftMonth,
} from "@/lib/month";
import { exportCsv, exportExcel } from "@/features/reports/exports";
import { ReportBulkBar } from "@/features/reports/ReportBulkBar";
import { ReportDialogs } from "@/features/reports/ReportDialogs";
import { ReportGrid } from "@/features/reports/ReportGrid";
import { useReportData } from "@/features/reports/useReportData";
import { useReportEdits } from "@/features/reports/useReportEdits";

export const Route = createFileRoute("/_authenticated/report")({
  validateSearch: (search: Record<string, unknown>) => ({
    // FE-08: a malformed ?month= (e.g. abc, 2026-13) is dropped so the page falls back to the current month.
    month: sanitizeMonthParam(search["month"]),
    teamId:
      typeof search["teamId"] === "string"
        ? search["teamId"]
        : typeof search["team"] === "string"
          ? search["team"]
          : undefined,
    search: typeof search["search"] === "string" ? search["search"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Attendance Report — CheckInDaily" },
      {
        name: "description",
        content:
          "Spreadsheet-style monthly attendance report across employees with CSV export.",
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

const SEARCH_DEBOUNCE_MS = 300;

function ReportPage() {
  const searchParams = Route.useSearch();
  const navigate = Route.useNavigate();

  const month = searchParams.month || currentMonthKey();
  const team = searchParams.teamId || "all";
  const search = searchParams.search || "";

  // Typing updates local state at once; the URL is written once typing pauses.
  const [searchText, setSearchText] = useState(search);
  useEffect(() => {
    setSearchText(search);
  }, [search]);

  const updateFilters = useCallback(
    (updates: { month?: string; teamId?: string; search?: string }) => {
      navigate({
        search: (prev) => ({
          ...prev,
          month: updates.month !== undefined ? updates.month : prev?.month,
          teamId:
            updates.teamId !== undefined
              ? updates.teamId === "all"
                ? undefined
                : updates.teamId
              : prev?.teamId,
          search:
            updates.search !== undefined
              ? updates.search.trim() || undefined
              : prev?.search,
        }),
        replace: true,
      });
    },
    [navigate],
  );

  useEffect(() => {
    if (searchText.trim() === search.trim()) return;
    const id = setTimeout(
      () => updateFilters({ search: searchText }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(id);
  }, [searchText, search, updateFilters]);

  const {
    employeesQ,
    entriesQ,
    teams,
    me,
    roles,
    isCompanyWeekOff,
    days,
    lockedDatesSet,
    canEditEmployeeMap,
    codeById,
    teamById,
    grid,
    filtered,
    rows,
    activeCodes,
  } = useReportData(month, team, search);
  const primary = primaryRole(roles);

  const {
    cell,
    setCell,
    pendingOverrideCode,
    setPendingOverrideCode,
    cellReason,
    setCellReason,
    bulkReason,
    setBulkReason,
    bulkMode,
    setBulkMode,
    selected,
    setSelected,
    bulkProgress,
    handleApplyCellEdit,
    exitBulk,
    applyBulk,
  } = useReportEdits({ month, me, grid });

  const [drawerEmployee, setDrawerEmployee] = useState<Employee | null>(null);

  // The grid waits on both the employee list and the month's entries.
  const gridQuery = {
    data: rows,
    isPending: employeesQ.isPending || entriesQ.isPending,
    isError: employeesQ.isError || entriesQ.isError,
    error: employeesQ.error ?? entriesQ.error,
    refetch: () => {
      void employeesQ.refetch();
      void entriesQ.refetch();
    },
  };

  const exportInput = { rows, days, teamById, codeById, month };
  const [exporting, setExporting] = useState<"csv" | "excel" | null>(null);
  async function runExport(kind: "csv" | "excel") {
    if (exporting) return;
    setExporting(kind);
    try {
      if (kind === "csv") exportCsv(exportInput);
      else await exportExcel(exportInput);
    } catch (e) {
      toastError(e, "Couldn't create the file. Please try again.");
    } finally {
      setExporting(null);
    }
  }
  const today = getTodayInIst();

  const isLocked = useCallback(
    (employeeId: string, date: string) =>
      lockedDatesSet.has(`${employeeId}|${date}`),
    [lockedDatesSet],
  );

  const canEdit = useCallback(
    (employeeId: string, date: string) =>
      (canEditEmployeeMap.get(employeeId) ?? false) &&
      date <= today &&
      !lockedDatesSet.has(`${employeeId}|${date}`),
    [canEditEmployeeMap, today, lockedDatesSet],
  );

  const keyOf = (employeeId: string, date: string) => `${employeeId}|${date}`;

  const toggleKeys = useCallback(
    (keys: string[], force?: boolean) => {
      setSelected((prev) => {
        const next = new Set(prev);
        const add = force ?? !keys.every((k) => next.has(k));
        for (const k of keys) {
          if (add) next.add(k);
          else next.delete(k);
        }
        return next;
      });
    },
    [setSelected],
  );

  const handleToggleKey = useCallback(
    (key: string) => {
      toggleKeys([key]);
    },
    [toggleKeys],
  );

  const handleOpenCell = useCallback(
    (cellData: {
      employeeId: string;
      date: string;
      name: string;
      leaveRequestId: string | null;
    }) => {
      setCell(cellData);
    },
    [setCell],
  );

  const selectRow = useCallback(
    (employee: Employee) => {
      const keys = days
        .map((d) => isoDate(d))
        .filter((date) => canEdit(employee.id, date))
        .map((date) => keyOf(employee.id, date));
      toggleKeys(keys);
    },
    [days, canEdit, toggleKeys],
  );

  const selectColumn = useCallback(
    (date: string) => {
      const keys = rows
        .filter(({ employee }) => canEdit(employee.id, date))
        .map(({ employee }) => keyOf(employee.id, date));
      toggleKeys(keys);
    },
    [rows, canEdit, toggleKeys],
  );

  return (
    <AppShell
      wide
      title="Attendance Report"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            aria-label="Search employee"
            placeholder="Search employee"
            className="h-8 w-44"
          />
          <select
            aria-label="Filter by team"
            value={team}
            onChange={(e) => updateFilters({ teamId: e.target.value })}
            className="h-8 rounded-md border bg-background px-2 text-sm"
          >
            <option value="all">All teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              aria-label="Previous month"
              variant="outline"
              size="icon"
              className="size-11 min-h-[44px] min-w-[44px]"
              onClick={() => updateFilters({ month: shiftMonth(month, -1) })}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-32 text-center text-sm font-medium">
              {monthLabel(month)}
            </span>
            <Button
              aria-label="Next month"
              variant="outline"
              size="icon"
              className="size-11 min-h-[44px] min-w-[44px]"
              onClick={() => updateFilters({ month: shiftMonth(month, 1) })}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <div className="hidden items-center gap-2 md:flex">
            <Button
              variant="outline"
              size="sm"
              loading={exporting === "csv"}
              disabled={exporting !== null}
              onClick={() => void runExport("csv")}
            >
              <Download className="mr-1.5 size-4" /> CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={exporting === "excel"}
              disabled={exporting !== null}
              onClick={() => void runExport("excel")}
            >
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
          <div className="md:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="More actions"
                  disabled={exporting !== null}
                >
                  {exporting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <MoreHorizontal className="size-4" />
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void runExport("csv")}>
                  <Download className="mr-2 size-4" /> Download CSV
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void runExport("excel")}>
                  <Download className="mr-2 size-4" /> Download Excel
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => (bulkMode ? exitBulk() : setBulkMode(true))}
                >
                  <CheckSquare className="mr-2 size-4" />
                  {bulkMode ? "Exit bulk edit" : "Bulk edit"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      }
    >
      {/* Scope banner: who this report covers */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 surface px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            {primary === "hr_admin"
              ? "Everyone's attendance"
              : primary === "manager"
                ? "Your department's attendance"
                : "Your team's attendance"}
          </span>
          <span>• India time (IST)</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-foreground font-medium">
            {employeesQ.isSuccess &&
              `${filtered.length} ${filtered.length === 1 ? "employee" : "employees"}`}
          </span>
        </div>
      </div>

      <a
        href="#report-totals"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:layer-skip-link focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring focus:shadow-xs"
      >
        Skip to monthly summary totals
      </a>

      <ReportGrid
        query={gridQuery}
        rows={rows}
        days={days}
        month={month}
        today={today}
        bulkMode={bulkMode}
        selected={selected}
        codeById={codeById}
        teamById={teamById}
        isCompanyWeekOff={isCompanyWeekOff}
        isLocked={isLocked}
        canEdit={canEdit}
        keyOf={keyOf}
        selectRow={selectRow}
        selectColumn={selectColumn}
        handleToggleKey={handleToggleKey}
        handleOpenCell={handleOpenCell}
        setDrawerEmployee={setDrawerEmployee}
      />

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <CodeLegend codes={activeCodes} />
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">
          <span className="relative inline-block size-3 rounded-sm bg-muted">
            <span className="absolute right-0 top-0 size-0 border-t-[5px] border-l-[5px] border-t-primary border-l-transparent" />
          </span>
          Manually edited by an approver
        </span>
      </div>

      {bulkMode && (
        <ReportBulkBar
          selected={selected}
          setSelected={setSelected}
          bulkProgress={bulkProgress}
          exitBulk={exitBulk}
          bulkReason={bulkReason}
          setBulkReason={setBulkReason}
          activeCodes={activeCodes}
          applyBulk={applyBulk}
        />
      )}

      <ReportDialogs
        cell={cell}
        setCell={setCell}
        pendingOverrideCode={pendingOverrideCode}
        setPendingOverrideCode={setPendingOverrideCode}
        cellReason={cellReason}
        setCellReason={setCellReason}
        handleApplyCellEdit={handleApplyCellEdit}
        handleOpenCell={handleOpenCell}
        activeCodes={activeCodes}
        codeById={codeById}
        drawerEmployee={drawerEmployee}
        setDrawerEmployee={setDrawerEmployee}
        teamById={teamById}
        month={month}
        days={days}
        grid={grid}
        isLocked={isLocked}
        canEdit={canEdit}
        today={today}
      />
    </AppShell>
  );
}
