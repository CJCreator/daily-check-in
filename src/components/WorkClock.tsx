import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coffee, LogIn, LogOut, Timer, UtensilsCrossed } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { meQuery } from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import {
  BREAK_LABEL,
  cappedWorkedMinutes,
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  grossMinutes,
  istClock,
  shiftSettingsQuery,
  shortTime,
  myWorkSessionQuery,
  totalBreakMinutes,
  workBreaksQuery,
  type BreakKind,
} from "@/lib/worktime";

/** Daily login / logout clock with break and lunch tracking. */
export function WorkClock() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const { data: me } = useQuery(meQuery);
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);
  const [, setTick] = useState(0);

  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;
  const { data: session = null } = useQuery(
    myWorkSessionQuery(today, employeeId),
  );
  const shift = effectiveShift(employee, settings);
  const isAlumni = employee?.offboarding_status === "settled_and_archived";

  const { data: breaks = [] } = useQuery(
    workBreaksQuery(today, session ? [session.id] : []),
  );
  const openBreak = breaks.find((b) => !b.ended_at) ?? null;

  // Keep the running timer fresh while checked in or on a break.
  const hasActiveSession = Boolean(
    session?.check_in_at && !session?.check_out_at,
  );
  useEffect(() => {
    if (!hasActiveSession) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [hasActiveSession]);

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  const checkIn = useMutation({
    mutationFn: async () => {
      if (!employeeId)
        throw new Error("No employee record linked to your account.");
      const { error } = await supabase.from("work_sessions").insert({
        employee_id: employeeId,
        date: today,
        check_in_at: new Date().toISOString(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate();
      toast.success("Logged in for today.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const startBreak = useMutation({
    mutationFn: async (kind: BreakKind) => {
      if (!session || !employeeId)
        throw new Error("Log in before starting a break.");
      if (session.check_out_at) throw new Error("Your day is already closed.");
      if (openBreak) throw new Error("A break is already running.");
      const { error } = await supabase.from("work_breaks").insert({
        session_id: session.id,
        employee_id: employeeId,
        kind,
        started_at: new Date().toISOString(),
      });
      if (error) throw error;
    },
    onSuccess: (_d, kind) => {
      invalidate();
      toast.success(`${BREAK_LABEL[kind]} started.`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const endBreak = useMutation({
    mutationFn: async () => {
      if (!openBreak || !session) throw new Error("No break is running.");
      const now = new Date().toISOString();
      const minutes = grossMinutes(openBreak.started_at, now);
      const { error } = await supabase
        .from("work_breaks")
        .update({ ended_at: now, minutes })
        .eq("id", openBreak.id);
      if (error) throw error;
      const total = totalBreakMinutes(
        breaks.map((b) =>
          b.id === openBreak.id ? { ...b, ended_at: now, minutes } : b,
        ),
      );
      await supabase
        .from("work_sessions")
        .update({ break_minutes: total })
        .eq("id", session.id);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Break ended.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const checkOut = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("You have not logged in today.");
      const now = new Date().toISOString();

      let allBreaks = breaks;
      if (openBreak) {
        const minutes = grossMinutes(openBreak.started_at, now);
        const { error: breakError } = await supabase
          .from("work_breaks")
          .update({ ended_at: now, minutes })
          .eq("id", openBreak.id);
        if (breakError) throw breakError;
        allBreaks = breaks.map((b) =>
          b.id === openBreak.id ? { ...b, ended_at: now, minutes } : b,
        );
      }

      const breakTotal = totalBreakMinutes(allBreaks, now);
      const { error } = await supabase
        .from("work_sessions")
        .update({
          check_out_at: now,
          break_minutes: breakTotal,
          worked_minutes: cappedWorkedMinutes(
            session.check_in_at,
            now,
            settings.max_daily_hours,
            breakTotal,
          ),
          auto_checked_out: false,
        })
        .eq("id", session.id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate();
      toast.success("Logged out. Your hours for today are saved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!employeeId || isAlumni) return null;

  const nowIso = new Date().toISOString();
  const endRef = session?.check_out_at ?? nowIso;
  const breakTotal = session ? totalBreakMinutes(breaks, endRef) : 0;
  const netMinutes = session
    ? cappedWorkedMinutes(
        session.check_in_at,
        endRef,
        settings.max_daily_hours,
        breakTotal,
      )
    : 0;

  return (
    <div className="mb-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Timer className="size-4 text-muted-foreground" />
            Work hours today
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Shift {shortTime(shift.start)}–{shortTime(shift.end)} · max{" "}
            {settings.max_daily_hours}h counted per day · breaks and lunch are
            deducted
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right">
            <div className="text-lg font-semibold tabular-nums">
              {formatMinutes(netMinutes)}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {session
                ? `In ${istClock(session.check_in_at)}${
                    session.check_out_at
                      ? ` · Out ${istClock(session.check_out_at)}${session.auto_checked_out ? " (auto)" : ""}`
                      : openBreak
                        ? ` · on ${BREAK_LABEL[openBreak.kind].toLowerCase()} since ${istClock(openBreak.started_at)}`
                        : " · still logged in"
                  } · breaks ${formatMinutes(breakTotal)}`
                : "Not logged in yet"}
            </div>
          </div>

          {!session ? (
            <Button
              size="sm"
              disabled={checkIn.isPending}
              onClick={() => checkIn.mutate()}
            >
              <LogIn className="mr-1 size-4" /> Log in
            </Button>
          ) : !session.check_out_at ? (
            <div className="flex items-center gap-2">
              {openBreak ? (
                <Button
                  size="sm"
                  disabled={endBreak.isPending}
                  onClick={() => endBreak.mutate()}
                >
                  End {BREAK_LABEL[openBreak.kind].toLowerCase()}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={startBreak.isPending}
                    onClick={() => startBreak.mutate("break")}
                  >
                    <Coffee className="mr-1 size-4" /> Break
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={startBreak.isPending}
                    onClick={() => startBreak.mutate("lunch")}
                  >
                    <UtensilsCrossed className="mr-1 size-4" /> Lunch
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="secondary"
                disabled={checkOut.isPending}
                onClick={() => checkOut.mutate()}
              >
                <LogOut className="mr-1 size-4" /> Log out
              </Button>
            </div>
          ) : (
            <span className="rounded border px-2 py-1 text-xs text-muted-foreground">
              Day complete
            </span>
          )}
        </div>
      </div>

      {breaks.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 border-t pt-3 text-[11px] text-muted-foreground">
          {breaks.map((b) => (
            <span key={b.id} className="rounded border px-2 py-1">
              {BREAK_LABEL[b.kind]} {istClock(b.started_at)}–
              {b.ended_at ? istClock(b.ended_at) : "running"} ·{" "}
              {formatMinutes(b.minutes ?? grossMinutes(b.started_at, nowIso))}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
