import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { companyWeekOffTest } from "@/lib/week-off";
import { weekOffRulesQuery } from "@/lib/week-off.functions";
import {
  Activity,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Users,
  X,
  Table as TableIcon,
} from "lucide-react";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { getTodayInIst } from "@/lib/timezone";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import {
  contrastText,
  formatDays,
  summarize,
  SUMMARY_COLUMNS,
  type AttendanceCode,
  type AttendanceEntry,
} from "@/lib/attendance";
import {
  cellStyle,
  neutralCellClass,
  type VisibleStatus,
} from "@/lib/approval";
import {
  batchOverrideAttendanceEntries,
  overrideAttendanceEntry,
} from "@/lib/approvals.functions";
import {
  codesQuery,
  employeesQuery,
  managedTeamsQuery,
  meQuery,
  monthEntriesQuery,
  payrollRunsQuery,
  payslipRunEmployeeKeysQuery,
  teamsQuery,
  type Employee,
} from "@/lib/data";
import {
  currentMonthKey,
  daysInMonth,
  isoDate,
  monthLabel,
  monthRange,
  shiftMonth,
} from "@/lib/month";
import { canEditEmployeeAttendance } from "@/lib/nav";
import { cn } from "@/lib/utils";

type Cell = {
  codeId: string;
  state: VisibleStatus;
  leaveRequestId: string | null;
  createdBy: string | null;
};

type ReportCellProps = {
  date: string;
  employee: Employee;
  cellValue: Cell | undefined;
  code: AttendanceCode | undefined;
  today: string;
  locked: boolean;
  canEditCell: boolean;
  bulkMode: boolean;
  isSelected: boolean;
  rowIndex: number;
  colIndex: number;
  isFocused: boolean;
  onFocusCell: (row: number, col: number) => void;
  onToggleKey: (key: string) => void;
  onOpenCell: (cell: {
    employeeId: string;
    date: string;
    name: string;
    leaveRequestId: string | null;
  }) => void;
};

const ReportCell = memo(function ReportCell({
  date,
  employee,
  cellValue,
  code,
  today,
  locked,
  canEditCell,
  bulkMode,
  isSelected,
  rowIndex,
  colIndex,
  isFocused,
  onFocusCell,
  onToggleKey,
  onOpenCell,
}: ReportCellProps) {
  const state = cellValue?.state ?? null;
  const future = date > today;
  const manual =
    !!cellValue?.createdBy &&
    !!employee.user_id &&
    cellValue.createdBy !== employee.user_id;

  const key = `${employee.id}|${date}`;

  return (
    <td className="border-r border-border p-0" role="gridcell">
      <button
        id={`report-cell-${rowIndex}-${colIndex}`}
        type="button"
        tabIndex={isFocused ? 0 : -1}
        onFocus={() => onFocusCell(rowIndex, colIndex)}
        aria-label={`${employee.name} ${date}: ${code?.label ?? (future ? "Future date" : "Not marked")}${state && state !== "approved" ? ` (${state})` : ""}${manual ? " (edited by admin)" : ""}`}
        aria-pressed={bulkMode ? isSelected : undefined}
        data-attendance-cell={
          code && (!state || state === "approved") ? "true" : undefined
        }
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
            onToggleKey(key);
            return;
          }
          onOpenCell({
            employeeId: employee.id,
            date,
            name: employee.name,
            leaveRequestId: cellValue?.leaveRequestId ?? null,
          });
        }}
        style={code ? cellStyle(state, code.color, contrastText) : undefined}
        className={cn(
          "relative flex h-7 w-8 items-center justify-center text-[11px] font-semibold tabular-nums transition-opacity",
          canEditCell ? "hover:opacity-80 cursor-pointer" : "cursor-default",
          code && neutralCellClass(state),
          !code && future && "bg-muted/30",
          bulkMode &&
            canEditCell &&
            !isSelected &&
            "ring-1 ring-inset ring-border/60",
          isSelected && "outline outline-2 -outline-offset-2 outline-primary",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary focus-visible:z-20",
        )}
      >
        {manual && (
          <span
            aria-hidden
            className="absolute right-0 top-0 size-0 border-t-[5px] border-l-[5px] border-t-primary border-l-transparent"
          />
        )}
        {code?.short_code ??
          (!future ? (
            <span className="text-muted-foreground/40 text-xs font-bold leading-none select-none">
              ·
            </span>
          ) : (
            ""
          ))}
      </button>
    </td>
  );
});

