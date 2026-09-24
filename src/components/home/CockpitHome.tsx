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
  LogOut,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  Utensils,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";
import {
  countUnmarkedPastWorkingDays,
  formatDays,
  formatRollingDayCode,
  summarize,
} from "@/lib/attendance";
import { requestsAwaiting } from "@/lib/approval";
import {
  punchAttendance,
  submitLeaveRequestRange,
} from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  dayEntriesQuery,
  employeesQuery,
  meQuery,
  monthEntriesQuery,
  myRequestsQuery,
  scopedRequestsQuery,
} from "@/lib/data";
import { currentMonthKey, isoDate } from "@/lib/month";
import { getTodayInIst } from "@/lib/timezone";
import {
  BREAK_LABEL,
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  grossMinutes,
  istInstant,
  shiftSettingsQuery,
  shortTime,
  totalBreakMinutes,
  workBreaksQuery,
  myWorkSessionQuery,
  type BreakKind,
} from "@/lib/worktime";
import {
  checkOutWorkSession,
  endWorkBreak,
  startWorkBreak,
} from "@/lib/worktime.functions";
import { cn } from "@/lib/utils";

/**
 * CockpitHome: Finalized Split Timeline Cockpit
 * Features:
 * - 1-Click Unified Check-In (marks attendance & punches work clock in one tap)
 * - Live Shift Arc Gauge tracking real-time worked hours against standard 8.5h shift
 * - 1-Tap Quick Break / Lunch controls and End Workday punch-out
 * - Interactive 10-Day Rolling Attendance Matrix with instant day inspection
 * - Automated Schedule Advice heuristics
 */
