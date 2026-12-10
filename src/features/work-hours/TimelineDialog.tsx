import { Clock, Coffee, Utensils } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EmployeeDayRecord } from "@/lib/departments";
import { formatDayShortIst, plural } from "@/lib/format";
import { formatMinutes, istClock, shortTime } from "@/lib/worktime";

interface TimelineDialogProps {
  selectedTimelineEmp: EmployeeDayRecord | null;
  setSelectedTimelineEmp: (emp: EmployeeDayRecord | null) => void;
  date: string;
}

/** Detailed Employee Activity & Break Timeline Dialog */
export function TimelineDialog({
  selectedTimelineEmp,
  setSelectedTimelineEmp,
  date,
}: TimelineDialogProps) {
  return (
    <Dialog
      open={!!selectedTimelineEmp}
      onOpenChange={(open) => !open && setSelectedTimelineEmp(null)}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <span>
              {selectedTimelineEmp?.employee.name} — activity and breaks
            </span>
          </DialogTitle>
          <DialogDescription>
            {selectedTimelineEmp?.department} ·{" "}
            {selectedTimelineEmp?.team?.name ?? "No team"} ·{" "}
            {formatDayShortIst(date)}
          </DialogDescription>
        </DialogHeader>

        {selectedTimelineEmp && (
          <div className="space-y-4 py-2 text-xs">
            {/* Daily Summary Cards */}
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded border bg-muted/20 p-2">
                <div className="text-xs text-muted-foreground font-medium">
                  Gross time
                </div>
                <div className="text-xs font-bold mt-0.5">
                  {formatMinutes(selectedTimelineEmp.grossMinutes)}
                </div>
              </div>
              <div className="rounded border bg-muted/20 p-2">
                <div className="text-xs text-muted-foreground font-medium">
                  Net worked
                </div>
                <div className="text-xs font-bold text-primary mt-0.5">
                  {formatMinutes(selectedTimelineEmp.workedMinutes)}
                </div>
              </div>
              <div className="rounded border bg-warning/10 border-warning/30 p-2">
                <div className="text-xs text-warning-text font-medium">
                  Breaks
                </div>
                <div className="text-xs font-bold text-warning-text mt-0.5">
                  {formatMinutes(selectedTimelineEmp.breakMinutes)}
                </div>
              </div>
              <div className="rounded border bg-info/10 border-info/30 p-2">
                <div className="text-xs text-info-text font-medium">Lunch</div>
                <div className="text-xs font-bold text-info-text mt-0.5">
                  {formatMinutes(selectedTimelineEmp.lunchMinutes)}
                </div>
              </div>
            </div>

            {/* Shift and Clock Times */}
            <div className="rounded border p-3 bg-muted/10 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Scheduled shift:
                </span>
                <span className="font-semibold tabular-nums">
                  {shortTime(selectedTimelineEmp.shiftStart)} –{" "}
                  {shortTime(selectedTimelineEmp.shiftEnd)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Checked in at:
                </span>
                <span className="font-semibold tabular-nums">
                  {selectedTimelineEmp.session
                    ? istClock(selectedTimelineEmp.session.check_in_at)
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Checked out at:
                </span>
                <span className="font-semibold tabular-nums">
                  {selectedTimelineEmp.session?.check_out_at
                    ? istClock(selectedTimelineEmp.session.check_out_at)
                    : selectedTimelineEmp.session
                      ? "Still checked in"
                      : "—"}
                </span>
              </div>
            </div>

            {/* Detailed Breaks & Lunch Breakdown */}
            <div>
              <h4 className="font-semibold text-foreground mb-2 flex items-center justify-between">
                <span>Breaks and lunch</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {plural(selectedTimelineEmp.allBreaks.length, "break")}{" "}
                  recorded
                </span>
              </h4>

              {selectedTimelineEmp.allBreaks.length > 0 ? (
                <div className="max-h-56 overflow-y-auto divide-y rounded border">
                  {selectedTimelineEmp.allBreaks.map((b, idx) => {
                    const isLunch = b.kind === "lunch";
                    const isOngoing = !b.ended_at;
                    return (
                      <div
                        key={b.id || idx}
                        className="flex items-center justify-between p-2.5 hover:bg-muted/30 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`p-1 rounded ${
                              isLunch
                                ? "bg-info/10 text-info-text"
                                : "bg-warning/10 text-warning-text"
                            }`}
                          >
                            {isLunch ? (
                              <Utensils className="size-3.5" />
                            ) : (
                              <Coffee className="size-3.5" />
                            )}
                          </span>
                          <div>
                            <div className="font-medium text-foreground flex items-center gap-1.5">
                              <span>
                                {isLunch ? "Lunch break" : "Rest break"}
                              </span>
                              {isOngoing && (
                                <span className="rounded bg-warning/20 text-warning-text px-1 py-0.5 text-xs font-semibold motion-safe:animate-pulse">
                                  In progress
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground tabular-nums">
                              {istClock(b.started_at)} –{" "}
                              {b.ended_at ? istClock(b.ended_at) : "now"}
                              {b.note && (
                                <span className="ml-1 italic">({b.note})</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-semibold tabular-nums">
                          {formatMinutes(
                            b.minutes ?? (b.ended_at ? undefined : 0),
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded border border-dashed p-4 text-center text-muted-foreground">
                  No breaks or lunch recorded for this date.
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
