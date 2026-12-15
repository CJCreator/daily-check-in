import {
  formatMonthLongIst,
  formatWeekdayLongIst,
  yearInIst,
} from "@/lib/format";
import type * as React from "react";
import { Clock } from "lucide-react";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  contrastText,
  type AttendanceCode,
  type AttendanceEntry,
} from "@/lib/attendance";
import {
  cellStyle,
  neutralCellClass,
  type VisibleStatus,
} from "@/lib/approval";
import { CodeLegend } from "@/components/CodeLegend";
import { isoDate, monthLabel } from "@/lib/month";
import { cn } from "@/lib/utils";
import { meQuery } from "@/lib/data";
import { employeeWorkSessionsQuery, type WorkSession } from "@/lib/worktime";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function AttendanceCalendar({
  month,
  days,
  firstWeekday,
  today,
  focusedDayIndex,
  setFocusedDayIndex,
  entryByDate,
  codeById,
  onKeyDown: handleCalendarKeyDown,
  onCellClick: handleCellClick,
  sessionsByDate,
  sessionCountByDate,
  sessionLabelsByDate,
  onOpenTimeline,
}: {
  month: string;
  days: Date[];
  firstWeekday: number;
  today: string;
  focusedDayIndex: number;
  setFocusedDayIndex: (idx: number) => void;
  entryByDate: Map<string, AttendanceEntry>;
  codeById: Map<string, AttendanceCode>;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onCellClick: (date: string) => void;
  sessionsByDate?: Map<string, WorkSession[]> | Record<string, WorkSession[]>;
  sessionCountByDate?: Map<string, number> | Record<string, number>;
  sessionLabelsByDate?: Map<string, string> | Record<string, string>;
  onOpenTimeline?: (date: string) => void;
}) {
  const { data: me } = useQuery({
    ...meQuery,
    enabled: !sessionsByDate && !sessionCountByDate,
  });
  const employeeId = me?.employee?.id;

  const fromDate = `${month}-01`;
  const toDate =
    days.length > 0 ? isoDate(days[days.length - 1]!) : `${month}-31`;

  const { data: queriedSessions = [] } = useQuery({
    ...employeeWorkSessionsQuery(employeeId, fromDate, toDate),
    enabled: !sessionsByDate && !sessionCountByDate && !!employeeId,
  });

  const sessionCountMap = useMemo(() => {
    const map = new Map<string, number>();
    if (sessionCountByDate) {
      if (sessionCountByDate instanceof Map) {
        for (const [d, count] of sessionCountByDate.entries()) {
          map.set(d, count);
        }
      } else {
        for (const [d, count] of Object.entries(sessionCountByDate)) {
          map.set(d, count);
        }
      }
      return map;
    }
    if (sessionsByDate) {
      if (sessionsByDate instanceof Map) {
        for (const [d, sessions] of sessionsByDate.entries()) {
          map.set(d, Array.isArray(sessions) ? sessions.length : 1);
        }
      } else {
        for (const [d, sessions] of Object.entries(sessionsByDate)) {
          map.set(d, Array.isArray(sessions) ? sessions.length : 1);
        }
      }
      return map;
    }
    for (const s of queriedSessions) {
      map.set(s.date, (map.get(s.date) ?? 0) + 1);
    }
    return map;
  }, [sessionCountByDate, sessionsByDate, queriedSessions]);

  const customLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    if (sessionLabelsByDate) {
      if (sessionLabelsByDate instanceof Map) {
        for (const [d, label] of sessionLabelsByDate.entries()) {
          map.set(d, label);
        }
      } else {
        for (const [d, label] of Object.entries(sessionLabelsByDate)) {
          map.set(d, label);
        }
      }
    }
    return map;
  }, [sessionLabelsByDate]);

  const weeks = useMemo(() => {
    const slots: ({ day: Date; idx: number } | null)[] = [
      ...Array.from({ length: firstWeekday }, () => null),
      ...days.map((day, idx) => ({ day, idx })),
    ];
    while (slots.length % 7 !== 0) slots.push(null);
    const rows: (typeof slots)[] = [];
    for (let i = 0; i < slots.length; i += 7) rows.push(slots.slice(i, i + 7));
    return rows;
  }, [days, firstWeekday]);

  return (
    <>
      <div
        role="grid"
        aria-label={`Attendance calendar for ${monthLabel(month)}`}
        onKeyDown={handleCalendarKeyDown}
        className="overflow-x-auto rounded-md border bg-card p-1 sm:p-3"
      >
        <div
          role="row"
          className="grid min-w-0 grid-cols-7 gap-px pb-1.5 text-center text-xs font-medium text-muted-foreground sm:gap-1"
        >
          {WEEKDAYS.map((d) => (
            <div key={d} role="columnheader">
              {d}
            </div>
          ))}
        </div>
        {weeks.map((week, weekIdx) => (
          <div
            key={`week-${weekIdx}`}
            role="row"
            className="mb-px grid min-w-0 grid-cols-7 gap-px sm:mb-1 sm:gap-1"
          >
            {week.map((slot, slotIdx) => {
              if (slot === null) {
                return (
                  <div
                    key={`pad-${weekIdx}-${slotIdx}`}
                    role="gridcell"
                    aria-hidden="true"
                  />
                );
              }
              const { day, idx } = slot;
              const date = isoDate(day);
              const entry = entryByDate.get(date);
              const code = entry ? codeById.get(entry.code_id) : undefined;
              const state = (entry?.approval_state ??
                null) as VisibleStatus | null;
              const future = date > today;
              const isToday = date === today;
              const weekdayName = formatWeekdayLongIst(date);
              const monthName = formatMonthLongIst(date);
              const yearStr = yearInIst(date);

              const hasMultipleSessions = (sessionCountMap.get(date) ?? 0) > 1;
              const customGlyphLabel = customLabelMap.get(date);

              let statusDescription = code
                ? `${code.label}, ${state === "approved" ? "approved" : "waiting for approval"}`
                : isToday
                  ? "Today, not marked"
                  : future
                    ? "Future date"
                    : "Not marked";

              if (hasMultipleSessions) {
                statusDescription += ", split shift with multiple sessions";
              }

              const accessibleLabel = `${weekdayName} ${day.getDate()} ${monthName} ${yearStr}, ${statusDescription}`;

              const handleCellClickInternal = () => {
                if (hasMultipleSessions && onOpenTimeline) {
                  onOpenTimeline(date);
                }
                handleCellClick(date);
              };

              return (
                <div key={date} role="gridcell" className="p-0">
                  <button
                    id={`mark-day-${idx}`}
                    type="button"
                    tabIndex={focusedDayIndex === idx ? 0 : -1}
                    onFocus={() => setFocusedDayIndex(idx)}
                    aria-label={accessibleLabel}
                    aria-current={isToday ? "date" : undefined}
                    data-attendance-cell={
                      code && (!state || state === "approved")
                        ? "true"
                        : undefined
                    }
                    onClick={handleCellClickInternal}
                    style={
                      code
                        ? cellStyle(state, code.color, contrastText)
                        : undefined
                    }
                    className={cn(
                      "flex aspect-square w-full min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded border border-border text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                      !code && "bg-background hover:bg-muted/50",
                      code && neutralCellClass(state),
                      // Future days stay clickable (they open the planning dialog), so they are dimmed with
                      // the muted text colour, which meets 4.5:1, not with element opacity, which does not.
                      future &&
                        !code &&
                        "text-muted-foreground border-dashed bg-muted/20",
                      isToday &&
                        !code &&
                        "border-primary font-semibold ring-1 ring-primary/40",
                    )}
                  >
                    {/* The button's aria-label already says the date, status and code; the visual
                        text is hidden so screen readers do not read it twice in a different order. */}
                    <span
                      aria-hidden="true"
                      className="flex w-full flex-col items-center justify-center"
                    >
                      <span className="text-xs font-medium tabular-nums">
                        {day.getDate()}
                      </span>
                      {entry?.slot && entry.slot !== "full_day" && (
                        <span
                          data-testid="slot-indicator"
                          className="text-xs font-semibold uppercase tracking-tight leading-none"
                        >
                          {entry.slot === "first_half" ? "1st H" : "2nd H"}
                        </span>
                      )}
                      {state === "applied" && (
                        <Clock
                          data-testid="pending-clock"
                          className="size-3"
                          aria-hidden="true"
                        />
                      )}
                      {customGlyphLabel ? (
                        <span
                          data-testid="split-shift-glyph"
                          className="mt-0.5 text-xs font-semibold tracking-tight"
                          title="Split shift: click to open Session Timeline"
                        >
                          {customGlyphLabel}
                        </span>
                      ) : code ? (
                        <span className="mt-0.5 text-xs font-semibold">
                          {code.short_code}
                        </span>
                      ) : !future ? (
                        <span className="mt-0.5 text-xs font-bold text-muted-foreground leading-none select-none">
                          ·
                        </span>
                      ) : null}
                      {hasMultipleSessions && (
                        <span
                          data-testid="split-shift-glyph"
                          data-split-shift="true"
                          aria-label="Split shift: dual indicator dots"
                          title="Split shift (multiple sessions) - click to open Session Timeline"
                          className="mt-0.5 flex items-center justify-center gap-1"
                        >
                          <span className="size-1 rounded-full bg-current opacity-90" />
                          <span className="size-1 rounded-full bg-current opacity-90" />
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <CodeLegend codes={codeById.values()} />
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Clock className="size-3" aria-hidden="true" />
          Waiting for approval
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="font-bold">
            ·
          </span>
          Not marked
        </span>
      </p>
    </>
  );
}
