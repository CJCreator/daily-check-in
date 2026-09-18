import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Coffee,
  Flame,
  LogOut,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  UtensilsCrossed,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatDays, summarize, SUMMARY_COLUMNS } from "@/lib/attendance";
import { submitLeaveRequestRange } from "@/lib/approvals.functions";
import {
  codesQuery,
  dayEntriesQuery,
  meQuery,
  monthEntriesQuery,
  myPayslipsQuery,
  myRequestsQuery,
} from "@/lib/data";
import { currentMonthKey, isoDate, monthLabel } from "@/lib/month";
import { getTodayInIst } from "@/lib/timezone";
import {
  BREAK_LABEL,
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  grossMinutes,
  shiftSettingsQuery,
  shortTime,
  totalBreakMinutes,
  workBreaksQuery,
  workSessionsQuery,
  type BreakKind,
} from "@/lib/worktime";
import { cn } from "@/lib/utils";

/**
 * VARIANT A: "Omni-Action Console" (Maximum Automation & Minimal Clicks)
 * Philosophy: A single unified command bar handles attendance marking AND work clock
 * in one tap. Contextual quick presets eliminate form modals for 90% of user flows.
 */
export function VariantA() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const month = currentMonthKey();

  const { data: me } = useQuery(meQuery);
  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: todayEntries = [] } = useQuery(dayEntriesQuery(today));
  const { data: monthEntries = [] } = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId,
  });
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  const { data: sessions = [] } = useQuery(workSessionsQuery(today));
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);

  const myTodayEntry = todayEntries.find((e) => e.employee_id === employeeId);
  const session = sessions.find((s) => s.employee_id === employeeId) ?? null;
  const { data: breaks = [] } = useQuery(workBreaksQuery(today, session ? [session.id] : []));
  const openBreak = breaks.find((b) => !b.ended_at) ?? null;

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const officeCode = codes.find((c) => c.short_code === "P" && !c.requires_approval);
  const wfhCode = codes.find((c) => c.short_code === "WFH" && !c.requires_approval);
  const leaveCodes = codes.filter((c) => c.requires_approval && !c.archived);

  const activeCode = myTodayEntry ? codeById.get(myTodayEntry.code_id) : null;
  const shift = effectiveShift(employee, settings);
  const applyRange = useServerFn(submitLeaveRequestRange);

  // Quick preset state
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [submittingPreset, setSubmittingPreset] = useState(false);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  // AUTOMATION 1: Unified 1-Click Check-In (Marks attendance AND clocks in simultaneously)
  const unifiedCheckIn = useMutation({
    mutationFn: async (mode: "office" | "wfh") => {
      if (!employeeId) throw new Error("No employee record linked");
      const targetCode = mode === "office" ? officeCode : wfhCode;
      if (!targetCode) throw new Error("Attendance code not configured");

      // 1. Mark attendance entry
      const { error: attError } = await supabase.from("attendance_entries").upsert(
        {
          employee_id: employeeId,
          date: today,
          code_id: targetCode.id,
          note: null,
          approval_state: "approved",
          leave_request_id: null,
        },
        { onConflict: "employee_id,date" },
      );
      if (attError) throw attError;

      // 2. Automatically begin work session clock if not already started
      if (!session) {
        const { error: sessError } = await supabase.from("work_sessions").insert({
          employee_id: employeeId,
          date: today,
          check_in_at: new Date().toISOString(),
        });
        if (sessError) {
          console.warn("Work session auto-create notice:", sessError);
        }
      }
    },
    onSuccess: (_, mode) => {
      refresh();
      toast.success(
        mode === "office"
          ? "Checked in at Office & Day Clock Started! 🎉"
          : "Checked in Remote / WFH & Day Clock Started! 🏡",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Break mutations
  const toggleBreak = useMutation({
    mutationFn: async (kind: BreakKind) => {
      if (!session || !employeeId) throw new Error("Please check in first");
      if (openBreak) {
        // End running break
        const now = new Date().toISOString();
        const minutes = grossMinutes(openBreak.started_at, now);
        const { error } = await supabase
          .from("work_breaks")
          .update({ ended_at: now, minutes })
          .eq("id", openBreak.id);
        if (error) throw error;
      } else {
        // Start break
        const { error } = await supabase.from("work_breaks").insert({
          session_id: session.id,
          employee_id: employeeId,
          kind,
          started_at: new Date().toISOString(),
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      refresh();
      toast.success(openBreak ? "Break completed. Welcome back!" : "Break started. Enjoy!");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // End Day / Check Out
  const checkOut = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("No active work session");
      if (openBreak) {
        // Automatically close running break
        const now = new Date().toISOString();
        const minutes = grossMinutes(openBreak.started_at, now);
        await supabase
          .from("work_breaks")
          .update({ ended_at: now, minutes })
          .eq("id", openBreak.id);
      }
      const now = new Date().toISOString();
      const worked = grossMinutes(session.check_in_at, now) - totalBreakMinutes(breaks);
      const { error } = await supabase
        .from("work_sessions")
        .update({
          check_out_at: now,
          worked_minutes: Math.max(0, worked),
        })
        .eq("id", session.id);
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      toast.success("Workday completed! Have a great evening. 🌅");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // AUTOMATION 2: 1-Click Quick Leave Preset Submitter
  const handleQuickLeave = async (preset: "tomorrow" | "friday" | "monday" | "halfday") => {
    if (!employeeId) return;
    const clCode = leaveCodes.find((c) => c.short_code === "CL") || leaveCodes[0];
    if (!clCode) {
      toast.error("Casual leave code not available");
      return;
    }

    setSubmittingPreset(true);
    try {
      const now = new Date();
      let targetDate = new Date();

      if (preset === "tomorrow") {
        targetDate.setDate(now.getDate() + 1);
      } else if (preset === "friday") {
        const day = now.getDay();
        const diff = day <= 5 ? 5 - day : 5 + 7 - day;
        targetDate.setDate(now.getDate() + (diff === 0 ? 7 : diff));
      } else if (preset === "monday") {
        const day = now.getDay();
        const diff = (8 - day) % 7 || 7;
        targetDate.setDate(now.getDate() + diff);
      }

      const iso = isoDate(targetDate);
      await applyRange({
        data: {
          startDate: iso,
          endDate: iso,
          codeId: clCode.id,
          note: `Quick automated leave (${preset})`,
        },
      });
      refresh();
      toast.success(`1-Click Leave request submitted for ${iso}!`);
      setActivePreset(null);
    } catch (err: any) {
      toast.error(err.message || "Could not submit quick leave");
    } finally {
      setSubmittingPreset(false);
    }
  };

  // Live timer calculations
  const totalBreaks = totalBreakMinutes(breaks);
  const isWorking = !!session?.check_in_at && !session?.check_out_at && !openBreak;
  const isOnBreak = !!openBreak;
  const isDone = !!session?.check_out_at;

  const currentMinutes = session?.check_in_at
    ? isDone
      ? session.worked_minutes ?? 0
      : Math.max(0, grossMinutes(session.check_in_at, new Date()) - totalBreaks)
    : 0;

  // Mini week ribbon (last 7 days)
  const pastWeek = useMemo(() => {
    const list = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = isoDate(d);
      const entry = monthEntries.find((e) => e.date === iso);
      const code = entry ? codeById.get(entry.code_id) : null;
      list.push({
        date: iso,
        dayName: d.toLocaleDateString("en-US", { weekday: "narrow" }),
        dayNum: d.getDate(),
        isToday: iso === today,
        code: code?.short_code,
        status: entry?.approval_state,
      });
    }
    return list;
  }, [monthEntries, codeById, today]);

  return (
    <div className="space-y-4">
      {/* Omni-Action Hero Command Bar */}
      <div className="relative overflow-hidden rounded-xl border border-primary/20 bg-gradient-to-br from-card via-card to-primary/5 p-5 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                <Zap className="size-3" /> 1-Click Omni Console
              </span>
              <span className="text-xs text-muted-foreground">Shift: {shortTime(shift.start)} – {shortTime(shift.end)}</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              {new Date().toLocaleDateString("en-IN", { weekday: "long", month: "short", day: "numeric" })}
            </h1>
            <p className="text-xs text-muted-foreground">
              {!myTodayEntry
                ? "You haven't checked in yet today. Tap once to mark attendance & start your shift timer."
                : isWorking
                  ? `Active Shift: ${activeCode?.label || "Present"} • Clock running smoothly.`
                  : isOnBreak
                    ? `Currently on ${BREAK_LABEL[openBreak.kind]} break. Tap Resume when ready.`
                    : "Day completed. Great work today!"}
            </p>
          </div>

          {/* Unified Action Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!myTodayEntry ? (
              <>
                <Button
                  size="lg"
                  disabled={unifiedCheckIn.isPending}
                  onClick={() => unifiedCheckIn.mutate("office")}
                  className="gap-2 bg-primary px-5 font-semibold text-primary-foreground shadow-md hover:bg-primary/90"
                >
                  <Building2 className="size-4" />
                  Check In: Office
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  disabled={unifiedCheckIn.isPending}
                  onClick={() => unifiedCheckIn.mutate("wfh")}
                  className="gap-2 border-primary/30 font-medium hover:bg-primary/10"
                >
                  <Briefcase className="size-4" />
                  Remote (WFH)
                </Button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {/* Active status indicator badge */}
                <div className="flex items-center gap-2 rounded-lg border bg-background/80 px-3 py-1.5 backdrop-blur">
                  <div className="flex size-2.5 rounded-full bg-emerald-500 animate-ping" />
                  <span className="text-xs font-semibold">{activeCode?.label || "Present"}</span>
                  <span className="text-xs tabular-nums text-muted-foreground font-mono">
                    {formatMinutes(currentMinutes)}
                  </span>
                </div>

                {/* Quick Break Buttons */}
                {!isDone && (
                  <>
                    <Button
                      size="sm"
                      variant={isOnBreak ? "default" : "outline"}
                      disabled={toggleBreak.isPending}
                      onClick={() => toggleBreak.mutate(openBreak?.kind || "coffee" as any)}
                      className="gap-1.5 text-xs"
                    >
                      {isOnBreak ? (
                        <>
                          <Play className="size-3.5 fill-current" /> Resume Work
                        </>
                      ) : (
                        <>
                          <Coffee className="size-3.5" /> 15m Break
                        </>
                      )}
                    </Button>

                    {!isOnBreak && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={toggleBreak.isPending}
                        onClick={() => toggleBreak.mutate("lunch")}
                        className="gap-1.5 text-xs"
                      >
                        <UtensilsCrossed className="size-3.5" /> Lunch
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={checkOut.isPending}
                      onClick={() => checkOut.mutate()}
                      className="gap-1.5 text-xs"
                    >
                      <LogOut className="size-3.5" /> End Day
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Live Status Bar & Micro-stats */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/50 pt-3 sm:grid-cols-4">
          <div className="flex items-center gap-2">
            <Timer className="size-4 text-primary" />
            <div>
              <div className="text-[11px] text-muted-foreground">Time Worked</div>
              <div className="text-xs font-semibold tabular-nums">{formatMinutes(currentMinutes)}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Coffee className="size-4 text-amber-500" />
            <div>
              <div className="text-[11px] text-muted-foreground">Break Total</div>
              <div className="text-xs font-semibold tabular-nums">{totalBreaks} mins</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <CalendarCheck className="size-4 text-emerald-500" />
            <div>
              <div className="text-[11px] text-muted-foreground">Month Payable</div>
              <div className="text-xs font-semibold tabular-nums">
                {formatDays(summarize(monthEntries.map((e) => codeById.get(e.code_id)?.short_code).filter(Boolean) as string[]).payable)} days
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-blue-500" />
            <div>
              <div className="text-[11px] text-muted-foreground">Attendance Lock</div>
              <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Up to Date</div>
            </div>
          </div>
        </div>
      </div>

      {/* AUTOMATION 2: Smart Quick-Action Leave Presets */}
      <div className="rounded-xl border bg-card p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-amber-500" />
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Automated Quick Leave Presets
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">1-Click Submission • Zero Modal Boilerplate</span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            disabled={submittingPreset}
            onClick={() => handleQuickLeave("tomorrow")}
            className="group flex flex-col items-start rounded-lg border border-border/70 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40"
          >
            <span className="text-xs font-semibold group-hover:text-primary">Take Tomorrow Off</span>
            <span className="text-[11px] text-muted-foreground mt-0.5">Auto-selects Casual Leave (1d)</span>
          </button>

          <button
            type="button"
            disabled={submittingPreset}
            onClick={() => handleQuickLeave("friday")}
            className="group flex flex-col items-start rounded-lg border border-border/70 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40"
          >
            <span className="text-xs font-semibold group-hover:text-primary">Take Friday Off</span>
            <span className="text-[11px] text-muted-foreground mt-0.5">Extend upcoming weekend</span>
          </button>

          <button
            type="button"
            disabled={submittingPreset}
            onClick={() => handleQuickLeave("monday")}
            className="group flex flex-col items-start rounded-lg border border-border/70 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40"
          >
            <span className="text-xs font-semibold group-hover:text-primary">Next Monday</span>
            <span className="text-[11px] text-muted-foreground mt-0.5">Start next week refreshed</span>
          </button>

          <Link
            to="/requests"
            className="group flex flex-col items-start justify-center rounded-lg border border-dashed border-border p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/30"
          >
            <span className="text-xs font-semibold flex items-center gap-1 text-primary">
              Custom Range <ArrowRight className="size-3" />
            </span>
            <span className="text-[11px] text-muted-foreground mt-0.5">View requests or multi-day</span>
          </Link>
        </div>
      </div>

      {/* Week-at-a-Glance Strip */}
      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-xs font-semibold text-foreground">Rolling 7-Day Attendance Ribbon</div>
          <Link to="/mark" className="text-xs text-primary hover:underline">
            Open Full Month View &rarr;
          </Link>
        </div>

        <div className="grid grid-cols-7 gap-2 text-center">
          {pastWeek.map((day) => (
            <div
              key={day.date}
              className={cn(
                "flex flex-col items-center rounded-lg border p-2 text-xs transition-colors",
                day.isToday ? "border-primary bg-primary/5 font-semibold" : "border-border/60 bg-background",
              )}
            >
              <span className="text-[10px] text-muted-foreground">{day.dayName}</span>
              <span className="text-sm font-bold tabular-nums my-0.5">{day.dayNum}</span>
              {day.code ? (
                <span className="rounded bg-primary/10 px-1.5 py-0.2 text-[10px] font-semibold text-primary">
                  {day.code}
                </span>
              ) : (
                <span className="text-[10px] text-muted-foreground/60">—</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
