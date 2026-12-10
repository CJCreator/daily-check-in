import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusChip } from "@/components/StatusChip";
import type {
  EmployeeDayRecord,
  LiveAttendanceStatus,
} from "@/lib/departments";
import { formatMinutes, istClock, shortTime } from "@/lib/worktime";

// -----------------------------------------------------------------------------
// Helper Table Component for Employees
// -----------------------------------------------------------------------------

const DEFAULT_ROW_HEIGHT = 44;

export function EmployeeTable({
  employees,
  isHr,
  showTeamCol = false,
  onViewTimeline,
  onSaveShift,
}: {
  employees: EmployeeDayRecord[];
  isHr: boolean;
  showTeamCol?: boolean;
  onViewTimeline: (emp: EmployeeDayRecord) => void;
  onSaveShift: (empId: string, start: string, end: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  // Rows grow when they show a "gross" line or wrap, so measure a real row.
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);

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

  const ROW_HEIGHT = rowHeight;
  const OVERSCAN = 10;
  const totalRows = employees.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);

  const visibleRows = useMemo(() => {
    return employees.slice(startIndex, endIndex);
  }, [employees, startIndex, endIndex]);

  useLayoutEffect(() => {
    const rows = containerRef.current?.querySelectorAll<HTMLElement>(
      "tr[data-employee-row]",
    );
    if (!rows || rows.length === 0) return;
    let total = 0;
    rows.forEach((r) => {
      total += r.getBoundingClientRect().height;
    });
    const avg = Math.round(total / rows.length);
    if (avg > 0 && Math.abs(avg - rowHeight) >= 2) setRowHeight(avg);
  }, [visibleRows, rowHeight, showTeamCol, isHr]);

  const totalColumns = 8 + (showTeamCol ? 1 : 0) + (isHr ? 1 : 0);

  return (
    <div ref={containerRef} className="max-h-[70vh] overflow-auto">
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
          <tr className="text-left border-b">
            <th className="px-3 py-2 font-medium">Employee</th>
            {showTeamCol && (
              <th className="px-3 py-2 font-medium">Team and department</th>
            )}
            <th className="px-3 py-2 font-medium">Live status</th>
            <th className="px-3 py-2 font-medium">Shift</th>
            <th className="px-3 py-2 font-medium">Check in</th>
            <th className="px-3 py-2 font-medium">Check out</th>
            <th className="px-3 py-2 text-right font-medium">Daily hours</th>
            <th className="px-3 py-2 text-right font-medium">Breaks</th>
            <th className="px-3 py-2 text-right font-medium">Lunch</th>
            <th className="px-3 py-2 text-center font-medium">Log</th>
            {isHr && <th className="px-3 py-2 font-medium">Custom shift</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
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
          {visibleRows.map((rec) => {
            const s = rec.session;
            return (
              <tr
                key={rec.employee.id}
                data-employee-row=""
                className="hover:bg-muted/20 transition-colors"
              >
                <td className="px-3 py-2 font-medium text-foreground">
                  <div className="flex items-center gap-1.5">
                    <span>{rec.employee.name}</span>
                    {rec.employee.employee_code && (
                      <span className="text-xs text-muted-foreground font-mono">
                        [{rec.employee.employee_code}]
                      </span>
                    )}
                  </div>
                </td>

                {showTeamCol && (
                  <td className="px-3 py-2 text-muted-foreground">
                    <div>{rec.team?.name ?? "No team"}</div>
                    <div className="text-xs">{rec.department}</div>
                  </td>
                )}

                <td className="px-3 py-2">
                  <StatusPill status={rec.liveStatus} />
                </td>

                <td className="px-3 py-2 tabular-nums text-muted-foreground whitespace-nowrap">
                  {shortTime(rec.shiftStart)}–{shortTime(rec.shiftEnd)}
                </td>

                <td className="px-3 py-2 tabular-nums">
                  {s ? (
                    <span className="font-medium text-foreground">
                      {istClock(s.check_in_at)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                  {s?.check_out_at ? (
                    <div className="flex items-center gap-1">
                      <span>{istClock(s.check_out_at)}</span>
                      {s.auto_checked_out && (
                        <span className="rounded border px-1 text-xs text-muted-foreground">
                          auto
                        </span>
                      )}
                    </div>
                  ) : s ? (
                    <span className="text-success-text font-medium">
                      active
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Daily Worked Hours with Visual Bar */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  <div className="font-semibold text-foreground">
                    {formatMinutes(rec.workedMinutes)}
                  </div>
                  {rec.grossMinutes > 0 &&
                    rec.grossMinutes !== rec.workedMinutes && (
                      <div className="text-xs text-muted-foreground">
                        {formatMinutes(rec.grossMinutes)} gross
                      </div>
                    )}
                </td>

                {/* Breaks */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {rec.breakMinutes > 0 ? (
                    <div>
                      <span className="font-medium text-warning-text">
                        {formatMinutes(rec.breakMinutes)}
                      </span>
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({rec.regularBreaks.length})
                      </span>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Lunch */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {rec.lunchMinutes > 0 ? (
                    <span className="font-medium text-info-text">
                      {formatMinutes(rec.lunchMinutes)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Log button */}
                <td className="px-3 py-2 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="relative h-6 w-6 p-0 text-muted-foreground hover:text-foreground min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-8 flex items-center justify-center after:absolute after:-inset-2 after:content-['']"
                    onClick={() => onViewTimeline(rec)}
                    aria-label={`View daily timeline for ${rec.employee.name}`}
                  >
                    <Eye className="size-3.5" />
                  </Button>
                </td>

                {/* Custom Shift Editor for HR */}
                {isHr && (
                  <td className="px-3 py-2">
                    <EmployeeShiftEditor
                      employeeName={rec.employee.name}
                      start={rec.employee.shift_start_time ?? ""}
                      end={rec.employee.shift_end_time ?? ""}
                      onSave={(start, end) =>
                        onSaveShift(rec.employee.id, start, end)
                      }
                    />
                  </td>
                )}
              </tr>
            );
          })}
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
        </tbody>
      </table>
    </div>
  );
}

const LIVE_STATUS_CHIP_MAP: Record<
  LiveAttendanceStatus,
  {
    intent: "success" | "warning" | "info" | "neutral" | "destructive";
    label: string;
  }
> = {
  working: { intent: "success", label: "Working" },
  on_break: { intent: "warning", label: "On break" },
  on_lunch: { intent: "info", label: "On lunch" },
  checked_out: { intent: "neutral", label: "Checked out" },
  not_checked_in: { intent: "destructive", label: "Not checked in" },
  week_off: { intent: "neutral", label: "Week off" },
  holiday: { intent: "info", label: "Holiday" },
  on_leave: { intent: "warning", label: "On leave" },
};

function StatusPill({ status }: { status: LiveAttendanceStatus }) {
  const { intent, label } = LIVE_STATUS_CHIP_MAP[status] ?? {
    intent: "neutral" as const,
    label: status,
  };
  return <StatusChip tone={intent} label={label} />;
}

function EmployeeShiftEditor({
  employeeName,
  start,
  end,
  onSave,
}: {
  employeeName: string;
  start: string;
  end: string;
  onSave: (start: string, end: string) => void;
}) {
  const [s, setS] = useState(shortTime(start) === "—" ? "" : shortTime(start));
  const [e, setE] = useState(shortTime(end) === "—" ? "" : shortTime(end));
  const dirty =
    s !== (shortTime(start) === "—" ? "" : shortTime(start)) ||
    e !== (shortTime(end) === "—" ? "" : shortTime(end));

  return (
    <div className="flex items-center gap-1">
      <Input
        type="time"
        className="h-8 w-28 p-1 text-xs min-h-[44px] sm:min-h-0 sm:h-8"
        aria-label={`Custom shift start time for ${employeeName}`}
        value={s}
        onChange={(ev) => setS(ev.target.value)}
      />
      <Input
        type="time"
        className="h-8 w-28 p-1 text-xs min-h-[44px] sm:min-h-0 sm:h-8"
        aria-label={`Custom shift end time for ${employeeName}`}
        value={e}
        onChange={(ev) => setE(ev.target.value)}
      />
      <Button
        size="sm"
        variant="ghost"
        disabled={!dirty}
        className="relative h-8 px-2 text-xs min-h-[44px] sm:min-h-0 sm:h-8 flex items-center justify-center after:absolute after:-inset-2 after:content-['']"
        aria-label={`Save custom shift times for ${employeeName}`}
        onClick={() => onSave(s, e)}
      >
        Save
      </Button>
    </div>
  );
}
