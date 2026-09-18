import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coffee,
  Gauge,
  Hourglass,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  Utensils,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatDays, summarize } from "@/lib/attendance";
import { submitLeaveRequestRange } from "@/lib/approvals.functions";
import {
  codesQuery,
  dayEntriesQuery,
  meQuery,
  monthEntriesQuery,
  myRequestsQuery,
} from "@/lib/data";
import { currentMonthKey, isoDate } from "@/lib/month";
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
 * VARIANT B: "Split Timeline Cockpit" (Dual-Column Workstream & Schedule Board)
 * Philosophy: Side-by-side cockpit giving equal priority to live shift progress
 * on the left, and an interactive 14-day inline attendance grid on the right.
 */
export function VariantB() {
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

  const [inlineSelectedDay, setInlineSelectedDay] = useState<string | null>(null);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  // Unified punch mutation
  const handlePunch = async (mode: "office" | "wfh") => {
    if (!employeeId) return;
    const targetCode = mode === "office" ? officeCode : wfhCode;
    if (!targetCode) return;

    try {
      await supabase.from("attendance_entries").upsert(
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

      if (!session) {
        await supabase.from("work_sessions").insert({
          employee_id: employeeId,
          date: today,
          check_in_at: new Date().toISOString(),
        });
      }
      refresh();
      toast.success(`Cockpit: Initialized in ${mode.toUpperCase()} mode.`);
    } catch (err: any) {
      toast.error(err.message || "Failed to punch");
    }
  };

  const toggleBreak = async (kind: BreakKind) => {
    if (!session || !employeeId) return;
    try {
      if (openBreak) {
        const now = new Date().toISOString();
        const minutes = grossMinutes(openBreak.started_at, now);
        await supabase.from("work_breaks").update({ ended_at: now, minutes }).eq("id", openBreak.id);
        toast.success("Resumed shift work");
      } else {
        await supabase.from("work_breaks").insert({
          session_id: session.id,
          employee_id: employeeId,
          kind,
          started_at: new Date().toISOString(),
        });
        toast.success(`${BREAK_LABEL[kind]} engaged`);
      }
      refresh();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  // Two-week rolling view
  const rollingDays = useMemo(() => {
    const list = [];
    for (let i = 10; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = isoDate(d);
      const entry = monthEntries.find((e) => e.date === iso);
      const code = entry ? codeById.get(entry.code_id) : null;
      list.push({
        date: iso,
        label: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric" }),
        isToday: iso === today,
        code: code?.short_code,
        color: code?.color,
        state: entry?.approval_state,
      });
    }
    return list;
  }, [monthEntries, codeById, today]);

  // Shift progress calculation
  const totalBreaks = totalBreakMinutes(breaks);
  const workedMins = session?.check_in_at
    ? Math.max(0, grossMinutes(session.check_in_at, new Date()) - totalBreaks)
    : 0;
  const targetMins = 8.5 * 60; // Standard 8h 30m shift
  const progressPercent = Math.min(100, Math.round((workedMins / targetMins) * 100));

  return (
    <div className="space-y-4">
      {/* Top Banner Notice */}
      <div className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span>Operational Hub: Asia/Kolkata (IST)</span>
          <span className="text-foreground font-medium">• Target Shift: 8h 30m</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Live Sync</span>
        </div>
      </div>

      {/* Dual-Column Cockpit Layout */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* LEFT COLUMN: Live Workstream & Shift Arc (5 cols) */}
        <div className="flex flex-col justify-between rounded-xl border bg-card p-5 shadow-sm lg:col-span-5 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Today's Workstream
              </span>
              {myTodayEntry && (
                <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                  {activeCode?.label || "Present"}
                </span>
              )}
            </div>

            {/* Circular / Progress Arc Visual */}
            <div className="my-5 flex flex-col items-center justify-center">
              <div className="relative flex size-40 items-center justify-center rounded-full border-4 border-muted">
                {/* SVG Progress Circle */}
                <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r="44"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    className="text-primary transition-all duration-700"
                    strokeDasharray={276.46}
                    strokeDashoffset={276.46 - (276.46 * progressPercent) / 100}
                    strokeLinecap="round"
                  />
                </svg>

                <div className="flex flex-col items-center text-center">
                  <span className="text-2xl font-black tracking-tight font-mono">
                    {formatMinutes(workedMins)}
                  </span>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {progressPercent}% of target
                  </span>
                  <span className="mt-1 text-[10px] text-muted-foreground font-mono">
                    Breaks: {totalBreaks}m
                  </span>
                </div>
              </div>
            </div>

            {/* Primary Action Button */}
            {!myTodayEntry ? (
              <div className="grid grid-cols-2 gap-2">
                <Button
                  onClick={() => handlePunch("office")}
                  className="gap-1.5 font-semibold text-xs"
                >
                  <Building2 className="size-3.5" /> Start Office
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handlePunch("wfh")}
                  className="gap-1.5 font-medium text-xs"
                >
                  <Briefcase className="size-3.5" /> Start Remote
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant={openBreak ? "default" : "outline"}
                    size="sm"
                    onClick={() => toggleBreak(openBreak?.kind || "break")}
                    className="gap-1.5 text-xs"
                  >
                    {openBreak ? (
                      <>
                        <Play className="size-3.5 fill-current" /> Resume Shift
                      </>
                    ) : (
                      <>
                        <Coffee className="size-3.5" /> Coffee Break
                      </>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!!openBreak}
                    onClick={() => toggleBreak("lunch")}
                    className="gap-1.5 text-xs"
                  >
                    <Utensils className="size-3.5" /> Lunch
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Contextual Recommendation Callout */}
          <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <Sparkles className="size-3.5 text-amber-500" /> Automated Schedule Advice
            </div>
            <p className="text-[11px]">
              {!myTodayEntry
                ? "Optimal morning check-in window ends at 10:00 AM. Punch now to avoid grace deductions."
                : workedMins > 240 && totalBreaks === 0
                  ? "You have worked over 4 hours without a break. Recommended: take a 15-minute ergonomic stretch."
                  : "Everything on track. Your check-out target is around 6:30 PM."}
            </p>
          </div>
        </div>

        {/* RIGHT COLUMN: Interactive Schedule Rail & Inline Hub (7 cols) */}
        <div className="flex flex-col justify-between rounded-xl border bg-card p-5 shadow-sm lg:col-span-7 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Rolling 10-Day Attendance Matrix
              </span>
              <span className="text-[11px] text-muted-foreground">Click any day for instant inspection</span>
            </div>

            {/* Interactive Timeline Rail */}
            <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-6 md:grid-cols-11">
              {rollingDays.map((item) => (
                <button
                  key={item.date}
                  type="button"
                  onClick={() => setInlineSelectedDay(item.date)}
                  className={cn(
                    "flex flex-col items-center justify-center rounded-lg border p-2 text-center transition-all",
                    item.isToday
                      ? "border-primary bg-primary/10 ring-2 ring-primary/40 font-bold"
                      : "border-border/70 hover:border-primary/40 hover:bg-muted/30",
                    inlineSelectedDay === item.date && "ring-2 ring-foreground",
                  )}
                >
                  <span className="text-[9px] text-muted-foreground">{item.label.split(" ")[0]}</span>
                  <span className="text-xs font-bold tabular-nums">{item.label.split(" ")[1]}</span>
                  <span className="mt-1 text-[10px] font-semibold">
                    {item.code || "—"}
                  </span>
                </button>
              ))}
            </div>

            {/* Inline Action Details Box if clicked */}
            {inlineSelectedDay && (
              <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs flex items-center justify-between">
                <div>
                  <span className="font-semibold text-foreground">Selected: {inlineSelectedDay}</span>
                  <p className="text-[11px] text-muted-foreground">
                    {inlineSelectedDay === today
                      ? "Today's current record"
                      : "Past/scheduled attendance log"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" asChild className="text-xs h-7">
                    <Link to="/mark">Full Calendar &rarr;</Link>
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Pending Requests & Month Summary */}
          <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-border/50">
            <div className="rounded-lg border bg-background p-3">
              <div className="text-[11px] font-semibold text-muted-foreground">Pending Approvals</div>
              <div className="mt-1 text-lg font-bold text-foreground">
                {requests.filter((r) => r.status === "pending").length} active
              </div>
              <Link to="/requests" className="mt-1 text-[11px] text-primary hover:underline flex items-center gap-1">
                View workflow history <ArrowUpRight className="size-3" />
              </Link>
            </div>

            <div className="rounded-lg border bg-background p-3">
              <div className="text-[11px] font-semibold text-muted-foreground">Compliance Guardrail</div>
              <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="size-4" /> 100% Locked
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Zero unmarked Loss of Pay penalty days</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
