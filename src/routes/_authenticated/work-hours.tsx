import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { employeesQuery, meQuery, teamsQuery } from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import {
  cappedWorkedMinutes,
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  istClock,
  shiftSettingsQuery,
  shortTime,
  totalBreakMinutes,
  workBreaksQuery,
  workSessionsQuery,
  type WorkBreak,
} from "@/lib/worktime";

export const Route = createFileRoute("/_authenticated/work-hours")({
  head: () => ({
    meta: [
      { title: "Work Hours — Attendance Tracker" },
      {
        name: "description",
        content: "Track daily login and logout times and working hours for every employee.",
      },
      { property: "og:title", content: "Work Hours" },
      { property: "og:description", content: "Daily login, logout and working-hour tracking." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: WorkHoursPage,
});

function WorkHoursPage() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(getTodayInIst());

  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);
  const { data: sessions = [] } = useQuery(workSessionsQuery(date));
  const { data: breaks = [] } = useQuery(workBreaksQuery(date, sessions.map((s) => s.id)));

  const isHr = me?.roles.includes("hr_admin") ?? false;
  const teamById = new Map(teams.map((t) => [t.id, t.name]));
  const sessionByEmployee = new Map(sessions.map((s) => [s.employee_id, s]));
  const breaksBySession = new Map<string, WorkBreak[]>();
  for (const b of breaks) {
    breaksBySession.set(b.session_id, [...(breaksBySession.get(b.session_id) ?? []), b]);
  }

  const people = employees
    .filter((e) => e.active && e.offboarding_status !== "settled_and_archived")
    .sort((a, b) => a.name.localeCompare(b.name));

  const [orgStart, setOrgStart] = useState<string | null>(null);
  const [orgEnd, setOrgEnd] = useState<string | null>(null);
  const [maxHours, setMaxHours] = useState<string | null>(null);

  const saveSettings = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("work_shift_settings")
        .update({
          start_time: shortTime(orgStart ?? settings.start_time),
          end_time: shortTime(orgEnd ?? settings.end_time),
          max_daily_hours: Number(maxHours ?? settings.max_daily_hours),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-shift-settings"] });
      toast.success("Standard timings updated.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveEmployeeShift = useMutation({
    mutationFn: async (input: { id: string; start: string; end: string }) => {
      const { error } = await supabase
        .from("employees")
        .update({
          shift_start_time: input.start ? input.start : null,
          shift_end_time: input.end ? input.end : null,
        })
        .eq("id", input.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast.success("Personal timings updated.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const totalMinutes = people.reduce((sum, p) => {
    const s = sessionByEmployee.get(p.id);
    return sum + (s?.worked_minutes ?? 0);
  }, 0);

  return (
    <AppShell title="Work Hours" wide>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="wh-date" className="text-xs">
            Date
          </Label>
          <Input
            id="wh-date"
            type="date"
            value={date}
            max={getTodayInIst()}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 w-40"
          />
        </div>
        <div className="text-xs text-muted-foreground">
          {sessionByEmployee.size} of {people.length} logged in · {formatMinutes(totalMinutes)} total
          recorded
        </div>
      </div>

      {isHr && (
        <div className="mb-5 rounded-lg border bg-card p-4">
          <div className="mb-3 text-sm font-semibold">Standard timings</div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label className="text-xs">Start</Label>
              <Input
                type="time"
                className="h-8 w-32"
                value={shortTime(orgStart ?? settings.start_time)}
                onChange={(e) => setOrgStart(e.target.value)}
              />
            </div>
            <div>
              <Label className="text-xs">End</Label>
              <Input
                type="time"
                className="h-8 w-32"
                value={shortTime(orgEnd ?? settings.end_time)}
                onChange={(e) => setOrgEnd(e.target.value)}
              />
            </div>
            <div>
              <Label className="text-xs">Max hours counted / day</Label>
              <Input
                type="number"
                step="0.5"
                min="1"
                max="24"
                className="h-8 w-32"
                value={maxHours ?? String(settings.max_daily_hours)}
                onChange={(e) => setMaxHours(e.target.value)}
              />
            </div>
            <Button size="sm" disabled={saveSettings.isPending} onClick={() => saveSettings.mutate()}>
              Save
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Anyone without personal timings below follows these. Reminders go out{" "}
            {settings.checkin_grace_minutes} minutes after the start, and anyone still logged in{" "}
            {settings.checkout_grace_minutes} minutes after the end is logged out automatically at
            the standard end time.
          </p>
        </div>
      )}

      <div className="overflow-auto rounded-lg border">
        <table className="w-full border-collapse text-xs">
          <thead className="bg-muted/50">
            <tr className="text-left">
              <th className="px-3 py-2 font-medium">Employee</th>
              <th className="px-3 py-2 font-medium">Team</th>
              <th className="px-3 py-2 font-medium">Shift</th>
              <th className="px-3 py-2 font-medium">Logged in</th>
              <th className="px-3 py-2 font-medium">Logged out</th>
              <th className="px-3 py-2 text-right font-medium">Break / lunch</th>
              <th className="px-3 py-2 text-right font-medium">Hours worked</th>
              {isHr && <th className="px-3 py-2 font-medium">Personal timings</th>}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const s = sessionByEmployee.get(p.id);
              const shift = effectiveShift(p, settings);
              const rowBreaks = s ? (breaksBySession.get(s.id) ?? []) : [];
              const endRef = s?.check_out_at ?? new Date().toISOString();
              const breakMinutes = s ? totalBreakMinutes(rowBreaks, endRef) : 0;
              const netMinutes = s
                ? (s.worked_minutes ??
                  cappedWorkedMinutes(s.check_in_at, endRef, settings.max_daily_hours, breakMinutes))
                : 0;
              return (
                <tr key={p.id} className="border-t hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{p.name}</td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {p.team_id ? (teamById.get(p.team_id) ?? "—") : "No team"}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {shortTime(shift.start)}–{shortTime(shift.end)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{s ? istClock(s.check_in_at) : "—"}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {s?.check_out_at ? (
                      <>
                        {istClock(s.check_out_at)}
                        {s.auto_checked_out && (
                          <span className="ml-1 rounded border px-1 text-[10px] text-muted-foreground">
                            auto
                          </span>
                        )}
                      </>
                    ) : s ? (
                      <span className="text-muted-foreground">still in</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                    {breakMinutes > 0 ? formatMinutes(breakMinutes) : "—"}
                    {rowBreaks.length > 0 && (
                      <span className="ml-1 text-[10px]">({rowBreaks.length})</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatMinutes(netMinutes)}
                  </td>
                  {isHr && (
                    <td className="px-3 py-2">
                      <EmployeeShiftEditor
                        start={p.shift_start_time ?? ""}
                        end={p.shift_end_time ?? ""}
                        onSave={(start, end) => saveEmployeeShift.mutate({ id: p.id, start, end })}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {people.length === 0 && (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No employees in your scope.
          </div>
        )}
      </div>
    </AppShell>
  );
}

function EmployeeShiftEditor({
  start,
  end,
  onSave,
}: {
  start: string;
  end: string;
  onSave: (start: string, end: string) => void;
}) {
  const [s, setS] = useState(shortTime(start) === "—" ? "" : shortTime(start));
  const [e, setE] = useState(shortTime(end) === "—" ? "" : shortTime(end));
  const dirty = s !== (shortTime(start) === "—" ? "" : shortTime(start)) ||
    e !== (shortTime(end) === "—" ? "" : shortTime(end));

  return (
    <div className="flex items-center gap-1">
      <Input type="time" className="h-7 w-28" value={s} onChange={(ev) => setS(ev.target.value)} />
      <Input type="time" className="h-7 w-28" value={e} onChange={(ev) => setE(ev.target.value)} />
      <Button size="sm" variant="ghost" disabled={!dirty} onClick={() => onSave(s, e)}>
        Save
      </Button>
    </div>
  );
}
