import { Link } from "@tanstack/react-router";
import type { UseMutationResult } from "@tanstack/react-query";
import { useState } from "react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  contrastText,
  type AttendanceCode,
  type AttendanceEntry,
  type AttendanceSlot,
} from "@/lib/attendance";
import type { VisibleStatus } from "@/lib/approval";
import { addDaysIso } from "@/lib/timezone";
import { SlotSelector } from "@/features/attendance/SlotSelector";
import { LeaveCollisionDialog } from "@/features/home/LeaveCollisionDialog";

export type SaveAttendanceInput = {
  date: string;
  codeId: string;
  slot: AttendanceSlot;
  confirmCancelLeave?: boolean;
};

export function DayDialog({
  selectedDay,
  setSelectedDay,
  selectedEntry,
  selectedState,
  today,
  isOwnCalendar,
  activeCodes,
  save,
  approvedTodayLeave,
  openLeaveSheet,
  onRequestCorrection,
}: {
  selectedDay: string | null;
  setSelectedDay: (day: string | null) => void;
  selectedEntry: AttendanceEntry | undefined;
  selectedState: VisibleStatus | null;
  today: string;
  isOwnCalendar: boolean;
  activeCodes: AttendanceCode[];
  save: UseMutationResult<void, Error, SaveAttendanceInput, unknown>;
  /** True when the employee has an approved leave today: marking asks before cancelling it. */
  approvedTodayLeave: boolean;
  openLeaveSheet: (opts: { startDate: string }) => void;
  onRequestCorrection: (day: string) => void;
}) {
  const [slot, setSlot] = useState<AttendanceSlot>("full_day");
  const [leaveCollisionOpen, setLeaveCollisionOpen] = useState(false);
  const [pendingCodeId, setPendingCodeId] = useState<string | null>(null);

  function handleMark(codeId: string) {
    if (!selectedDay) return;
    // Same guard as Home: approved leave today needs an explicit yes before it is cancelled.
    if (approvedTodayLeave) {
      setPendingCodeId(codeId);
      setLeaveCollisionOpen(true);
      return;
    }
    save.mutate({ date: selectedDay, codeId, slot });
  }

  function handleConfirmLeaveCancel() {
    setLeaveCollisionOpen(false);
    if (selectedDay && pendingCodeId) {
      save.mutate({
        date: selectedDay,
        codeId: pendingCodeId,
        slot,
        confirmCancelLeave: true,
      });
    }
    setPendingCodeId(null);
  }

  return (
    <>
      <Dialog
        open={!!selectedDay}
        onOpenChange={(open) => !open && setSelectedDay(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {selectedDay}
              {selectedState && <StatusChip status={selectedState} />}
            </DialogTitle>
            <DialogDescription>
              {selectedDay && selectedDay < today
                ? "Past days are locked."
                : "Mark your attendance for today."}
            </DialogDescription>
          </DialogHeader>
          {selectedDay && selectedDay < today ? (
            <div className="space-y-3">
              <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text">
                <strong>Locked:</strong> Past attendance cannot be marked or
                modified directly. Unmarked days count as Loss of Pay until a
                correction is approved.
              </div>
              {!selectedEntry &&
                isOwnCalendar &&
                (selectedDay >= addDaysIso(today, -30) ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                    <span>Missed marking this day?</span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const day = selectedDay;
                          setSelectedDay(null);
                          openLeaveSheet({ startDate: day });
                        }}
                      >
                        Apply for leave
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          onRequestCorrection(selectedDay);
                        }}
                      >
                        Request correction
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Corrections can be requested for the last 30 days only.
                  </p>
                ))}
              {selectedEntry && (
                <div className="text-xs text-muted-foreground pt-1">
                  Recorded status:{" "}
                  <strong className="text-foreground">
                    {activeCodes.find((c) => c.id === selectedEntry.code_id)
                      ?.label ?? "Marked"}
                  </strong>
                </div>
              )}
            </div>
          ) : !isOwnCalendar ? (
            <p className="text-xs text-muted-foreground">
              {selectedEntry
                ? `Recorded status: ${
                    activeCodes.find((c) => c.id === selectedEntry.code_id)
                      ?.label ?? "Marked"
                  }`
                : "Not marked."}{" "}
              Use the Report screen to correct another person's attendance.
            </p>
          ) : (
            <>
              <SlotSelector selected={slot} onSelect={setSlot} />
              <div className="grid grid-cols-3 gap-2">
                {activeCodes
                  .filter((c) => c.self_punchable && !c.requires_approval)
                  .map((c) => {
                    const active = selectedEntry?.code_id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={save.isPending}
                        onClick={() => handleMark(c.id)}
                        style={{
                          borderColor: c.color,
                          backgroundColor:
                            active && selectedState === "approved"
                              ? c.color
                              : undefined,
                          color:
                            active && selectedState === "approved"
                              ? contrastText(c.color)
                              : undefined,
                        }}
                        className="rounded-md border-2 px-2 py-2 text-xs font-medium transition-colors hover:bg-accent"
                      >
                        <div className="font-semibold">{c.short_code}</div>
                        <div className="text-[11px] opacity-80">{c.label}</div>
                      </button>
                    );
                  })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const day = selectedDay ?? today;
                    setSelectedDay(null);
                    openLeaveSheet({ startDate: day });
                  }}
                >
                  Apply for leave
                </Button>
                {selectedEntry?.leave_request_id ? (
                  <Link to="/requests" className="text-xs underline">
                    Manage this request in My Requests
                  </Link>
                ) : (
                  selectedEntry && (
                    <p className="text-xs text-muted-foreground">
                      Marked by mistake? Ask your approver or HR to correct it.
                    </p>
                  )
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <LeaveCollisionDialog
        open={leaveCollisionOpen}
        onOpenChange={setLeaveCollisionOpen}
        onConfirm={handleConfirmLeaveCancel}
      />
    </>
  );
}
