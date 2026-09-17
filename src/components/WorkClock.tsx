import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogIn, LogOut, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { meQuery } from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import {
  cappedWorkedMinutes,
  effectiveShift,
  formatMinutes,
  istClock,
  shiftSettingsQuery,
  shortTime,
  workSessionsQuery,
  DEFAULT_SHIFT,
} from "@/lib/worktime";

/** Daily login / logout clock for the signed-in employee. */
export function WorkClock() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const { data: me } = useQuery(meQuery);
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);
  const { data: sessions = [] } = useQuery(workSessionsQuery(today));
  const [, setTick] = useState(0);

  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;
  const session = sessions.find((s) => s.employee_id === employeeId) ?? null;
  const shift = effectiveShift(employee, settings);
  const isAlumni = employee?.offboarding_status === "settled_and_archived";

  // Keep the running timer fresh while checked in.
  useEffect(() => {
    if (!session || session.check_out_at) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [session?.id, session?.check_out_at]);

  const checkIn = useMutation({
    mutationFn: async () => {
      if (!employeeId) throw new Error("No employee record linked to your account.");
      const { error } = await supabase
        .from("work_sessions")
        .insert({ employee_id: employeeId, date: today, check_in_at: new Date().toISOString() });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
      toast.success("Logged in for today.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const checkOut = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("You have not logged in today.");
      const now = new Date().toISOString();
      const { error } = await supabase
        .from("work_sessions")
        .update({
          check_out_at: now,
          worked_minutes: cappedWorkedMinutes(session.check_in_at, now, settings.max_daily_hours),
          auto_checked_out: false,
        })
        .eq("id", session.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
      toast.success("Logged out. Your hours for today are saved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!employeeId || isAlumni) return null;

  const liveMinutes = session
    ? cappedWorkedMinutes(
        session.check_in_at,
        session.check_out_at ?? new Date().toISOString(),
        settings.max_daily_hours,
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
            {settings.max_daily_hours}h counted per day
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="text-lg font-semibold tabular-nums">{formatMinutes(liveMinutes)}</div>
            <div className="text-[11px] text-muted-foreground">
              {session
                ? `In ${istClock(session.check_in_at)}${
                    session.check_out_at
                      ? ` · Out ${istClock(session.check_out_at)}${session.auto_checked_out ? " (auto)" : ""}`
                      : " · still logged in"
                  }`
                : "Not logged in yet"}
            </div>
          </div>

          {!session ? (
            <Button size="sm" disabled={checkIn.isPending} onClick={() => checkIn.mutate()}>
              <LogIn className="mr-1 size-4" /> Log in
            </Button>
          ) : !session.check_out_at ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={checkOut.isPending}
              onClick={() => checkOut.mutate()}
            >
              <LogOut className="mr-1 size-4" /> Log out
            </Button>
          ) : (
            <span className="rounded border px-2 py-1 text-xs text-muted-foreground">
              Day complete
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
