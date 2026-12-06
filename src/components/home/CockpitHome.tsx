import { formatWeekdayDayIst } from "@/lib/format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  Briefcase,
  Building2,
  Coffee,
  Hourglass,
  LogOut,
  Play,
  Utensils,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import {
  isOffline,
  NO_INTERNET_MESSAGE,
} from "@/components/ui/responsive-list";
import { ShiftStatusBadge } from "@/components/ui/shift-status-badge";
import {
  countUnmarkedPastWorkingDays,
  formatRollingDayCode,
  type AttendanceSlot,
} from "@/lib/attendance";
import { cn } from "@/lib/utils";
import { requestsAwaiting } from "@/lib/approval";
import { punchAttendance } from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  meQuery,
  monthEntriesQuery,
  myRequestsQuery,
  ownCompOffCreditsQuery,
  ownLeaveBalancesQuery,
  scopedRequestsQuery,
} from "@/lib/data";
import { currentMonthKey } from "@/lib/month";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  BREAK_LABEL,
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  grossMinutes,
  istInstant,
  shiftSettingsQuery,
  shortTime,
  workBreaksQuery,
  myWorkSessionsQuery,
  type BreakKind,
} from "@/lib/worktime";
import {
  checkOutWorkSession,
  endWorkBreak,
  startWorkBreak,
} from "@/lib/worktime.functions";
import { deriveDailyWorkSessions } from "@/lib/home-bootstrap";
import { holdsAtLeast } from "@/lib/permissions";
import { weekOffTest } from "@/lib/week-off";
import { weekOffRulesQuery } from "@/lib/week-off.functions";
import { requestRegularization } from "@/lib/regularization.functions";
import { CorrectionDialog } from "@/features/attendance/CorrectionDialog";
import { LeaveCollisionDialog } from "@/features/home/LeaveCollisionDialog";
import { ScheduleRail } from "@/features/home/ScheduleRail";