export const Route = createFileRoute("/_authenticated/report")({
  validateSearch: (search: Record<string, unknown>) => ({
    month: typeof search["month"] === "string" ? search["month"] : undefined,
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
      { title: "Attendance Report — Attendance Tracker" },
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

interface PendingCellCommit {
  employeeId: string;
  employeeName: string;
  date: string;
  previousCodeId: string | null;
  newCodeId: string | null;
  leaveRequestId: string | null;
  reason: string;
  timeoutId: ReturnType<typeof setTimeout>;
}

const ROW_HEIGHT = 38;
const OVERSCAN = 12;

function ReportPage() {
  const searchParams = Route.useSearch();
  const navigate = Route.useNavigate();

  const month = searchParams.month || currentMonthKey();
  const team = searchParams.teamId || "all";
  const search = searchParams.search || "";

  const updateFilters = useCallback(
    (updates: { month?: string; teamId?: string; search?: string }) => {
      navigate({
        search: (prev: any) => ({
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

  const [cell, setCell] = useState<{
    employeeId: string;
    date: string;
    name: string;
    leaveRequestId: string | null;
  } | null>(null);
  const [pendingOverrideCode, setPendingOverrideCode] = useState<
    string | null | "CLEAR"
  >(null);
  const [cellReason, setCellReason] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [drawerEmployee, setDrawerEmployee] = useState<Employee | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number }>({
    row: 0,
    col: 0,
  });

  // Virtualization container ref and scroll state
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);

    const onScroll = () => {
      setScrollTop(el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const queryClient = useQueryClient();
  const overrideFn = useServerFn(overrideAttendanceEntry);
  const batchOverrideFn = useServerFn(batchOverrideAttendanceEntries);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: entries = [] } = useQuery(monthEntriesQuery(month));
  const { data: me } = useQuery(meQuery);
  const { data: managedTeams = [] } = useQuery(
    managedTeamsQuery(me?.employee?.id),
  );
  const managedTeamIds = useMemo(() => new Set(managedTeams), [managedTeams]);
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);

  const { from, to } = useMemo(() => monthRange(month), [month]);
  const { data: payrollRuns = [] } = useQuery(payrollRunsQuery);
  const { data: weekOffRules } = useQuery(weekOffRulesQuery);
  // Header shading uses the company default; per-employee cells are not shaded here.
  const isCompanyWeekOff = useMemo(
    () => companyWeekOffTest(weekOffRules ?? []),
    [weekOffRules],
  );

  const finalizedRunIds = useMemo(() => {
    return payrollRuns
      .filter(
        (r) =>
          (r.status === "finalized" || r.status === "published") &&
          r.period_start <= to &&
          r.period_end >= from,
      )
      .map((r) => r.id);
  }, [payrollRuns, from, to]);

  const { data: payslipKeys } = useQuery(
    payslipRunEmployeeKeysQuery(finalizedRunIds),
  );
  const days = useMemo(() => daysInMonth(month), [month]);

  const lockedDatesSet = useMemo(() => {
    const set = new Set<string>();
    const locked = payrollRuns.filter(
      (r) =>
        (r.status === "finalized" || r.status === "published") &&
        r.period_start <= to &&
        r.period_end >= from,
    );
    if (locked.length === 0 || !payslipKeys || payslipKeys.length === 0)
      return set;

    const employeesByRun = new Map<string, string[]>();
    for (const key of payslipKeys) {
      const separator = key.indexOf(":");
      if (separator === -1) continue;
      const runId = key.slice(0, separator);
      const employeeId = key.slice(separator + 1);
      const existing = employeesByRun.get(runId);
      if (existing) existing.push(employeeId);
      else employeesByRun.set(runId, [employeeId]);
    }

    for (const d of days) {
      const dateStr = isoDate(d);
      for (const r of locked) {
        if (dateStr < r.period_start || dateStr > r.period_end) continue;
        const employeeIds = employeesByRun.get(r.id);
        if (!employeeIds) continue;
        for (const employeeId of employeeIds)
          set.add(`${employeeId}|${dateStr}`);
      }
    }
    return set;
  }, [payrollRuns, payslipKeys, days, from, to]);

  const canEditEmployeeMap = useMemo(() => {
    const map = new Map<string, boolean>();
    const myRoles = me?.roles ?? [];
    const myId = me?.employee?.id ?? null;
    for (const emp of employees) {
      map.set(
        emp.id,
        canEditEmployeeAttendance({
          roles: myRoles,
          myEmployeeId: myId,
          targetEmployee: emp,
          teams,
          managedTeamIds,
        }),
      );
    }
    return map;
  }, [employees, me?.roles, me?.employee?.id, teams, managedTeamIds]);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  const grid = useMemo(() => {
    const map = new Map<string, Map<string, Cell>>();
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

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees
      .filter((e) => (team === "all" ? true : e.team_id === team))
      .filter((e) =>
        term
          ? e.name.toLowerCase().includes(term) ||
            e.email.toLowerCase().includes(term)
          : true,
      );
  }, [employees, team, search]);

  const rows = useMemo(
    () =>
      filtered.map((employee) => {
        const byDate = grid.get(employee.id) ?? new Map<string, Cell>();
        const shortCodes = days
          .map((d) => byDate.get(isoDate(d)))
          .filter((c): c is Cell => !!c && c.state === "approved")
          .map((c) => codeById.get(c.codeId)?.short_code)
          .filter((c): c is string => !!c);
        return { employee, byDate, summary: summarize(shortCodes) };
      }),
    [filtered, grid, days, codeById],
  );

  // Virtualization windowing calculations
  const totalRows = rows.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);

  const visibleRows = useMemo(() => {
    return rows.slice(startIndex, endIndex).map((r, i) => ({
      ...r,
      actualRowIndex: startIndex + i,
    }));
  }, [rows, startIndex, endIndex]);

  const totalColumns = 1 + days.length + SUMMARY_COLUMNS.length;

  // Single-cell direct query cache patcher (<400ms feedback, no full month refetch)
  const patchEntriesCache = useCallback(
    (
      empId: string,
      date: string,
      codeId: string | null,
      userId?: string | null,
    ) => {
      const queryKey = ["entries", month, "all"];
      const previous =
        queryClient.getQueryData<AttendanceEntry[]>(queryKey) ?? [];
      let updated: AttendanceEntry[];
      if (codeId === null) {
        updated = previous.filter(
          (e) => !(e.employee_id === empId && e.date === date),
        );
      } else {
        const idx = previous.findIndex(
          (e) => e.employee_id === empId && e.date === date,
        );
        if (idx >= 0) {
          updated = [...previous];
          updated[idx] = {
            ...updated[idx]!,
            code_id: codeId,
            approval_state: "approved",
            leave_request_id: null,
          };
        } else {
          updated = [
            ...previous,
            {
              id: `opt-${empId}-${date}`,
              employee_id: empId,
              date,
              code_id: codeId,
              note: null,
              approval_state: "approved",
              leave_request_id: null,
              created_by: userId ?? null,
            },
          ];
        }
      }
      queryClient.setQueryData(queryKey, updated);
    },
    [month, queryClient],
  );

  // Deferred 5-second undo queue for single-cell edits
  const pendingCellCommitsRef = useRef<Map<string, PendingCellCommit>>(
    new Map(),
  );

  const flushAllPendingCellCommits = useCallback(async () => {
    const commits = Array.from(pendingCellCommitsRef.current.values());
    if (commits.length === 0) return;
    pendingCellCommitsRef.current.clear();

    for (const c of commits) {
      clearTimeout(c.timeoutId);
      try {
        await overrideFn({
          data: {
            employeeId: c.employeeId,
            date: c.date,
            codeId: c.newCodeId,
            leaveRequestId: c.leaveRequestId,
            reason: c.reason,
          },
        });
      } catch (err: any) {
        patchEntriesCache(c.employeeId, c.date, c.previousCodeId, me?.userId);
        toast.error(
          `Failed to update attendance for ${c.employeeName}: ${err.message}`,
        );
      }
    }
    queryClient.invalidateQueries({ queryKey: ["requests"] });
  }, [overrideFn, me?.userId, patchEntriesCache, queryClient]);

  useEffect(() => {
    const onBeforeUnload = () => {
      flushAllPendingCellCommits();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushAllPendingCellCommits();
    };
  }, [flushAllPendingCellCommits]);

  const handleApplyCellEdit = useCallback(
    async (newCodeId: string | null) => {
      if (!cell) return;
      const { employeeId, date, name, leaveRequestId } = cell;
      const reason = cellReason.trim();
      if (!reason) return;
      setCell(null);
      setPendingOverrideCode(null);
      setCellReason("");

      // Flush any prior commit immediately
      await flushAllPendingCellCommits();

      const existingEntry = (
        queryClient.getQueryData<AttendanceEntry[]>([
          "entries",
          month,
          "all",
        ]) ?? []
      ).find((e) => e.employee_id === employeeId && e.date === date);
      const previousCodeId = existingEntry?.code_id ?? null;

      // Optimistically patch cache directly (<400ms feedback, no month refetch)
      patchEntriesCache(employeeId, date, newCodeId, me?.userId);

      const key = `${employeeId}|${date}`;
      const commitItem: PendingCellCommit = {
        employeeId,
        employeeName: name,
        date,
        previousCodeId,
        newCodeId,
        leaveRequestId,
        reason,
        timeoutId: setTimeout(async () => {
          pendingCellCommitsRef.current.delete(key);
          try {
            await overrideFn({
              data: {
                employeeId,
                date,
                codeId: newCodeId,
                leaveRequestId,
                reason,
              },
            });
            queryClient.invalidateQueries({ queryKey: ["requests"] });
          } catch (err: any) {
            patchEntriesCache(employeeId, date, previousCodeId, me?.userId);
            toast.error(
              `Failed to update attendance for ${name}: ${err.message}`,
            );
          }
        }, 5000),
      };

      pendingCellCommitsRef.current.set(key, commitItem);

      toast(`Attendance updated for ${name} (${date})`, {
        duration: 5000,
        action: {
          label: "Undo",
          onClick: () => {
            clearTimeout(commitItem.timeoutId);
            pendingCellCommitsRef.current.delete(key);
            patchEntriesCache(employeeId, date, previousCodeId, me?.userId);
            toast.info(`Undid attendance change for ${name}`);
          },
        },
      });
    },
    [
      cell,
      flushAllPendingCellCommits,
      queryClient,
      month,
      patchEntriesCache,
      me?.userId,
      overrideFn,
      cellReason,
    ],
  );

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
        return cellValue.state === "approved"
          ? short
          : `${short} (${cellValue.state})`;
      }),
      ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
    ]);
    const sanitizeCsvCell = (val: unknown) => {
      let str = String(val ?? "");
      if (/^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      return `"${str.replace(/"/g, '""')}"`;
    };
    const csv = [header, ...lines]
      .map((cells) => cells.map(sanitizeCsvCell).join(","))
      .join("\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8;" }),
    );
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
        return cellValue.state === "approved"
          ? short
          : `${short} (${cellValue.state})`;
      }),
      ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Attendance");
    XLSX.writeFile(wb, `attendance-${month}.xlsx`);
  }

  const activeCodes = useMemo(() => codes.filter((c) => !c.archived), [codes]);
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

  const toggleKeys = useCallback((keys: string[], force?: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const add = force ?? !keys.every((k) => next.has(k));
      for (const k of keys) {
        if (add) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  }, []);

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
    [],
  );

  const handleGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTableElement>) => {
      if (rows.length === 0 || days.length === 0) return;
      let nextRow = focusedCell.row;
      let nextCol = focusedCell.col;
      let handled = true;

      switch (e.key) {
        case "ArrowRight":
          nextCol = Math.min(days.length - 1, focusedCell.col + 1);
          break;
        case "ArrowLeft":
          nextCol = Math.max(0, focusedCell.col - 1);
          break;
        case "ArrowDown":
          nextRow = Math.min(rows.length - 1, focusedCell.row + 1);
          break;
        case "ArrowUp":
          nextRow = Math.max(0, focusedCell.row - 1);
          break;
        case "Home":
          nextCol = 0;
          break;
        case "End":
          nextCol = days.length - 1;
          break;
        case "PageUp":
          nextRow = 0;
          break;
        case "PageDown":
          nextRow = rows.length - 1;
          break;
        default:
          handled = false;
          break;
      }

      if (handled) {
        e.preventDefault();
        setFocusedCell({ row: nextRow, col: nextCol });

        if (containerRef.current) {
          const targetTop = nextRow * ROW_HEIGHT;
          const currentScrollTop = containerRef.current.scrollTop;
          const viewHeight = containerRef.current.clientHeight;
          if (targetTop < currentScrollTop) {
            containerRef.current.scrollTop = targetTop;
          } else if (
            targetTop + ROW_HEIGHT >
            currentScrollTop + viewHeight - 40
          ) {
            containerRef.current.scrollTop =
              targetTop - viewHeight + ROW_HEIGHT + 40;
          }
        }

        setTimeout(() => {
          const el = document.getElementById(
            `report-cell-${nextRow}-${nextCol}`,
          );
          el?.focus();
        }, 0);
      }
    },
    [rows.length, days.length, focusedCell],
  );

  const selectRow = useCallback(
    (employee: (typeof employees)[number]) => {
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

  function exitBulk() {
    setBulkMode(false);
    setSelected(new Set());
    setBulkProgress(null);
  }

  /** Apply one code (or clear) to every selected cell in a single batch server function call. */
  async function applyBulk(codeId: string | null) {
    const keys = Array.from(selected);
    const reason = bulkReason.trim();
    if (keys.length === 0 || !reason) return;
    setBulkProgress({ done: 0, total: keys.length });

    const queryKey = ["entries", month, "all"];
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

    // Optimistic update
    if (previous) {
      const updatedMap = new Map(
        previous.map((e) => [`${e.employee_id}|${e.date}`, e]),
      );
      for (const key of keys) {
        const [employeeId, date] = key.split("|") as [string, string];
        if (codeId === null) {
          updatedMap.delete(key);
        } else {
          const existing = updatedMap.get(key);
          if (existing) {
            updatedMap.set(key, {
              ...existing,
              code_id: codeId,
              approval_state: "approved",
              leave_request_id: null,
            });
          } else {
            updatedMap.set(key, {
              id: `opt-${employeeId}-${date}`,
              employee_id: employeeId,
              date,
              code_id: codeId,
              note: null,
              approval_state: "approved",
              leave_request_id: null,
              created_by: me?.userId ?? null,
            });
          }
        }
      }
      queryClient.setQueryData(queryKey, Array.from(updatedMap.values()));
    }

    const entriesToUpdate = keys.map((key) => {
      const [employeeId, date] = key.split("|") as [string, string];
      const existing = grid.get(employeeId)?.get(date) ?? null;
      return {
        employeeId,
        date,
        codeId,
        leaveRequestId: existing?.leaveRequestId ?? null,
      };
    });

    try {
      const CHUNK_SIZE = 50;
      setBulkProgress({ done: 0, total: entriesToUpdate.length });
      for (let i = 0; i < entriesToUpdate.length; i += CHUNK_SIZE) {
        const chunk = entriesToUpdate.slice(i, i + CHUNK_SIZE);
        await batchOverrideFn({ data: { entries: chunk, reason } });
        setBulkProgress({
          done: Math.min(i + chunk.length, entriesToUpdate.length),
          total: entriesToUpdate.length,
        });
      }
      toast.success(
        `Updated ${keys.length} ${keys.length === 1 ? "day" : "days"}`,
      );
      setSelected(new Set());
      setBulkProgress(null);
    } catch (e) {
      if (previous) {
        queryClient.setQueryData(queryKey, previous);
      }
      setBulkProgress(null);
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
    }
  }

  return (
    <AppShell
      wide
      title="Attendance Report"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => updateFilters({ search: e.target.value })}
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
          <div className="flex items-center gap-1">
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
      {/* Cockpit Operational Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            {roles.includes("hr_admin")
              ? "Organization-Wide Attendance Matrix"
              : roles.includes("manager")
                ? "Departmental Attendance Matrix"
                : "Team Attendance Matrix"}
          </span>
          <span>• Asia/Kolkata (IST)</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-foreground font-medium">
            {filtered.length} Employee{filtered.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      <a
        href="#report-totals"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring focus:shadow-xs"
      >
        Skip to monthly summary totals
      </a>

      {/* Virtualized Matrix Container */}
      <div
        ref={containerRef}
        tabIndex={0}
        role="region"
        aria-label="Monthly attendance report"
        className="max-h-[72vh] overflow-auto rounded-md border border-border/80 bg-card text-card-foreground shadow-xs focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <table
          role="grid"
          aria-label="Monthly attendance matrix"
          onKeyDown={handleGridKeyDown}
          className="w-max border-collapse text-xs"
        >
          <caption className="sr-only">
            Monthly attendance report matrix for {monthLabel(month)}
          </caption>
          <thead>
            <tr role="row" className="bg-muted">
              <th
                scope="col"
                role="columnheader"
                className="sticky left-0 top-0 z-30 w-28 sm:w-auto min-w-[110px] sm:min-w-48 max-w-[120px] sm:max-w-none border-r border-b border-border bg-muted px-2 sm:px-3 py-2 text-left font-medium text-foreground truncate"
              >
                Employee
              </th>
              {days.map((d) => {
                const date = isoDate(d);
                return (
                  <th
                    key={date}
                    scope="col"
                    role="columnheader"
                    className={cn(
                      "sticky top-0 z-20 w-8 border-r border-b border-border bg-muted px-0 py-2 text-center text-[11px] font-medium text-foreground tabular-nums",
                      isCompanyWeekOff(date) && "text-muted-foreground",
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
              {SUMMARY_COLUMNS.map((c, i) => (
                <th
                  key={c.key}
                  id={i === 0 ? "report-totals" : undefined}
                  scope="col"
                  role="columnheader"
                  className="sticky top-0 z-20 min-w-20 border-r border-b border-border bg-muted px-2 py-2 text-center text-[11px] font-semibold text-foreground"
                >
                  {c.label}
                </th>
              ))}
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

            {visibleRows.map(
              ({ employee, byDate, summary, actualRowIndex }) => (
                <tr
                  key={employee.id}
                  role="row"
                  className="border-t border-border hover:bg-muted/30 transition-colors h-[38px]"
                >
                  <th
                    scope="row"
                    role="rowheader"
                    className="sticky left-0 z-10 border-r border-border bg-card px-2 sm:px-3 py-1.5 w-28 sm:w-auto min-w-[110px] sm:min-w-48 max-w-[120px] sm:max-w-none truncate font-normal text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      {bulkMode && (
                        <button
                          type="button"
                          title="Select every editable day in this row"
                          onClick={() => selectRow(employee)}
                          className="rounded border border-border px-1 py-0.5 text-[11px] text-muted-foreground hover:bg-accent shrink-0"
                        >
                          Row
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDrawerEmployee(employee)}
                        className="text-left group hover:underline focus:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded truncate block w-full cursor-pointer"
                        title={`Open monthly view for ${employee.name}`}
                      >
                        <div className="font-medium text-foreground truncate">
                          {employee.name}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {employee.team_id
                            ? teamById.get(employee.team_id)
                            : "No team"}
                        </div>
                      </button>
                    </div>
                  </th>
                  {days.map((d, colIdx) => {
                    const date = isoDate(d);
                    const cellValue = byDate.get(date);
                    const code = cellValue
                      ? codeById.get(cellValue.codeId)
                      : undefined;
                    const locked = isLocked(employee.id, date);
                    const canEditCell = canEdit(employee.id, date);
                    const isSelected = selected.has(keyOf(employee.id, date));
                    return (
                      <ReportCell
                        key={date}
                        date={date}
                        employee={employee}
                        cellValue={cellValue}
                        code={code}
                        today={today}
                        locked={locked}
                        canEditCell={canEditCell}
                        bulkMode={bulkMode}
                        isSelected={isSelected}
                        rowIndex={actualRowIndex}
                        colIndex={colIdx}
                        isFocused={
                          focusedCell.row === actualRowIndex &&
                          focusedCell.col === colIdx
                        }
                        onFocusCell={(r, c) =>
                          setFocusedCell({ row: r, col: c })
                        }
                        onToggleKey={handleToggleKey}
                        onOpenCell={handleOpenCell}
                      />
                    );
                  })}
                  {SUMMARY_COLUMNS.map((c) => (
                    <td
                      key={c.key}
                      role="gridcell"
                      className={cn(
                        "border-r bg-muted/15 px-2 py-1.5 text-center tabular-nums text-xs text-foreground",
                        c.key === "payable" && "font-semibold text-primary",
                      )}
                    >
                      {formatDays(summary[c.key])}
                    </td>
                  ))}
                </tr>
              ),
            )}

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

            {rows.length === 0 && (
              <tr>
                <td
                  className="p-0"
                  colSpan={2 + days.length + SUMMARY_COLUMNS.length}
                >
                  <EmptyState
                    icon={TableIcon}
                    heading="No attendance records"
                    subtext="No employees match this filter. Adjust your search or team selector."
                    className="py-12"
                  />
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
        <div className="sticky bottom-3 z-40 mt-3 rounded-md border border-border bg-card p-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">
              {selected.size} {selected.size === 1 ? "day" : "days"} selected
            </span>
            <span className="text-xs text-muted-foreground">
              Click cells, a date header, or “Row” to select. Then pick a status
              below.
            </span>
            <div className="ml-auto flex items-center gap-2">
              {bulkProgress && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  Updating {bulkProgress.done}/{bulkProgress.total}…
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelected(new Set())}
              >
                Clear selection
              </Button>
              <Button size="sm" variant="ghost" onClick={exitBulk}>
                <X className="mr-1 size-4" /> Done
              </Button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input
              aria-label="Reason (required)"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Reason (required)"
              className="h-8 w-64"
            />
            {activeCodes.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={
                  selected.size === 0 || !!bulkProgress || !bulkReason.trim()
                }
                onClick={() => void applyBulk(c.id)}
                style={{ borderColor: c.color }}
                className="rounded-md border-2 px-3 py-1.5 text-xs transition-colors hover:bg-accent disabled:opacity-40"
              >
                <span className="font-semibold">{c.short_code}</span>
                <span className="ml-1.5 text-[11px] text-muted-foreground">
                  {c.label}
                </span>
              </button>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={
                selected.size === 0 || !!bulkProgress || !bulkReason.trim()
              }
              onClick={() => void applyBulk(null)}
            >
              <Pencil className="mr-1.5 size-4" /> Clear entries
            </Button>
          </div>
        </div>
      )}

      {/* Single Cell Edit Dialog with Leave Warning & Instant Deferred Commit */}
      <Dialog
        open={!!cell}
        onOpenChange={(open) => {
          if (!open) {
            setCell(null);
            setPendingOverrideCode(null);
            setCellReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cell?.name} — {cell?.date}
            </DialogTitle>
            <DialogDescription>
              Set or clear the status for this day.
            </DialogDescription>
          </DialogHeader>

          {cell?.leaveRequestId && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1 text-amber-900 dark:text-amber-200">
              <div className="font-semibold flex items-center gap-1.5">
                <span>⚠️</span> Active Leave Request Attached
              </div>
              <p className="text-[11px] opacity-90">
                This date has an active leave request. Changing or clearing this
                status will cancel and supersede that leave request.
              </p>
            </div>
          )}

          <div className="space-y-1">
            <label
              htmlFor="cell-override-reason"
              className="text-xs font-medium text-muted-foreground"
            >
              Reason (required)
            </label>
            <Input
              id="cell-override-reason"
              value={cellReason}
              onChange={(e) => setCellReason(e.target.value)}
              placeholder="Why is this attendance being changed?"
              className="h-8"
            />
          </div>

          {cell?.leaveRequestId && pendingOverrideCode !== null ? (
            <div className="rounded border border-destructive/40 bg-destructive/10 p-3 space-y-2 text-xs">
              <p className="font-medium text-destructive-text">
                Confirm override: Replace leave request with{" "}
                {pendingOverrideCode === "CLEAR"
                  ? "clearing this date"
                  : (codeById.get(pendingOverrideCode)?.label ??
                    pendingOverrideCode)}
                ?
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={!cellReason.trim()}
                  onClick={() => {
                    handleApplyCellEdit(
                      pendingOverrideCode === "CLEAR"
                        ? null
                        : pendingOverrideCode,
                    );
                  }}
                >
                  Yes, supersede leave request
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPendingOverrideCode(null)}
                >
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
                    disabled={!cellReason.trim()}
                    onClick={() => {
                      if (!cell) return;
                      if (cell.leaveRequestId) {
                        setPendingOverrideCode(c.id);
                      } else {
                        handleApplyCellEdit(c.id);
                      }
                    }}
                    style={{ borderColor: c.color }}
                    className="rounded-md border-2 px-2 py-2 text-xs transition-colors hover:bg-accent cursor-pointer"
                  >
                    <div className="font-semibold">{c.short_code}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {c.label}
                    </div>
                  </button>
                ))}
              </div>
              <Button
                variant="outline"
                disabled={!cellReason.trim()}
                onClick={() => {
                  if (!cell) return;
                  if (cell.leaveRequestId) {
                    setPendingOverrideCode("CLEAR");
                  } else {
                    handleApplyCellEdit(null);
                  }
                }}
              >
                Clear entry
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Sheet
        open={!!drawerEmployee}
        onOpenChange={(open) => {
          if (!open) setDrawerEmployee(null);
        }}
      >
        <SheetContent
          side="bottom"
          className="max-h-[85vh] overflow-y-auto sm:max-w-md sm:max-h-full sm:inset-y-0 sm:right-0 sm:left-auto sm:w-full"
        >
          <SheetHeader className="pb-3 border-b">
            <SheetTitle>{drawerEmployee?.name}</SheetTitle>
            <SheetDescription>
              {drawerEmployee?.team_id
                ? teamById.get(drawerEmployee.team_id)
                : "No team"}{" "}
              • Attendance for {monthLabel(month)}
            </SheetDescription>
          </SheetHeader>

          <div className="py-4 space-y-2">
            {days.map((d) => {
              if (!drawerEmployee) return null;
              const date = isoDate(d);
              const cellValue = grid.get(drawerEmployee.id)?.get(date);
              const code = cellValue
                ? codeById.get(cellValue.codeId)
                : undefined;
              const locked = isLocked(drawerEmployee.id, date);
              const canEditCell = canEdit(drawerEmployee.id, date);
              const future = date > today;
              const state = cellValue?.state ?? null;
              const weekday = d.toLocaleDateString("en-IN", {
                weekday: "short",
              });

              return (
                <button
                  key={date}
                  type="button"
                  disabled={!canEditCell}
                  onClick={() => {
                    if (!canEditCell) return;
                    handleOpenCell({
                      employeeId: drawerEmployee.id,
                      date,
                      name: drawerEmployee.name,
                      leaveRequestId: cellValue?.leaveRequestId ?? null,
                    });
                  }}
                  className={cn(
                    "flex w-full min-h-[44px] min-w-[44px] items-center justify-between rounded-md border px-3 py-2 text-sm transition-colors",
                    canEditCell
                      ? "hover:bg-muted cursor-pointer"
                      : "opacity-80 cursor-default bg-muted/20",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-16 font-medium tabular-nums text-foreground text-left">
                      {d.getDate()} ({weekday})
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {date}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {code ? (
                      <span
                        style={cellStyle(state, code.color, contrastText)}
                        className={cn(
                          "inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded px-2 text-xs font-semibold tabular-nums",
                          neutralCellClass(state),
                        )}
                      >
                        {code.short_code} — {code.label}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {future ? "Future" : "Not marked"}
                      </span>
                    )}
                    {locked && (
                      <span className="text-[11px] text-muted-foreground">
                        🔒 Locked
                      </span>
                    )}
                    {canEditCell && (
                      <span className="text-xs text-primary font-medium">
                        Edit
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </AppShell>
  );
}
