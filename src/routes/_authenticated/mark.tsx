import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { announce } from "@/components/LiveAnnouncer";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import {
  formatDays,
  summarize,
  SUMMARY_COLUMNS,
  type AttendanceEntry,
} from "@/lib/attendance";
import { type VisibleStatus } from "@/lib/approval";
import {
  clearAttendanceEntry,
  punchAttendance,
} from "@/lib/approvals.functions";
import { codesQuery, meQuery, monthEntriesQuery } from "@/lib/data";
import { requestRegularization } from "@/lib/regularization.functions";
import {
  currentMonthKey,
  daysInMonth,
  isoDate,
  monthLabel,
  monthStart,
  sanitizeMonthParam,
  shiftMonth,
} from "@/lib/month";
import { checkSelfPunchEligibility } from "@/lib/punch-bounds";
import { type Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";
import { myWorkSessionsQuery, workBreaksQuery } from "@/lib/worktime";
import { useLeaveSheet } from "@/components/leave/useLeaveSheet";
import { AttendanceCalendar } from "@/features/attendance/AttendanceCalendar";
import { CorrectionDialog } from "@/features/attendance/CorrectionDialog";
import { DayDialog } from "@/features/attendance/DayDialog";
import { SessionTimelinePanel } from "@/features/attendance/SessionTimelinePanel";

export const Route = createFileRoute("/_authenticated/mark")({
  validateSearch: (search: Record<string, unknown>) => ({
    // FE-08: only a real month (01-12) survives; 2026-13 or abc fall back to the current month.
    month: sanitizeMonthParam(search["month"]),
    employeeId:
      typeof search["employeeId"] === "string" && search["employeeId"]
        ? search["employeeId"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Attendance — CheckInDaily" },
      {
        name: "description",
        content:
          "Review your monthly attendance history, calendar and work session timeline.",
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

function MarkPage() {
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  const month = search.month ?? currentMonthKey();

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  // Attendance correction dialog (WP 4.3): the day being corrected, and its form.
  const [correctionDay, setCorrectionDay] = useState<string | null>(null);
  const [correctionCode, setCorrectionCode] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  const queryClient = useQueryClient();
  const { openLeaveSheet } = useLeaveSheet();
  const meResult = useQuery(meQuery);
  const me = meResult.data;
  const roles: Role[] = me?.roles ?? [];
  const codesResult = useQuery(codesQuery);
  const codes = useMemo(() => codesResult.data ?? [], [codesResult.data]);

  const isManagement =
    holdsAtLeast(roles, "attendance.correct", "org") ||
    roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
    roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team");
  const employeeId =
    isManagement && search.employeeId ? search.employeeId : me?.employee?.id;

  const isOwnCalendar = !!employeeId && employeeId === me?.employee?.id;
  const isSettled = isArchivedStatus(me?.employee?.offboarding_status);
  const lastWorkingDay =
    me?.employee?.last_working_day || me?.employee?.exit_date;
  const entriesResult = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId && !isSettled,
  });
  const entries = useMemo(() => entriesResult.data ?? [], [entriesResult.data]);
  // FE-12: "Not marked" must not show while the month loads or after it fails. The employee
  // lookup and the disabled-until-known entries query both count as loading.
  const entriesPending =
    meResult.isPending ||
    (entriesResult.isPending && entriesResult.fetchStatus !== "idle");
  const calendarQuery = {
    data: entries,
    isPending: entriesPending || codesResult.isPending,
    isError: meResult.isError || entriesResult.isError || codesResult.isError,
    error: meResult.error ?? entriesResult.error ?? codesResult.error,
    refetch: () => {
      void meResult.refetch();
      void entriesResult.refetch();
      void codesResult.refetch();
    },
  };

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

  /** Self-mark a self-punchable code (P/WFH) for today. Every other day goes through the leave sheet. */
  const save = useMutation({
    mutationFn: async ({ date, codeId }: { date: string; codeId: string }) => {
      if (!employeeId)
        throw new Error("No employee record linked to your account");
      // F17 / FE-46: the eligibility rules live in lib/punch-bounds; a database trigger
      // (migration 0036) still enforces the code rule even if this client check is bypassed.
      const eligibility = checkSelfPunchEligibility({
        date,
        today,
        lastWorkingDay,
        isSettled,
        existingEntry: entryByDate.get(date) ?? null,
        code: codeById.get(codeId) ?? null,
      });
      if (!eligibility.allowed) throw new Error(eligibility.message);
      const mode =
        codeById.get(codeId)?.short_code === "WFH" ? "wfh" : "office";
      await punch({ data: { codeId, mode } });
    },
    onMutate: async ({ date, codeId }) => {
      if (!employeeId) return;
      const queryKey = ["entries", month, employeeId];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

      if (previous) {
        const idx = previous.findIndex((e) => e.date === date);
        let updated: AttendanceEntry[];
        if (idx >= 0) {
          updated = [...previous];
          updated[idx] = {
            ...updated[idx]!,
            code_id: codeId,
            approval_state: "approved",
          };
        } else {
          updated = [
            ...previous,
            {
              id: `opt-${employeeId}-${date}`,
              employee_id: employeeId,
              date,
              code_id: codeId,
              note: null,
              approval_state: "approved",
              leave_request_id: null,
              created_by: me?.userId ?? null,
            },
          ];
        }
        queryClient.setQueryData(queryKey, updated);
      }
      setSelectedDay(null);
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
      announce(e.message, "assertive");
    },
    onSuccess: () => {
      toast.success("Attendance saved");
      announce("Attendance saved");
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
      announce("Correction requested");
      setCorrectionDay(null);
      refresh();
    },
    onError: (err: Error) => {
      toast.error(err.message);
      announce(err.message, "assertive");
    },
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

  function handleCellClick(date: string) {
    // A future day goes straight to the one leave flow (WP 5.2).
    if (isOwnCalendar && date > today) {
      openLeaveSheet({ startDate: date });
      return;
    }
    setSelectedDay(date);
  }

  const selectedEntry = selectedDay ? entryByDate.get(selectedDay) : undefined;
  const selectedState = (selectedEntry?.approval_state ??
    null) as VisibleStatus | null;

  const timelineDate = selectedDay || today;
  const timelineSessionsResult = useQuery(
    myWorkSessionsQuery(timelineDate, employeeId),
  );
  // The sessions query is disabled until the employee is known: idle is not "loading",
  // but the employee lookup itself still is.
  const timelineQuery = {
    ...timelineSessionsResult,
    isPending:
      meResult.isPending ||
      (timelineSessionsResult.isPending &&
        timelineSessionsResult.fetchStatus !== "idle"),
  };
  const timelineSessionIds = useMemo(
    () => (timelineSessionsResult.data ?? []).map((s) => s.id),
    [timelineSessionsResult.data],
  );
  const { data: timelineBreaks = [] } = useQuery(
    workBreaksQuery(timelineDate, timelineSessionIds),
  );

  if (isSettled) {
    return (
      <AppShell title="Attendance">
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
              <Link to="/home">Go to Alumni Vault</Link>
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
      <SessionTimelinePanel
        timelineDate={timelineDate}
        today={today}
        sessionsQuery={timelineQuery}
        timelineBreaks={timelineBreaks}
      />

      {me && !employeeId && (
        <p className="mb-4 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Your account isn't linked to an employee record yet. Ask HR to add
          you.
        </p>
      )}

      <QueryState query={calendarQuery} loadingMessage="Loading attendance…">
        {() => (
          <>
            <AttendanceCalendar
              month={month}
              days={days}
              firstWeekday={firstWeekday}
              today={today}
              focusedDayIndex={focusedDayIndex}
              setFocusedDayIndex={setFocusedDayIndex}
              entryByDate={entryByDate}
              codeById={codeById}
              onKeyDown={handleCalendarKeyDown}
              onCellClick={handleCellClick}
            />

            <StatRow className="mt-4">
              {SUMMARY_COLUMNS.map((col) => (
                <Stat
                  key={col.key}
                  label={col.key === "payable" ? "Recorded Days" : col.label}
                  value={formatDays(summary[col.key])}
                />
              ))}
            </StatRow>
          </>
        )}
      </QueryState>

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

      <DayDialog
        selectedDay={selectedDay}
        setSelectedDay={setSelectedDay}
        selectedEntry={selectedEntry}
        selectedState={selectedState}
        today={today}
        isOwnCalendar={isOwnCalendar}
        activeCodes={activeCodes}
        save={save}
        clear={clear}
        openLeaveSheet={openLeaveSheet}
        onRequestCorrection={(day) => {
          setCorrectionDay(day);
          setCorrectionCode("");
          setCorrectionReason("");
          setSelectedDay(null);
        }}
      />

      <CorrectionDialog
        correctionDay={correctionDay}
        setCorrectionDay={setCorrectionDay}
        correctionCode={correctionCode}
        setCorrectionCode={setCorrectionCode}
        correctionReason={correctionReason}
        setCorrectionReason={setCorrectionReason}
        activeCodes={activeCodes}
        correction={correction}
      />
    </AppShell>
  );
}