function SlotSelector({
  selected,
  onSelect,
}: {
  selected: AttendanceSlot;
  onSelect: (slot: AttendanceSlot) => void;
}) {
  return (
    <div
      data-testid="slot-selector"
      className="flex items-center justify-between gap-1 rounded-md border border-border/80 bg-muted/40 p-1"
    >
      <button
        type="button"
        data-testid="slot-btn-full-day"
        onClick={() => onSelect("full_day")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "full_day"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        Full Day
      </button>
      <button
        type="button"
        data-testid="slot-btn-first-half"
        onClick={() => onSelect("first_half")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "first_half"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        1st Half
      </button>
      <button
        type="button"
        data-testid="slot-btn-second-half"
        onClick={() => onSelect("second_half")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "second_half"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        2nd Half
      </button>
    </div>
  );
}

/**
 * CockpitHome: Canonical 1-action Start Day flow with split-shift support,
 * leave-collision guard, WFH approval awareness, and auto-checkout notification.
 */
export function CockpitHome() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const month = currentMonthKey();

  const {
    data: me,
    isError: meError,
    isPending: meIsPending,
  } = useQuery(meQuery);
  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: weekOffRules } = useQuery(weekOffRulesQuery);
  const employeeTeamId = employee?.team_id ?? null;
  const isWeekOffDay = useMemo(
    () => weekOffTest({ team_id: employeeTeamId }, weekOffRules ?? []),
    [employeeTeamId, weekOffRules],
  );
  // Scoped strictly to the viewer's month entries — never queries all employees for today
  const monthEntriesResult = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId,
  });
  const monthEntries = useMemo(
    () => monthEntriesResult.data ?? [],
    [monthEntriesResult.data],
  );
  // Disabled until the employee is known: idle is not "loading", but the employee lookup still is.
  const entriesQuery = {
    ...monthEntriesResult,
    isPending:
      meIsPending ||
      (monthEntriesResult.isPending &&
        monthEntriesResult.fetchStatus !== "idle"),
  };
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  // Viewer's own balances only: the org-wide query would expose every employee's chips to HR.
  const { data: balances = [] } = useQuery({
    ...ownLeaveBalancesQuery(employeeId),
    enabled: !!employeeId,
  });
  const { data: compOffCredits = [] } = useQuery({
    ...ownCompOffCreditsQuery(employeeId),
    enabled: !!employeeId,
  });
  // Split shifts: query all sessions for today
  const { data: todaySessions = [] } = useQuery(
    myWorkSessionsQuery(today, employeeId),
  );
  // Yesterday's sessions for auto-checkout anomaly detection (F-05 / E-03)
  const yesterday = useMemo(() => addDaysIso(today, -1), [today]);
  const { data: yesterdaySessions = [] } = useQuery({
    ...myWorkSessionsQuery(yesterday, employeeId),
    enabled: !!employeeId,
  });

  const yesterdayHasAutoCheckout = useMemo(
    () => yesterdaySessions.some((s) => s.auto_checked_out),
    [yesterdaySessions],
  );

  const yesterdayCorrectionPending = useMemo(() => {
    return requests.some(
      (r) =>
        r.date === yesterday &&
        (r.status === "pending" || r.status === "approved") &&
        (r.request_kind === "regularization" ||
          !r.request_kind ||
          (r.request_kind as string) === "correction"),
    );
  }, [requests, yesterday]);

  const showYesterdayAnomalyBanner =
    yesterdayHasAutoCheckout && !yesterdayCorrectionPending;
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);

  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const isApprover = holdsAtLeast(roles, "request.approve", "team");
  const { data: scopedRequests = [] } = useQuery({
    ...scopedRequestsQuery,
    enabled: isApprover,
  });
  const { data: chains = [] } = useQuery({
    ...chainsQuery,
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
        isWeekOffDay,
      ),
    [month, monthEntries, today, isWeekOffDay],
  );

  // Entries for today (supports slot-based half days)
  const todayEntries = useMemo(
    () => monthEntries.filter((e) => e.date === today),
    [monthEntries, today],
  );
  // Individual attendance entry for today
  const myTodayEntry = useMemo(() => todayEntries[0] ?? null, [todayEntries]);

  const [selectedSlot, setSelectedSlot] = useState<AttendanceSlot>("full_day");

  // Intelligent default: check today's entries from monthEntries
  useEffect(() => {
    const hasFirst = todayEntries.some((e) => e.slot === "first_half");
    const hasSecond = todayEntries.some((e) => e.slot === "second_half");
    if (hasFirst && !hasSecond) {
      setSelectedSlot("second_half");
    } else if (hasSecond && !hasFirst) {
      setSelectedSlot("first_half");
    } else {
      setSelectedSlot("full_day");
    }
  }, [todayEntries]);

  const sessionIds = useMemo(
    () => todaySessions.map((s) => s.id),
    [todaySessions],
  );
  const { data: breaks = [] } = useQuery(workBreaksQuery(today, sessionIds));

  // Multi-session daily work derivation (split shifts + auto-checkout)
  const dailyWork = useMemo(
    () =>
      deriveDailyWorkSessions(todaySessions, breaks, settings.max_daily_hours),
    [todaySessions, breaks, settings.max_daily_hours],
  );

  const activeSession = dailyWork.activeSession;
  const isSessionOpen = dailyWork.isOpen;
  const workedMins = dailyWork.netMinutes;
  const totalBreaks = dailyWork.breakMinutes;
  const hasAutoCheckedOut = dailyWork.hasAutoCheckedOut;

  // Active open break on currently open session
  const openBreak =
    breaks.find(
      (b) => activeSession && b.session_id === activeSession.id && !b.ended_at,
    ) ?? null;

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const officeCode = codes.find(
    (c) => c.short_code === "P" && !c.requires_approval,
  );
  const wfhCode = codes.find((c) => c.short_code === "WFH");

  const activeCode = myTodayEntry ? codeById.get(myTodayEntry.code_id) : null;
  const isWfhPending =
    myTodayEntry?.approval_state === "applied" ||
    (activeCode?.requires_approval && activeCode?.short_code === "WFH");

  const shift = effectiveShift(employee, settings);
  const punch = useServerFn(punchAttendance);
  const startBreak = useServerFn(startWorkBreak);
  const endBreak = useServerFn(endWorkBreak);
  const checkOut = useServerFn(checkOutWorkSession);

  const [leaveCollisionOpen, setLeaveCollisionOpen] = useState(false);
  const [pendingPunchMode, setPendingPunchMode] = useState<
    "office" | "wfh" | null
  >(null);

  // Attendance regularization state for yesterday's auto-checkout anomaly (F-05 / E-03)
  const [regularizationDay, setRegularizationDay] = useState<string | null>(
    null,
  );
  const [regularizationCode, setRegularizationCode] = useState("");
  const [regularizationReason, setRegularizationReason] = useState("");

  const requestRegularizationFn = useServerFn(requestRegularization);

  const regularizationMutation = useMutation({
    mutationFn: async (input: {
      date: string;
      codeId: string;
      reason: string;
    }) => requestRegularizationFn({ data: input }),
    onSuccess: () => {
      toast.success(
        "Regularization requested. The day stays unmarked until your approver decides.",
      );
      setRegularizationDay(null);
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message || "Failed to submit regularization request");
    },
  });

  const handleOpenRegularization = () => {
    setRegularizationDay(yesterday);
    setRegularizationCode(officeCode?.id ?? codes[0]?.id ?? "");
    setRegularizationReason("Missed punch-out: shift was auto-closed");
  };

  // FE-17: one punch action at a time. The ref blocks a second click that lands before React
  // re-renders with the disabled buttons; the state drives the disabled and busy UI.
  const punchInFlight = useRef(false);
  const [punchPending, setPunchPending] = useState(false);
  function beginPunch(): boolean {
    if (punchInFlight.current) return false;
    punchInFlight.current = true;
    setPunchPending(true);
    return true;
  }
  function endPunch() {
    punchInFlight.current = false;
    setPunchPending(false);
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions-all"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  // Check for approved leave for today
  const approvedTodayLeave = useMemo(
    () =>
      requests.find((r) => r.date === today && r.status === "approved") ?? null,
    [requests, today],
  );

  // Canonical Start Day / Punch handler
  const handleStartDay = async (
    mode: "office" | "wfh",
    confirmedLeaveCollision = false,
  ) => {
    if (isOffline()) {
      toast.error(NO_INTERNET_MESSAGE);
      return;
    }
    if (!employeeId) {
      toast.error("No employee profile found for your account.");
      return;
    }

    // Guard: Approved leave collision requires explicit confirmation
    if (approvedTodayLeave && !confirmedLeaveCollision) {
      setPendingPunchMode(mode);
      setLeaveCollisionOpen(true);
      return;
    }

    const targetCode = mode === "office" ? officeCode : wfhCode;
    if (!targetCode) {
      toast.error("Attendance code not configured");
      return;
    }

    if (!beginPunch()) return;
    try {
      await punch({
        data: {
          codeId: targetCode.id,
          mode,
          confirmCancelLeave: confirmedLeaveCollision,
          slot: selectedSlot,
        },
      });
      refresh();

      if (mode === "wfh" && targetCode.requires_approval) {
        toast.info(
          "Work From Home request submitted & pending approval. Shift session opened!",
        );
      } else {
        toast.success(
          mode === "office"
            ? "Day started at Office & Shift Clock active!"
            : "Day started Remote (WFH) & Shift Clock active!",
        );
      }
    } catch (err) {
      toast.error((err as Error).message || "Failed to start day");
    } finally {
      endPunch();
    }
  };

  const handleConfirmLeaveCancelAndStart = () => {
    setLeaveCollisionOpen(false);
    if (pendingPunchMode) {
      handleStartDay(pendingPunchMode, true);
      setPendingPunchMode(null);
    }
  };

  const toggleBreak = async (kind: BreakKind) => {
    if (!activeSession || !employeeId) return;
    if (isOffline()) {
      toast.error(NO_INTERNET_MESSAGE);
      return;
    }
    if (!beginPunch()) return;
    try {
      if (openBreak) {
        await endBreak();
        toast.success("Break ended. Resumed shift!");
      } else {
        await startBreak({ data: { kind } });
        toast.success(`${BREAK_LABEL[kind]} started. Take your time!`);
      }
      refresh();
    } catch (err) {
      toast.error((err as Error).message || "Failed to update break");
    } finally {
      endPunch();
    }
  };

  // End Day / Check Out active session
  const handleCheckOut = async () => {
    if (!activeSession || !isSessionOpen) return;
    if (isOffline()) {
      toast.error(NO_INTERNET_MESSAGE);
      return;
    }
    if (!beginPunch()) return;
    try {
      await checkOut();
      refresh();
      toast.success("Session concluded! Great job.");
    } catch (err) {
      toast.error((err as Error).message || "Failed to check out");
    } finally {
      endPunch();
    }
  };

  // Rolling 10-day strip ending today (India time), not the device clock.
  const rollingDays = useMemo(() => {
    const list = [];
    for (let i = 9; i >= 0; i--) {
      const iso = addDaysIso(today, -i);
      const d = new Date(`${iso}T12:00:00Z`);
      const entry = monthEntries.find((e) => e.date === iso);
      const code = entry ? codeById.get(entry.code_id) : null;
      const displayCode = formatRollingDayCode(
        d,
        iso,
        today,
        code?.short_code,
        isWeekOffDay,
      );
      list.push({
        date: iso,
        label: formatWeekdayDayIst(iso),
        isToday: iso === today,
        code: displayCode,
        color: code?.color,
        state: entry?.approval_state,
      });
    }
    return list;
  }, [monthEntries, codeById, today, isWeekOffDay]);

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

  // An admin account with no employee record has nothing to check in, so show no punch controls.
  if (!meIsPending && !meError && me && !employee) {
    return (
      <div className="rounded-md border bg-card p-5 text-sm text-muted-foreground">
        This account has no employee record, so there is nothing to check in.
        Use the menu to open your admin screens.
      </div>
    );
  }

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
          <span>India time (IST)</span>
          <span className="text-foreground font-medium">
            • Target Shift: {targetLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <ShiftStatusBadge active={isSessionOpen} />
        </div>
      </div>

      {/* Yesterday Auto-checkout Urgent Anomaly Banner (F-05 / E-03) */}
      {showYesterdayAnomalyBanner && (
        <div
          data-testid="yesterday-anomaly-banner"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="size-4 shrink-0 text-destructive mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-foreground">
                Incomplete punch yesterday: Your shift was auto-closed.
              </div>
              <p className="text-foreground/90">
                Incomplete punch yesterday: Your shift was auto-closed. Submit a
                regularization request before payroll cutoff to avoid Loss of
                Pay.
              </p>
            </div>
          </div>
          <Button
            variant="destructive"
            size="sm"
            data-testid="btn-regularize-yesterday"
            aria-label="Submit regularization request"
            onClick={handleOpenRegularization}
            className="shrink-0 font-medium text-xs min-h-[36px] sm:min-h-0"
          >
            Regularize Attendance
          </Button>
        </div>
      )}

      {/* Auto-checkout Explanation Banner */}
      {hasAutoCheckedOut && (
        <div className="flex items-start gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200 shadow-xs">
          <AlertTriangle className="size-4 shrink-0 text-amber-800 dark:text-amber-400 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-foreground">
              Automatic Check-out Recorded
            </div>
            <p>
              Your previous work session reached the daily shift maximum and was
              automatically closed by the system. If you worked additional hours
              or are on a split shift, you can start another session below.
            </p>
          </div>
        </div>
      )}

      {/* WFH Pending Approval Notice */}
      {isWfhPending && (
        <div className="flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-4 py-2 text-xs text-blue-900 dark:text-blue-200 shadow-xs">
          <Hourglass className="size-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>
            <strong>Remote / WFH:</strong> Today's WFH request has been
            submitted and is awaiting managerial approval.
          </span>
        </div>
      )}

      {/* Dual-Column Cockpit Layout */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* LEFT COLUMN: Live Workstream & Shift Arc (5 cols) */}
        <div className="flex flex-col justify-between rounded-md border bg-card p-5 shadow-xs lg:col-span-5 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Today's Workstream
              </span>
              {todayEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {todayEntries.map((entry) => {
                    const code = codeById.get(entry.code_id);
                    return (
                      <div
                        key={entry.id || `${entry.date}-${entry.slot}`}
                        className="flex items-center gap-1.5"
                      >
                        <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                          {code?.label || "Present"}
                        </span>
                        {entry.slot && entry.slot !== "full_day" && (
                          <span
                            data-testid="workstream-slot-badge"
                            className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-semibold text-secondary-foreground"
                          >
                            {entry.slot === "first_half"
                              ? "1st Half"
                              : "2nd Half"}
                          </span>
                        )}
                        {entry.approval_state === "applied" && (
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            Pending Approval
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Circular / Progress Arc Visual */}
            <div className="my-5 flex flex-col items-center justify-center">
              <div className="relative flex size-44 items-center justify-center rounded-full border-4 border-muted">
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
                  {todaySessions.length > 1 && (
                    <span className="mt-0.5 text-[11px] text-muted-foreground font-medium">
                      Split Session #{todaySessions.length}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Canonical 1-Action Start Day Controls & Split Shifts */}
            {monthEntriesResult.isError ? (
              // FE-12: after a failed load the day state is unknown, so do not offer Start Day.
              <div
                role="alert"
                className="flex flex-col items-center gap-2 py-4 text-center"
              >
                <p className="text-xs text-muted-foreground">
                  Couldn't load today's attendance.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void monthEntriesResult.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : entriesQuery.isPending ? (
              <LoadingState message="Loading today's attendance…" />
            ) : !myTodayEntry ||
              (!isSessionOpen && todaySessions.length === 0) ? (
              <div className="space-y-2">
                <SlotSelector
                  selected={selectedSlot}
                  onSelect={setSelectedSlot}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    onClick={() => handleStartDay("office")}
                    disabled={punchPending}
                    className="gap-1.5 font-semibold text-xs min-h-[44px] sm:min-h-0 sm:h-9"
                  >
                    <Building2 className="size-3.5" /> Start Day (Office)
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleStartDay("wfh")}
                    disabled={punchPending}
                    className="gap-1.5 font-medium text-xs min-h-[44px] sm:min-h-0 sm:h-9"
                  >
                    <Briefcase className="size-3.5" /> Start Day (WFH)
                  </Button>
                </div>
                {wfhCode?.requires_approval && (
                  <p className="text-[11px] text-muted-foreground text-center">
                    Note: Remote / WFH requires manager approval.
                  </p>
                )}
              </div>
            ) : isSessionOpen ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant={openBreak ? "default" : "outline"}
                    size="sm"
                    disabled={punchPending}
                    onClick={() => toggleBreak(openBreak?.kind || "break")}
                    className="gap-1.5 text-xs flex-1 min-h-[44px] sm:min-h-0"
                  >
                    {openBreak ? (
                      <>
                        <Play className="size-3.5 fill-current" /> Resume Shift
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
                    disabled={!!openBreak || punchPending}
                    onClick={() => toggleBreak("lunch")}
                    className="gap-1.5 text-xs flex-1 min-h-[44px] sm:min-h-0"
                  >
                    <Utensils className="size-3.5" /> Lunch
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={punchPending}
                    onClick={handleCheckOut}
                    className="gap-1.5 text-xs min-h-[44px] sm:min-h-0"
                  >
                    <LogOut className="size-3.5" /> End Day
                  </Button>
                </div>
              </div>
            ) : (
              /* Closed session: Support Split Shifts */
              <div className="space-y-2">
                <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 p-2.5 text-center text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                  ✓ Session {todaySessions.length} Concluded (
                  {formatMinutes(workedMins)} total logged)
                </div>
                <SlotSelector
                  selected={selectedSlot}
                  onSelect={setSelectedSlot}
                />
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={punchPending}
                    onClick={() => handleStartDay("office")}
                    className="gap-1.5 text-xs font-medium"
                  >
                    <Play className="size-3.5" /> Split Shift (Office)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={punchPending}
                    onClick={() => handleStartDay("wfh")}
                    className="gap-1.5 text-xs font-medium"
                  >
                    <Briefcase className="size-3.5" /> Split Shift (WFH)
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Shift window (from employee override or org default) */}
          <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
            Shift {shortTime(shift.start)}–{shortTime(shift.end)}
          </div>
        </div>

        {/* RIGHT COLUMN: Interactive Schedule Rail & Inline Hub (7 cols) */}
        <ScheduleRail
          rollingDays={rollingDays}
          balances={balances}
          codes={codes}
          today={today}
          requests={requests}
          waitingCount={waitingCount}
          unmarkedPastWorkingDays={unmarkedPastWorkingDays}
          entriesQuery={entriesQuery}
          compOffCredits={compOffCredits}
        />
      </div>

      {/* Leave Collision Confirmation Dialog */}
      <LeaveCollisionDialog
        open={leaveCollisionOpen}
        onOpenChange={setLeaveCollisionOpen}
        onConfirm={handleConfirmLeaveCancelAndStart}
      />

      {/* Attendance Regularization Dialog (F-05 / E-03) */}
      <CorrectionDialog
        correctionDay={regularizationDay}
        setCorrectionDay={setRegularizationDay}
        correctionCode={regularizationCode}
        setCorrectionCode={setRegularizationCode}
        correctionReason={regularizationReason}
        setCorrectionReason={setRegularizationReason}
        activeCodes={codes.filter((c) => !c.archived)}
        correction={regularizationMutation}
      />
    </div>
  );
}
