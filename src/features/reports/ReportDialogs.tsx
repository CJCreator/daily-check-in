import { Button } from "@/components/ui/button";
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
import { contrastText, type AttendanceCode } from "@/lib/attendance";
import { cellStyle, neutralCellClass } from "@/lib/approval";
import type { Employee } from "@/lib/data";
import { isoDate, monthLabel } from "@/lib/month";
import { cn } from "@/lib/utils";

import { dayLabel, dayState, dayText } from "./cell-display";
import type { Cell } from "./types";

export interface ReportCellTarget {
  employeeId: string;
  date: string;
  name: string;
  leaveRequestId: string | null;
}

interface ReportDialogsProps {
  cell: ReportCellTarget | null;
  setCell: (cell: ReportCellTarget | null) => void;
  pendingOverrideCode: string | null | "CLEAR";
  setPendingOverrideCode: (code: string | null | "CLEAR") => void;
  cellReason: string;
  setCellReason: (reason: string) => void;
  handleApplyCellEdit: (newCodeId: string | null) => Promise<void>;
  handleOpenCell: (cell: ReportCellTarget) => void;
  activeCodes: AttendanceCode[];
  codeById: Map<string, AttendanceCode>;
  drawerEmployee: Employee | null;
  setDrawerEmployee: (employee: Employee | null) => void;
  teamById: Map<string, string>;
  month: string;
  days: Date[];
  grid: Map<string, Map<string, Cell[]>>;
  isLocked: (employeeId: string, date: string) => boolean;
  canEdit: (employeeId: string, date: string) => boolean;
  today: string;
}

export function ReportDialogs({
  cell,
  setCell,
  pendingOverrideCode,
  setPendingOverrideCode,
  cellReason,
  setCellReason,
  handleApplyCellEdit,
  handleOpenCell,
  activeCodes,
  codeById,
  drawerEmployee,
  setDrawerEmployee,
  teamById,
  month,
  days,
  grid,
  isLocked,
  canEdit,
  today,
}: ReportDialogsProps) {
  return (
    <>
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
            <div className="rounded border border-warning/40 bg-warning/10 p-3 text-xs space-y-1 text-warning-text">
              <div className="font-semibold flex items-center gap-1.5">
                <span>⚠️</span> Active Leave Request Attached
              </div>
              <p className="text-xs opacity-90">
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
                    <div className="text-xs text-muted-foreground">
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
              const cells = grid.get(drawerEmployee.id)?.get(date);
              const code = cells?.[0]
                ? codeById.get(cells[0].codeId)
                : undefined;
              const leaveRequestId =
                cells?.find((c) => c.leaveRequestId)?.leaveRequestId ?? null;
              const locked = isLocked(drawerEmployee.id, date);
              const canEditCell = canEdit(drawerEmployee.id, date);
              const future = date > today;
              const state = cells?.length ? dayState(cells) : null;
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
                      leaveRequestId,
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
                        {dayText(cells, codeById)} — {dayLabel(cells, codeById)}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {future ? "Future" : "Not marked"}
                      </span>
                    )}
                    {locked && (
                      <span className="text-xs text-muted-foreground">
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
    </>
  );
}