export function CockpitHome() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const month = currentMonthKey();

  const { data: me, isError: meError } = useQuery(meQuery);
  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: todayEntries = [] } = useQuery(dayEntriesQuery(today));
  const { data: monthEntries = [] } = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId,
  });
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  const { data: session = null } = useQuery(
    myWorkSessionQuery(today, employeeId),
  );
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);

  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const isApprover = roles.some((r: string) =>
    ["hr_admin", "manager", "team_lead"].includes(r),
  );
  const { data: scopedRequests = [] } = useQuery({
    ...scopedRequestsQuery,
    enabled: isApprover,
  });
  const { data: chains = [] } = useQuery({
    ...chainsQuery,
    enabled: isApprover,
  });
  const { data: allEmployees = [] } = useQuery({
    ...employeesQuery,
    enabled: isApprover,
  });

  const waitingCount = useMemo(() => {
    if (!isApprover) return 0;
    return requestsAwaiting(scopedRequests, chains, roles, employeeId).length;
  }, [isApprover, scopedRequests, chains, roles, employeeId]);

  const unmarkedPastWorkingDays = useMemo(
    () =>
      countUnmarkedPastWorkingDays(
        month,
        monthEntries.map((e) => e.date),
        today,
      ),
    [month, monthEntries, today],
  );

  const myTodayEntry = todayEntries.find((e) => e.employee_id === employeeId);
  const { data: breaks = [] } = useQuery(
    workBreaksQuery(today, session ? [session.id] : []),
  );
  const openBreak = breaks.find((b) => !b.ended_at) ?? null;

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const officeCode = codes.find(
    (c) => c.short_code === "P" && !c.requires_approval,
  );
  const wfhCode = codes.find(
    (c) => c.short_code === "WFH" && !c.requires_approval,
  );
  const leaveCodes = codes.filter((c) => c.requires_approval && !c.archived);

  const activeCode = myTodayEntry ? codeById.get(myTodayEntry.code_id) : null;
  const shift = effectiveShift(employee, settings);
  const applyRange = useServerFn(submitLeaveRequestRange);
  const punch = useServerFn(punchAttendance);
  const startBreak = useServerFn(startWorkBreak);
  const endBreak = useServerFn(endWorkBreak);
  const checkOut = useServerFn(checkOutWorkSession);

  const [inlineSelectedDay, setInlineSelectedDay] = useState<string | null>(
    null,
  );

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  // Unified punch mutation
  const handlePunch = async (mode: "office" | "wfh") => {
    if (!employeeId) {
      toast.error("No employee profile found for your account.");
      return;
    }
    const targetCode = mode === "office" ? officeCode : wfhCode;
    if (!targetCode) {
      toast.error("Attendance code not configured");
      return;
    }

    try {
      await punch({ data: { codeId: targetCode.id, mode } });
      refresh();
      toast.success(
        mode === "office"
          ? "Checked in at Office & Shift Clock Started! 🎉"
          : "Checked in Remote / WFH & Shift Clock Started! 🏡",
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to check in");
    }
  };

  const toggleBreak = async (kind: BreakKind) => {
    if (!session || !employeeId) return;
    try {
      if (openBreak) {
        await endBreak();
        toast.success("Break ended. Resumed shift!");
      } else {
        await startBreak({ data: { kind } });
        toast.success(`${BREAK_LABEL[kind]} started. Take your time!`);
      }
      refresh();
    } catch (err: any) {
      toast.error(err.message || "Failed to update break");
    }
  };

  // End Day / Check Out
  const handleCheckOut = async () => {
    if (!session) return;
    try {
      await checkOut();
      refresh();
      toast.success("Day completed! Great job today. 🌅");
    } catch (err: any) {
      toast.error(err.message || "Failed to check out");
    }
  };

  // Two-week rolling view
  const rollingDays = useMemo(() => {
    const list = [];
    for (let i = 9; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = isoDate(d);
      const entry = monthEntries.find((e) => e.date === iso);
      const code = entry ? codeById.get(entry.code_id) : null;
      const displayCode = formatRollingDayCode(d, iso, today, code?.short_code);
      list.push({
        date: iso,
        label: d.toLocaleDateString("en-IN", {
          weekday: "short",
          day: "numeric",
        }),
        isToday: iso === today,
        code: displayCode,
        color: code?.color,
        state: entry?.approval_state,
      });
    }
    return list;
  }, [monthEntries, codeById, today]);

  // Shift progress calculation
  const totalBreaks = totalBreakMinutes(breaks);
  const isDone = Boolean(session?.check_out_at);
  const workedMins = session?.check_in_at
    ? isDone
      ? (session.worked_minutes ?? 0)
      : Math.max(0, grossMinutes(session.check_in_at, new Date()) - totalBreaks)
    : 0;
  const targetMins = useMemo(() => {
    const startDt = istInstant(today, shift.start);
    let endDt = istInstant(today, shift.end);
    if (endDt.getTime() <= startDt.getTime()) {
      endDt = new Date(endDt.getTime() + 24 * 60 * 60 * 1000);
    }
    return Math.max(1, grossMinutes(startDt, endDt));
  }, [shift, today]);

  const targetHours = Math.floor(targetMins / 60);
  const targetMinsRem = targetMins % 60;
  const targetLabel = `${targetHours}h${targetMinsRem > 0 ? ` ${targetMinsRem}m` : ""}`;

  const progressPercent = Math.min(
    100,
    Math.round((workedMins / targetMins) * 100),
  );

  if (meError) {
    return (
      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">
        Unable to load attendance data. Please refresh the page or try again
        later.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Banner Notice */}
      <div className="flex items-center justify-between rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span>Operational Hub: Asia/Kolkata (IST)</span>
          <span className="text-foreground font-medium">
            • Target Shift: {targetLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <ShiftStatusBadge active={Boolean(session?.check_in_at && !isDone)} />
        </div>
      </div>

      {/* Dual-Column Cockpit Layout */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* LEFT COLUMN: Live Workstream & Shift Arc (5 cols) */}
        <div className="flex flex-col justify-between rounded-md border bg-card p-5 shadow-xs lg:col-span-5 space-y-4">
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
              {/* allowed exception: circular dial */}
              <div className="relative flex size-44 items-center justify-center rounded-full border-4 border-muted">
                {/* SVG Progress Circle */}
                <svg
                  className="absolute inset-0 size-full -rotate-90"
                  viewBox="0 0 100 100"
                >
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
                    {progressPercent}% of shift target
                  </span>
                  <span className="mt-1 text-[11px] text-muted-foreground font-mono">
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
                  className="gap-1.5 font-semibold text-xs min-h-[44px] sm:min-h-0 sm:h-9"
                >
                  <Building2 className="size-3.5" /> Check In: Office
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handlePunch("wfh")}
                  className="gap-1.5 font-medium text-xs min-h-[44px] sm:min-h-0 sm:h-9"
                >
                  <Briefcase className="size-3.5" /> Remote (WFH)
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {!isDone ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant={openBreak ? "default" : "outline"}
                      size="sm"
                      onClick={() => toggleBreak(openBreak?.kind || "break")}
                      className="gap-1.5 text-xs flex-1 min-h-[44px] sm:min-h-0"
                    >
                      {openBreak ? (
                        <>
                          <Play className="size-3.5 fill-current" /> Resume
                          Shift
                        </>
                      ) : (
                        <>
                          <Coffee className="size-3.5" /> Break
                        </>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!openBreak}
                      onClick={() => toggleBreak("lunch")}
                      className="gap-1.5 text-xs flex-1 min-h-[44px] sm:min-h-0"
                    >
                      <Utensils className="size-3.5" /> Lunch
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleCheckOut}
                      className="gap-1.5 text-xs min-h-[44px] sm:min-h-0"
                    >
                      <LogOut className="size-3.5" /> End Day
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 p-2 text-center text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                    ✓ Day Concluded ({formatMinutes(workedMins)} logged)
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Contextual Recommendation Callout */}
          <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <Sparkles className="size-3.5 text-amber-500" /> Automated
              Schedule Advice
            </div>
            <p className="text-[11px]">
              {!myTodayEntry
                ? "Standard shift starts at 9:30 AM. Punch now to confirm presence and avoid un-marked deductions."
                : isDone
                  ? "Your work session has been logged and attendance finalized. Enjoy your evening!"
                  : workedMins > 240 && totalBreaks === 0
                    ? "You have worked over 4 hours without a break. Recommended: take a quick 15-minute stretch."
                    : "Everything on track. Your targeted check-out time is around 6:30 PM."}
            </p>
          </div>
        </div>

        {/* RIGHT COLUMN: Interactive Schedule Rail & Inline Hub (7 cols) */}
        <div className="flex flex-col justify-between rounded-md border bg-card p-5 shadow-xs lg:col-span-7 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Rolling 10-Day Attendance Matrix
              </span>
              <span className="text-[11px] text-muted-foreground">
                Click any day for instant status
              </span>
            </div>

            {/* Interactive Timeline Rail */}
            <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-5 md:grid-cols-10">
              {rollingDays.map((item) => (
                <button
                  key={item.date}
                  type="button"
                  onClick={() => setInlineSelectedDay(item.date)}
                  className={cn(
                    "flex flex-col items-center justify-center rounded-md border p-2 text-center transition-all min-h-[44px] min-w-[44px]",
                    item.isToday
                      ? "border-primary bg-primary/10 ring-2 ring-primary/40 font-bold"
                      : "border-border/70 hover:border-primary/40 hover:bg-muted/30",
                    inlineSelectedDay === item.date && "ring-2 ring-foreground",
                  )}
                >
                  <span className="text-[11px] text-muted-foreground">
                    {item.label.split(" ")[0]}
                  </span>
                  <span className="text-xs font-bold tabular-nums">
                    {item.label.split(" ")[1]}
                  </span>
                  <span className="mt-1 text-[11px] font-semibold">
                    {item.code || "—"}
                  </span>
                </button>
              ))}
            </div>

            {/* Inline Action Details Box if clicked */}
            {inlineSelectedDay && (
              <div className="mt-3 rounded-md border border-primary/20 bg-primary/5 p-3 text-xs flex items-center justify-between">
                <div>
                  <span className="font-semibold text-foreground">
                    Date Selected: {inlineSelectedDay}
                  </span>
                  <p className="text-[11px] text-muted-foreground">
                    {inlineSelectedDay === today
                      ? "Today's live attendance record"
                      : "Past/scheduled attendance log"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    asChild
                    className="text-xs h-7"
                  >
                    <Link to="/mark">Full Calendar &rarr;</Link>
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Pending Requests & Month Summary */}
          <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-border/50">
            <div className="rounded-md border bg-background p-3">
              <div className="text-[11px] font-semibold text-muted-foreground">
                My Open Requests
              </div>
              <div className="mt-1 text-lg font-bold text-foreground">
                {requests.filter((r) => r.status === "pending").length} active
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                <Link
                  to="/requests"
                  className="text-primary hover:underline flex items-center gap-1"
                >
                  View workflow history <ArrowUpRight className="size-3" />
                </Link>
                {waitingCount > 0 && (
                  <Link
                    to="/approvals"
                    className="font-medium text-amber-800 dark:text-amber-400 hover:underline"
                  >
                    {waitingCount} waiting for you
                  </Link>
                )}
              </div>
            </div>

            <div className="rounded-md border bg-background p-3">
              <div className="text-[11px] font-semibold text-muted-foreground">
                Compliance Guardrail
              </div>
              {unmarkedPastWorkingDays === 0 ? (
                <>
                  <div className="mt-1 text-lg font-bold text-emerald-800 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="size-4" /> 100% Up to Date
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Zero un-marked Loss of Pay days
                  </p>
                </>
              ) : (
                <>
                  <div className="mt-1 text-lg font-bold text-amber-800 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="size-4" />{" "}
                    {unmarkedPastWorkingDays} Unmarked Day
                    {unmarkedPastWorkingDays === 1 ? "" : "s"}
                  </div>
                  <p className="mt-1 text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    {unmarkedPastWorkingDays} past working day
                    {unmarkedPastWorkingDays === 1 ? "" : "s"} missing
                    attendance. Contact lead.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
