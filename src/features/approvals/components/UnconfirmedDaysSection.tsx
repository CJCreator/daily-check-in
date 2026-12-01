import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  confirmUnconfirmedDay,
  listUnconfirmedDays,
} from "@/lib/unconfirmed-day.functions";
import type { UnconfirmedDay } from "@/lib/worktime.server";
import { toUserMessage } from "@/lib/user-message";

const QUERY_KEY = ["approvals", "unconfirmed-days"] as const;

function formatIstDate(iso: string): string {
  return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    weekday: "short",
  });
}

/** HH:MM in IST for a timestamp. */
function istTime(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

type Mode = "worked" | "absent";

/**
 * Unconfirmed Days (CONTEXT.md): days closed automatically because the employee forgot to log
 * out. They are neither paid nor docked until confirmed here, and payroll cannot be finalized
 * while any is open. Shows the caller's own days and those of people whose attendance they
 * manage; the server checks the same rule. Hidden when there is nothing to confirm.
 */
export function UnconfirmedDaysSection() {
  const queryClient = useQueryClient();
  const list = useServerFn(listUnconfirmedDays);
  const confirm = useServerFn(confirmUnconfirmedDay);
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await list()).items as UnconfirmedDay[],
    staleTime: 60_000,
  });
  const [open, setOpen] = useState<{ day: UnconfirmedDay; mode: Mode } | null>(
    null,
  );
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [note, setNote] = useState("");

  const act = useMutation({
    mutationFn: (input: {
      sessionId: string;
      outcome: Mode;
      checkInTime?: string | null;
      checkOutTime?: string | null;
      note?: string | null;
    }) => confirm({ data: input }),
    onSuccess: (result) => {
      toast.success(
        result.outcome === "worked"
          ? "Day confirmed as worked."
          : "Day marked absent. It is unpaid.",
      );
      setOpen(null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => {
      toast.error(
        toUserMessage(error, "Could not confirm the day. Try again."),
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  if (query.isSuccess && query.data.length === 0) return null;

  const start = (day: UnconfirmedDay, mode: Mode) => {
    setOpen({ day, mode });
    setCheckIn(istTime(day.checkInAt));
    setCheckOut("");
    setNote("");
  };

  const who = (day: UnconfirmedDay) => (day.isSelf ? "You" : day.employeeName);

  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Unconfirmed days
        {query.isSuccess ? ` (${query.data.length})` : ""}
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Days where nobody logged out, so the system did it automatically. They
        are not paid or docked until you confirm the actual log-out time or mark
        the day absent. Payroll cannot be finalized while any are open.
      </p>
      <div className="space-y-2.5">
        <QueryState
          query={query}
          className="rounded-md border border-dashed py-8"
        >
          {(items) =>
            items.map((day) => (
              <div
                key={day.sessionId}
                className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {day.isSelf ? "You" : day.employeeName}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {formatIstDate(day.date)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Logged in {istTime(day.checkInAt)}, logged out automatically{" "}
                    {istTime(day.checkOutAt)}
                  </span>
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={act.isPending}
                      onClick={() => start(day, "absent")}
                    >
                      Mark absent
                    </Button>
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() => start(day, "worked")}
                    >
                      Confirm times
                    </Button>
                  </div>
                </div>
              </div>
            ))
          }
        </QueryState>
      </div>

      <Dialog
        open={open !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setOpen(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {open?.mode === "absent"
                ? "Mark the day absent"
                : "Confirm actual times"}
            </DialogTitle>
            <DialogDescription>
              {open
                ? open.mode === "absent"
                  ? `${who(open.day)} will be marked absent (unpaid) on ${formatIstDate(open.day.date)}. Paid leave cannot be chosen here; if the day should be paid leave, ask HR before confirming.`
                  : `Enter when ${open.day.isSelf ? "you" : open.day.employeeName} actually logged in and out on ${formatIstDate(open.day.date)} (IST). The day is then paid as worked. Automatic log-outs never count as overtime.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {open?.mode === "worked" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="unconfirmed-check-in">Logged in at</Label>
                <Input
                  id="unconfirmed-check-in"
                  type="time"
                  value={checkIn}
                  onChange={(e) => setCheckIn(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="unconfirmed-check-out">Logged out at</Label>
                <Input
                  id="unconfirmed-check-out"
                  type="time"
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                />
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="unconfirmed-note">
              {open?.mode === "absent" ? "Reason" : "Note (optional)"}
            </Label>
            <Textarea
              id="unconfirmed-note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                act.isPending ||
                (open?.mode === "worked" ? !checkOut : !note.trim())
              }
              onClick={() => {
                if (!open) return;
                act.mutate({
                  sessionId: open.day.sessionId,
                  outcome: open.mode,
                  checkInTime: open.mode === "worked" ? checkIn || null : null,
                  checkOutTime: open.mode === "worked" ? checkOut : null,
                  note: note.trim() || null,
                });
              }}
            >
              {open?.mode === "absent" ? "Mark absent" : "Confirm day"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
