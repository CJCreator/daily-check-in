import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Table as TableIcon } from "lucide-react";

import { QueryState, type QueryLike } from "@/components/QueryState";
import { EmptyState } from "@/components/ui/empty-state";
import {
  formatDays,
  SUMMARY_COLUMNS,
  type AttendanceCode,
  type Summary,
} from "@/lib/attendance";
import type { Employee } from "@/lib/data";
import { isoDate, monthLabel } from "@/lib/month";
import { cn } from "@/lib/utils";

import { ReportCell } from "./ReportCell";
import type { ReportCellTarget } from "./ReportDialogs";
import { dayLabel, dayText } from "./cell-display";
import { OVERSCAN, ROW_HEIGHT, type Cell } from "./types";

export interface ReportRow {
  employee: Employee;
  byDate: Map<string, Cell[]>;
  summary: Summary;
}

interface ReportGridProps {
  /** Combined loading/error state of the employees and month-entries queries. */
  query: QueryLike<ReportRow[]>;
  rows: ReportRow[];
  days: Date[];
  month: string;
  today: string;
  bulkMode: boolean;
  selected: Set<string>;
  codeById: Map<string, AttendanceCode>;
  teamById: Map<string, string>;
  isCompanyWeekOff: (date: string) => boolean;
  isLocked: (employeeId: string, date: string) => boolean;
  canEdit: (employeeId: string, date: string) => boolean;
  keyOf: (employeeId: string, date: string) => string;
  selectRow: (employee: Employee) => void;
  selectColumn: (date: string) => void;
  handleToggleKey: (key: string) => void;
  handleOpenCell: (cell: ReportCellTarget) => void;
  setDrawerEmployee: (employee: Employee | null) => void;
}

export function ReportGrid({
  query,
  rows,
  days,
  month,
  today,
  bulkMode,
  selected,
  codeById,
  teamById,
  isCompanyWeekOff,
  isLocked,
  canEdit,
  keyOf,
  selectRow,
  selectColumn,
  handleToggleKey,
  handleOpenCell,
  setDrawerEmployee,
}: ReportGridProps) {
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

    // Coalesce scroll events to at most one state update per animation frame.
    let frameId: number | null = null;
    const onScroll = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        setScrollTop(el.scrollTop);
      });
    };

    // Track the viewport height as the grid resizes, not only at mount.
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

  // Stable across renders so memoised ReportCell instances skip re-rendering on scroll.
  const handleFocusCell = useCallback((row: number, col: number) => {
    setFocusedCell({ row, col });
  }, []);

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

  return (
    // Virtualized Matrix Container
    <div
      ref={containerRef}
      tabIndex={0}
      role="region"
      aria-label="Monthly attendance report"
      className="max-h-[72vh] overflow-auto surface text-card-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <QueryState query={query}>
        {() => (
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
                        "sticky top-0 z-20 w-8 border-r border-b border-border bg-muted px-0 py-2 text-center text-xs font-medium text-foreground tabular-nums",
                        isCompanyWeekOff(date) && "text-muted-foreground",
                      )}
                    >
                      {bulkMode ? (
                        <button
                          type="button"
                          title={`Select ${date} for everyone shown`}
                          onClick={() => selectColumn(date)}
                          className="relative w-full rounded px-1 py-0.5 hover:bg-primary/15 min-h-[44px] sm:min-h-0 sm:h-7 flex items-center justify-center after:absolute after:-inset-2 after:content-['']"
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
                    className="sticky top-0 z-20 min-w-20 border-r border-b border-border bg-muted px-2 py-2 text-center text-xs font-semibold text-foreground"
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
                            className="relative rounded border border-border px-1 py-0.5 text-xs text-muted-foreground hover:bg-accent shrink-0 min-h-[44px] sm:min-h-0 sm:h-7 flex items-center justify-center after:absolute after:-inset-2 after:content-['']"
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
                          <div className="text-xs text-muted-foreground truncate">
                            {employee.team_id
                              ? teamById.get(employee.team_id)
                              : "No team"}
                          </div>
                        </button>
                      </div>
                    </th>
                    {days.map((d, colIdx) => {
                      const date = isoDate(d);
                      const cells = byDate.get(date);
                      const code = cells?.[0]
                        ? codeById.get(cells[0].codeId)
                        : undefined;
                      const locked = isLocked(employee.id, date);
                      const canEditCell = canEdit(employee.id, date);
                      const isSelected = selected.has(keyOf(employee.id, date));
                      return (
                        <ReportCell
                          key={date}
                          date={date}
                          employee={employee}
                          cells={cells}
                          code={code}
                          text={dayText(cells, codeById)}
                          label={dayLabel(cells, codeById)}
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
                          onFocusCell={handleFocusCell}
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
        )}
      </QueryState>
    </div>
  );
}
