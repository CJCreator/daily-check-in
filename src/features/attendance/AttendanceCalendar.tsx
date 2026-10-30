import type * as React from "react";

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
import { isoDate, monthLabel } from "@/lib/month";
import { cn } from "@/lib/utils";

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
}) {
  return (
    <div
      role="grid"
      aria-label={`Attendance calendar for ${monthLabel(month)}`}
      onKeyDown={handleCalendarKeyDown}
      className="rounded-md border bg-card p-3"
    >
      <div
        role="row"
        className="grid grid-cols-7 gap-1 pb-1.5 text-center text-[11px] font-medium text-muted-foreground"
      >
        {WEEKDAYS.map((d) => (
          <div key={d} role="columnheader">
            {d}
          </div>
        ))}
      </div>
      <div role="row" className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }).map((_, i) => (
          <div key={`pad-${i}`} role="gridcell" aria-hidden="true" />
        ))}
        {days.map((day, idx) => {
          const date = isoDate(day);
          const entry = entryByDate.get(date);
          const code = entry ? codeById.get(entry.code_id) : undefined;
          const state = (entry?.approval_state ?? null) as VisibleStatus | null;
          const future = date > today;
          const isToday = date === today;
          const weekdayName = day.toLocaleDateString("en-US", {
            weekday: "long",
          });
          const monthName = day.toLocaleDateString("en-US", {
            month: "long",
          });
          const yearStr = day.getFullYear();

          const statusDescription = code
            ? `${code.label}, ${state === "approved" ? "approved" : "waiting for approval"}`
            : isToday
              ? "Today, not marked"
              : future
                ? "Future date"
                : "Not marked";

          const accessibleLabel = `${weekdayName} ${day.getDate()} ${monthName} ${yearStr}, ${statusDescription}`;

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
                  code && (!state || state === "approved") ? "true" : undefined
                }
                onClick={() => handleCellClick(date)}
                style={
                  code ? cellStyle(state, code.color, contrastText) : undefined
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
                <span className="text-[11px] font-medium tabular-nums">
                  {day.getDate()}
                </span>
                {code ? (
                  <span className="mt-0.5 text-[11px] font-semibold">
                    {code.short_code}
                  </span>
                ) : !future ? (
                  <span className="mt-0.5 text-xs font-bold text-muted-foreground/40 leading-none select-none">
                    ·
                  </span>
                ) : null}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
