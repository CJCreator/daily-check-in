import { Clock, Coffee, Utensils } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EmployeeDayRecord } from "@/lib/departments";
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
              {selectedTimelineEmp?.employee.name} — Activity &amp; Break Log
            </span>
          </DialogTitle>
          <DialogDescription>
            {selectedTimelineEmp?.department} ·{" "}
            {selectedTimelineEmp?.team?.name ?? "Direct"} · {date}
          </DialogDescription>
        </DialogHeader>

        {selectedTimelineEmp && (
          <div className="space-y-4 py-2 text-xs">
            {/* Daily Summary Cards */}
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded border bg-muted/20 p-2">
                <div className="text-[11px] text-muted-foreground uppercase font-medium">
                  Gross Time
                </div>
                <div className="text-xs font-bold mt-0.5">
                  {formatMinutes(selectedTimelineEmp.grossMinutes)}
                </div>
              </div>
              <div className="rounded border bg-muted/20 p-2">
                <div className="text-[11px] text-muted-foreground uppercase font-medium">
                  Net Worked
                </div>
                <div className="text-xs font-bold text-primary mt-0.5">
                  {formatMinutes(selectedTimelineEmp.workedMinutes)}
                </div>
              </div>
              <div className="rounded border bg-amber-500/10 border-amber-500/30 p-2">
                <div className="text-[11px] text-amber-800 dark:text-amber-400 uppercase font-medium">
                  Breaks
                </div>
                <div className="text-xs font-bold text-amber-800 dark:text-amber-300 mt-0.5">
                  {formatMinutes(selectedTimelineEmp.breakMinutes)}
                </div>
              </div>
              <div className="rounded border bg-purple-500/10 border-purple-500/30 p-2">
                <div className="text-[11px] text-purple-800 dark:text-purple-400 uppercase font-medium">
                  Lunch
                </div>
                <div className="text-xs font-bold text-purple-700 dark:text-purple-300 mt-0.5">
                  {formatMinutes(selectedTimelineEmp.lunchMinutes)}
                </div>
              </div>
            </div>

            {/* Shift and Clock Times */}
            <div className="rounded border p-3 bg-muted/10 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Scheduled Shift:
                </span>
                <span className="font-semibold tabular-nums">
                  {shortTime(selectedTimelineEmp.shiftStart)} –{" "}
                  {shortTime(selectedTimelineEmp.shiftEnd)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Logged In At:
                </span>
                <span className="font-semibold tabular-nums">
                  {selectedTimelineEmp.session
                    ? istClock(selectedTimelineEmp.session.check_in_at)
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground font-medium">
                  Logged Out At:
                </span>
                <span className="font-semibold tabular-nums">
                  {selectedTimelineEmp.session?.check_out_at
                    ? istClock(selectedTimelineEmp.session.check_out_at)
                    : selectedTimelineEmp.session
                      ? "Currently active"
                      : "—"}
                </span>
              </div>
            </div>

            {/* Detailed Breaks & Lunch Breakdown */}
            <div>
              <h4 className="font-semibold text-foreground mb-2 flex items-center justify-between">
                <span>Breaks &amp; Lunch Timeline</span>
                <span className="text-[11px] font-normal text-muted-foreground">
                  {selectedTimelineEmp.allBreaks.length} recorded session(s)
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
                                ? "bg-purple-500/10 text-purple-700 dark:text-purple-400"
                                : "bg-amber-500/10 text-amber-800 dark:text-amber-400"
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
                                {isLunch ? "Lunch Break" : "Rest Break"}
                              </span>
                              {isOngoing && (
                                <span className="rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 px-1 py-0.2 text-[11px] font-semibold motion-safe:animate-pulse">
                                  IN PROGRESS
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-muted-foreground tabular-nums">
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
