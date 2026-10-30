import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useServerFn } from "@tanstack/react-start";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Paintbrush,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  contrastText,
  formatDays,
  summarize,
  SUMMARY_COLUMNS,
  type AttendanceEntry,
} from "@/lib/attendance";
import {
  cellStyle,
  neutralCellClass,
  type VisibleStatus,
} from "@/lib/approval";
import {
  clearAttendanceEntry,
  punchAttendance,
  submitLeaveRequest,
} from "@/lib/approvals.functions";
import { codesQuery, meQuery, monthEntriesQuery } from "@/lib/data";
import { requestRegularization } from "@/lib/regularization.functions";
import {
  currentMonthKey,
  daysInMonth,
  isoDate,
  monthLabel,
  monthStart,
  shiftMonth,
} from "@/lib/month";
import { type Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  deriveWorkSession,
  formatMinutes,
  istClock,
  myWorkSessionsQuery,
  workBreaksQuery,
} from "@/lib/worktime";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/mark")({
  validateSearch: (search: Record<string, unknown>) => ({
    month:
      typeof search["month"] === "string" &&
      /^\d{4}-\d{2}$/.test(search["month"])
        ? search["month"]
        : undefined,
    employeeId:
      typeof search["employeeId"] === "string" && search["employeeId"]
        ? search["employeeId"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Attendance — Attendance Tracker" },
      {
        name: "description",
        content:
          "Review your monthly attendance history, calendar, brush, and work session timeline.",
      },
      { property: "og:title", content: "Attendance Calendar & Timeline" },
      {
        property: "og:description",
        content:
          "Monthly attendance calendar, session timeline, and summaries.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MarkPage,
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function MarkPage() {
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  const month = search.month ?? currentMonthKey();

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [brushMode, setBrushMode] = useState<string | "clear" | null>(null);
  // Attendance correction dialog (WP 4.3): the day being corrected, and its form.
  const [correctionDay, setCorrectionDay] = useState<string | null>(null);
  const [correctionCode, setCorrectionCode] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const roles: Role[] = me?.roles ?? [];
  const { data: codes = [] } = useQuery(codesQuery);

  const isManagement =
    holdsAtLeast(roles, "attendance.correct", "org") ||
    roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
    roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team");
  const employeeId =
    isManagement && search.employeeId ? search.employeeId : me?.employee?.id;

  const isSettled = isArchivedStatus(me?.employee?.offboarding_status);
  const lastWorkingDay =
    me?.employee?.last_working_day || me?.employee?.exit_date;
  const { data: entries = [] } = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId && !isSettled,
  });

  const apply = useServerFn(submitLeaveRequest);
  const clearFn = useServerFn(clearAttendanceEntry);
  const punch = useServerFn(punchAttendance);
  const requestCorrectionFn = useServerFn(requestRegularization);

  const setMonth = (newMonth: string) => {
    navigate({
      search: (prev) => ({
        ...prev,
        month: newMonth,
      }),
    });
  };

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const entryByDate = useMemo(
    () => new Map(entries.map((e) => [e.date, e])),
    [entries],
  );
  const activeCodes = codes.filter((c) => !c.archived);
  const brushCodes = activeCodes.filter(
    (c) => c.requires_approval || c.self_punchable,
  );
  const today = getTodayInIst();

  /** Only approved days count towards the month-to-date totals. */
  const summary = useMemo(
    () =>
      summarize(
        entries
          .filter((e) => (e.approval_state ?? "approved") === "approved")
          .map((e) => codeById.get(e.code_id)?.short_code)
          .filter((c): c is string => !!c),
      ),
    [entries, codeById],
  );

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  };

  const save = useMutation({
    mutationFn: async ({ date, codeId }: { date: string; codeId: string }) => {
      if (!employeeId)
        throw new Error("No employee record linked to your account");
      if (isSettled) {
        throw new Error(
          "Your account has completed Full & Final settlement. Attendance marking is disabled.",
        );
      }
      if (lastWorkingDay && date > lastWorkingDay) {
        throw new Error(
          `Cannot mark attendance after your Last Working Day (${lastWorkingDay}).`,
        );
      }
      const code = codeById.get(codeId);
      // F26: Mark is always self-service — the previous approver/admin
      // bypass let a team lead, manager or HR unlock editing *their own*
      // past attendance on this screen, sidestepping the second-approver
      // rule the Report override endpoint enforces for self-edits. Past
      // days here are locked for every role; correcting your own past day
      // now always requires another approver or HR (via Report).
      if (date < today) {
        throw new Error(
          "Past attendance can't be changed here. Request a correction for this day instead.",
        );
      }
      if (date > today && !code?.requires_approval) {
        throw new Error(
          "Direct presence cannot be marked for future dates. Please apply for leave if planning future absence.",
        );
      }
      const existingEntry = entryByDate.get(date);
      if (existingEntry?.leave_request_id) {
        throw new Error(
          "This day is attached to an active leave request. Please withdraw the request in My Requests before marking attendance.",
        );
      }
      if (existingEntry?.approval_state === "applied") {
        throw new Error(
          "This day is currently awaiting leave approval. Please withdraw the request in My Requests before marking attendance.",
        );
      }
      if (code?.requires_approval) {
        await apply({ data: { date, codeId, note: note.trim() || null } });
        return "applied" as const;
      }
      // F17: a non-approval code may only be self-marked straight to
      // "approved" if it's flagged self-punchable — otherwise it's a
      // system/manager-assigned code (Week Off, Paid Holiday, Late
      // Arrival) that an employee must not be able to set on themselves.
      // A database trigger (migration 0036) enforces this even if this
      // client-side check is bypassed.
      if (!code?.self_punchable) {
        throw new Error(
          "This attendance code can only be set by your manager or HR.",
        );
      }
      const mode = code?.short_code === "WFH" ? "wfh" : "office";
      await punch({ data: { codeId, mode } });
      return "approved" as const;
    },
    onMutate: async ({ date, codeId }) => {
      if (!employeeId) return;
      const code = codeById.get(codeId);
      const queryKey = ["entries", month, employeeId];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

      if (previous) {
        const approvalState = code?.requires_approval ? "applied" : "approved";
        const idx = previous.findIndex((e) => e.date === date);
        let updated: AttendanceEntry[];
        if (idx >= 0) {
          updated = [...previous];
          updated[idx] = {
            ...updated[idx]!,
            code_id: codeId,
            note: note.trim() || null,
            approval_state: approvalState,
          };
        } else {
          updated = [
            ...previous,
            {
              id: `opt-${employeeId}-${date}`,
              employee_id: employeeId,
              date,
              code_id: codeId,
              note: note.trim() || null,
              approval_state: approvalState,
              leave_request_id: null,
              created_by: me?.userId ?? null,
            },
          ];
        }
        queryClient.setQueryData(queryKey, updated);
      }
      setSelectedDay(null);
      setNote("");
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSuccess: (result) => {
      toast.success(
        result === "applied" ? "Request sent for approval" : "Attendance saved",
      );
    },
    onSettled: () => {
      refresh();
    },
  });

  const correction = useMutation({
    mutationFn: async (input: {
      date: string;
      codeId: string;
      reason: string;
    }) => requestCorrectionFn({ data: input }),
    onSuccess: () => {
      toast.success(
        "Correction requested. The day stays unmarked until your approver decides.",
      );
      setCorrectionDay(null);
      refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const clear = useMutation({
    mutationFn: async (date: string) => {
      if (!employeeId)
        throw new Error("No employee record linked to your account");
      const entry = entryByDate.get(date);
      if (entry?.leave_request_id) {
        throw new Error(
          "This day is part of a request — withdraw it from My Requests.",
        );
      }
      await clearFn({ data: { date } });
    },
    onMutate: async (date) => {
      if (!employeeId) return;
      const queryKey = ["entries", month, employeeId];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.filter((e) => e.date !== date),
        );
      }
      setSelectedDay(null);
      setNote("");
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSuccess: () => {
      toast.success("Entry cleared");
    },
    onSettled: () => {
      refresh();
    },
  });

  const days = daysInMonth(month);
  const firstWeekday = (monthStart(month).getDay() + 6) % 7; // Monday-first

  const [focusedDayIndex, setFocusedDayIndex] = useState(() => {
    const todayIndex = days.findIndex((d) => isoDate(d) === today);
    return todayIndex >= 0 ? todayIndex : 0;
  });

  const handleCalendarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (days.length === 0) return;
    let nextIndex = focusedDayIndex;
    let handled = true;

    switch (e.key) {
      case "ArrowRight":
        nextIndex = Math.min(days.length - 1, focusedDayIndex + 1);
        break;
      case "ArrowLeft":
        nextIndex = Math.max(0, focusedDayIndex - 1);
        break;
      case "ArrowDown":
        nextIndex = Math.min(days.length - 1, focusedDayIndex + 7);
        break;
      case "ArrowUp":
        nextIndex = Math.max(0, focusedDayIndex - 7);
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = days.length - 1;
        break;
      default:
        handled = false;
        break;
    }

    if (handled) {
      e.preventDefault();
      setFocusedDayIndex(nextIndex);
      document.getElementById(`mark-day-${nextIndex}`)?.focus();
    }
  };

  function openDay(date: string) {
    setSelectedDay(date);
    setNote(entryByDate.get(date)?.note ?? "");
  }

  function handleCellClick(date: string) {
    if (brushMode === "clear") {
      clear.mutate(date);
      return;
    }
    if (brushMode) {
      save.mutate({ date, codeId: brushMode });
      return;
    }
    openDay(date);
  }

  const selectedEntry = selectedDay ? entryByDate.get(selectedDay) : undefined;
  const selectedState = (selectedEntry?.approval_state ??
    null) as VisibleStatus | null;

  const myTodayEntry = entryByDate.get(today);
  const timelineDate = selectedDay || today;
  const { data: timelineSessions = [] } = useQuery(
    myWorkSessionsQuery(timelineDate, employeeId),
  );
  const timelineSessionIds = useMemo(
    () => timelineSessions.map((s) => s.id),
    [timelineSessions],
  );
  const { data: timelineBreaks = [] } = useQuery(
    workBreaksQuery(timelineDate, timelineSessionIds),
  );

  if (isSettled) {
    return (
      <AppShell title="Mark Attendance">
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-4 max-w-xl mx-auto my-8">
          <div className="inline-flex items-center justify-center size-12 rounded-md bg-amber-500/20 text-amber-800 dark:text-amber-400 mx-auto text-xl">
            🏛️
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Tenure Concluded — Attendance Retired
            </h2>
            <p className="text-xs text-muted-foreground">
              Your employment tenure has concluded and your Full &amp; Final
              (F&amp;F) settlement is finalized. Daily attendance marking is
              disabled. Please visit the Alumni Vault on the home page to
              download your official separation documents and past payslips.
            </p>
          </div>
          <div>
            <Button asChild variant="default" size="sm">
              <Link to="/">Go to Alumni Vault</Link>
            </Button>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Attendance"
      actions={
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous month"
            title="Previous month"
            className="min-h-11 min-w-11"
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">
            {monthLabel(month)}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next month"
            title="Next month"
            className="min-h-11 min-w-11"
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="ml-1.5 min-h-11 gap-1.5 px-3 text-xs"
            title="View Company Holidays"
          >
            <Link to="/holidays">
              <Calendar className="size-4" />
              <span className="hidden sm:inline">Holidays</span>
            </Link>
          </Button>
        </div>
      }
    >
      {/* Session Timeline Panel */}
      <div className="mb-4 rounded-md border bg-card p-3.5 shadow-xs space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="size-3.5 text-primary" />
            <span className="text-xs font-bold uppercase tracking-wider text-foreground">
              Work Session Timeline ({timelineDate})
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {timelineDate === today
              ? "Today's shift sessions"
              : "Selected day log"}
          </span>
        </div>

        {timelineSessions.length === 0 ? (
          <p className="text-xs text-muted-foreground py-1">
            No work clock sessions recorded for {timelineDate}.
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {timelineSessions.map((s, idx) => {
              const sessionBreaks = timelineBreaks.filter(
                (b) => b.session_id === s.id,
              );
              const derived = deriveWorkSession(s, sessionBreaks);
              return (
                <div
                  key={s.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-foreground flex items-center gap-2">
                      <span>Session{idx > 0 ? ` ${idx + 1}` : ""}</span>
                      {s.check_out_at ? (
                        <span className="text-[11px] font-normal text-emerald-800 dark:text-emerald-400">
                          (Concluded)
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-primary">
                          (Active)
                        </span>
                      )}
                      {s.auto_checked_out && (
                        <span className="text-[11px] text-amber-800 dark:text-amber-400">
                          • Auto checked out
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      In:{" "}
                      <span className="font-mono text-foreground">
                        {istClock(s.check_in_at)}
                      </span>
                      {" • "}
                      Out:{" "}
                      <span className="font-mono text-foreground">
                        {s.check_out_at ? istClock(s.check_out_at) : "Running"}
                      </span>
                      {sessionBreaks.length > 0 &&
                        ` • Breaks: ${derived.breakMinutes}m`}
                    </div>
                  </div>
                  <div className="text-right font-mono font-semibold text-foreground">
                    {formatMinutes(derived.netMinutes)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Fast-Mark Brush Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Paintbrush className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            1-Click Fast-Mark Brush:
          </span>
          <span className="text-[11px] text-muted-foreground hidden sm:inline">
            {brushMode
              ? "Active: Click any date to mark it in 1 tap!"
              : "Select a brush to mark days in 1 click without popups"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {brushCodes.map((c) => {
            const isSelected = brushMode === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setBrushMode(isSelected ? null : c.id)}
                className={cn(
                  "rounded-md border px-2 py-1 text-[11px] font-medium transition-all cursor-pointer",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground font-semibold shadow-xs"
                    : "border-border/80 bg-background hover:bg-muted text-foreground",
                )}
              >
                {c.short_code} • {c.label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={brushMode === "clear"}
            onClick={() => setBrushMode(brushMode === "clear" ? null : "clear")}
            className={cn(
              "rounded-md border px-2 py-1 text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer",
              brushMode === "clear"
                ? "border-destructive bg-destructive text-destructive-foreground font-semibold shadow-xs"
                : "border-border/80 bg-background hover:bg-muted text-muted-foreground",
            )}
          >
            <Eraser className="size-3" /> Eraser
          </button>
          {brushMode && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setBrushMode(null)}
              className="h-6 px-1.5 text-[11px] text-muted-foreground"
            >
              Turn Off
            </Button>
          )}
        </div>
      </div>

      {me && !employeeId && (
        <p className="mb-4 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Your account isn't linked to an employee record yet. Ask HR to add
          you.
        </p>
      )}

      <div
        role="grid"
        aria-label={`Attendance calendar for ${monthLabel(month)}`}
        onKeyDown={handleCalendarKeyDown}
        className="rounded-md border bg-card p-3"
      >
        <div
          role="row"
          className="grid grid-cols-7 gap-1 pb-1.5 text-center text-[11px] font-medium text-muted-foreground"
        >
          {WEEKDAYS.map((d) => (
            <div key={d} role="columnheader">
              {d}
            </div>
          ))}
        </div>
        <div role="row" className="grid grid-cols-7 gap-1">
          {Array.from({ length: firstWeekday }).map((_, i) => (
            <div key={`pad-${i}`} role="gridcell" aria-hidden="true" />
          ))}
          {days.map((day, idx) => {
            const date = isoDate(day);
            const entry = entryByDate.get(date);
            const code = entry ? codeById.get(entry.code_id) : undefined;
            const state = (entry?.approval_state ??
              null) as VisibleStatus | null;
            const future = date > today;
            const isToday = date === today;
            const weekdayName = day.toLocaleDateString("en-US", {
              weekday: "long",
            });
            const monthName = day.toLocaleDateString("en-US", {
              month: "long",
            });
            const yearStr = day.getFullYear();

            const statusDescription = code
              ? `${code.label}, ${state === "approved" ? "approved" : "waiting for approval"}`
              : isToday
                ? "Today, not marked"
                : future
                  ? "Future date"
                  : "Not marked";

            const accessibleLabel = `${weekdayName} ${day.getDate()} ${monthName} ${yearStr}, ${statusDescription}`;

            return (
              <div key={date} role="gridcell" className="p-0">
                <button
                  id={`mark-day-${idx}`}
                  type="button"
                  tabIndex={focusedDayIndex === idx ? 0 : -1}
                  onFocus={() => setFocusedDayIndex(idx)}
                  aria-label={accessibleLabel}
                  aria-current={isToday ? "date" : undefined}
                  data-attendance-cell={
                    code && (!state || state === "approved")
                      ? "true"
                      : undefined
                  }
                  onClick={() => handleCellClick(date)}
                  style={
                    code
                      ? cellStyle(state, code.color, contrastText)
                      : undefined
                  }
                  className={cn(
                    "flex aspect-square w-full min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded border border-border text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                    !code && "bg-background hover:bg-muted/50",
                    code && neutralCellClass(state),
                    // Future days stay clickable (they open the planning dialog), so they are dimmed with
                    // the muted text colour, which meets 4.5:1, not with element opacity, which does not.
                    future &&
                      !code &&
                      "text-muted-foreground border-dashed bg-muted/20",
                    isToday &&
                      !code &&
                      "border-primary font-semibold ring-1 ring-primary/40",
                  )}
                >
                  <span className="text-[11px] font-medium tabular-nums">
                    {day.getDate()}
                  </span>
                  {code ? (
                    <span className="mt-0.5 text-[11px] font-semibold">
                      {code.short_code}
                    </span>
                  ) : !future ? (
                    <span className="mt-0.5 text-xs font-bold text-muted-foreground/40 leading-none select-none">
                      ·
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <StatRow className="mt-4">
        {SUMMARY_COLUMNS.map((col) => (
          <Stat
            key={col.key}
            label={col.key === "payable" ? "Recorded Days" : col.label}
            value={formatDays(summary[col.key])}
          />
        ))}
      </StatRow>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {activeCodes.map((c) => (
          <StatusChip
            key={c.id}
            code={c.short_code}
            status={c.short_code}
            label={`${c.short_code} — ${c.label}${c.requires_approval ? " (Approval required)" : ""}`}
          />
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Days awaiting managerial approval remain neutral outline until approved.{" "}
        <Link
          to="/requests"
          className="underline underline-offset-2 hover:text-foreground"
        >
          View your requests
        </Link>
        .
      </p>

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
              {selectedDay && selectedDay > today
                ? "Future date: Select a leave code to submit an advance request for approval."
                : "Pick a status for this day."}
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
                (selectedDay >= addDaysIso(today, -30) ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                    <span>Missed marking this day?</span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCorrectionDay(selectedDay);
                        setCorrectionCode("");
                        setCorrectionReason("");
                        setSelectedDay(null);
                      }}
                    >
                      Request correction
                    </Button>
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
          ) : (
            <>
              {selectedDay && selectedDay > today && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300">
                  Direct presence cannot be marked in advance. Only leave types
                  requiring approval are permitted.
                </div>
              )}
              <div className="grid grid-cols-3 gap-2">
                {activeCodes.map((c) => {
                  const active = selectedEntry?.code_id === c.id;
                  const isDisallowedFuture = selectedDay
                    ? selectedDay > today && !c.requires_approval
                    : false;
                  const disabled = save.isPending || isDisallowedFuture;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        selectedDay &&
                        save.mutate({ date: selectedDay, codeId: c.id })
                      }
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
                      className={cn(
                        "rounded-md border-2 px-2 py-2 text-xs font-medium transition-colors hover:bg-accent",
                        isDisallowedFuture &&
                          "opacity-30 cursor-not-allowed hover:bg-transparent",
                      )}
                      title={
                        isDisallowedFuture
                          ? "Presence cannot be marked for future dates"
                          : undefined
                      }
                    >
                      <div className="font-semibold">{c.short_code}</div>
                      <div className="text-[11px] opacity-80">{c.label}</div>
                      {isDisallowedFuture && (
                        <div className="text-[11px] text-destructive-text">
                          N/A future
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="note">Note (optional)</Label>
                <Input
                  id="note"
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Short note"
                />
              </div>
              {selectedEntry?.leave_request_id ? (
                <Link to="/requests" className="text-xs underline">
                  Manage this request in My Requests
                </Link>
              ) : (
                selectedEntry && (
                  <Button
                    variant="outline"
                    onClick={() => selectedDay && clear.mutate(selectedDay)}
                    disabled={clear.isPending}
                  >
                    Clear entry
                  </Button>
                )
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!correctionDay}
        onOpenChange={(open) => !open && setCorrectionDay(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request correction for {correctionDay}</DialogTitle>
            <DialogDescription>
              Your approver decides this request. Until it is approved, the day
              stays unmarked.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="correction-code">Status for this day</Label>
              <Select value={correctionCode} onValueChange={setCorrectionCode}>
                <SelectTrigger id="correction-code" className="w-full">
                  <SelectValue placeholder="Pick a status" />
                </SelectTrigger>
                <SelectContent>
                  {activeCodes
                    .filter((c) => c.payroll_treatment !== "leave_deduction")
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-xs">
                        {c.short_code} — {c.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="correction-reason">Reason</Label>
              <Textarea
                id="correction-reason"
                value={correctionReason}
                maxLength={500}
                rows={3}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="Why this day was not marked"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCorrectionDay(null)}>
                Cancel
              </Button>
              <Button
                disabled={
                  correction.isPending ||
                  !correctionCode ||
                  !correctionReason.trim()
                }
                onClick={() =>
                  correctionDay &&
                  correction.mutate({
                    date: correctionDay,
                    codeId: correctionCode,
                    reason: correctionReason.trim(),
                  })
                }
              >
                Submit request
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
