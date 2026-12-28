import { memo } from "react";

import { contrastText, type AttendanceCode } from "@/lib/attendance";
import { cellStyle, neutralCellClass } from "@/lib/approval";
import type { Employee } from "@/lib/data";
import { cn } from "@/lib/utils";

import type { Cell } from "./types";
import { dayState } from "./cell-display";

type ReportCellProps = {
  date: string;
  employee: Employee;
  cells: Cell[] | undefined;
  /** The day's first row, which sets the colour. */
  code: AttendanceCode | undefined;
  /** Short text, e.g. "P" or "P/CL". */
  text: string;
  /** Plain-language description for titles and screen readers. */
  label: string;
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

export const ReportCell = memo(function ReportCell({
  date,
  employee,
  cells,
  code,
  text,
  label,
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
  const state = cells?.length ? dayState(cells) : null;
  const leaveRequestId = cells?.find((c) => c.leaveRequestId)?.leaveRequestId;
  const createdBy = cells?.[0]?.createdBy ?? null;
  const future = date > today;
  const manual =
    !!createdBy && !!employee.user_id && createdBy !== employee.user_id;
  const halfDay = cells?.some((c) => c.slot !== "full_day") ?? false;
  const description = label || (future ? "Future date" : "Not marked");

  const key = `${employee.id}|${date}`;

  return (
    <td className="border-r border-border p-0" role="gridcell">
      <button
        id={`report-cell-${rowIndex}-${colIndex}`}
        type="button"
        tabIndex={isFocused ? 0 : -1}
        onFocus={() => onFocusCell(rowIndex, colIndex)}
        aria-label={`${employee.name} ${date}: ${description}${state && state !== "approved" ? ` (${state})` : ""}${manual ? " (edited by admin)" : ""}`}
        aria-pressed={bulkMode ? isSelected : undefined}
        data-attendance-cell={
          code && (!state || state === "approved") ? "true" : undefined
        }
        title={
          locked
            ? `${description} — payroll for this period is closed`
            : [
                description,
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
            leaveRequestId: leaveRequestId ?? null,
          });
        }}
        style={code ? cellStyle(state, code.color, contrastText) : undefined}
        className={cn(
          "relative flex min-h-[44px] sm:min-h-0 sm:h-7 w-8 items-center justify-center font-semibold tabular-nums transition-opacity after:absolute after:-inset-2 after:content-['']",
          // Two halves are stacked: "WFH/CL" is wider than the cell.
          halfDay
            ? "flex-col text-xs leading-none tracking-tighter"
            : "text-xs",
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
        {(halfDay && text
          ? text.split("/").map((half, i) => <span key={i}>{half}</span>)
          : text) ||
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
