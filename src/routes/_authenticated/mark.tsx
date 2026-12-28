import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isArchivedStatus } from "@/lib/fnf";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, ChevronLeft, ChevronRight, Landmark } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { toastError } from "@/lib/friendly-error";
import { toUserMessage } from "@/lib/user-message";
import { announce } from "@/components/LiveAnnouncer";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { StatRow, Stat } from "@/components/ui/stat-row";
import {
  formatDays,
  summarizeEntries,
  SUMMARY_COLUMNS,
  type AttendanceEntry,
} from "@/lib/attendance";
import { type VisibleStatus } from "@/lib/approval";
import { punchAttendance } from "@/lib/approvals.functions";
import {
  codesQuery,
  meQuery,
  monthEntriesQuery,
  myRequestsQuery,
} from "@/lib/data";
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
import {
  DayDialog,
  type SaveAttendanceInput,
} from "@/features/attendance/DayDialog";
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
      { property: "og:title", content: "Attendance calendar and timeline" },
      {
        property: "og:description",
        content: "Monthly attendance calendar, work sessions and summaries.",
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
  // A day can hold two half-day rows; the first half stands for the day.
  const entryByDate = useMemo(() => {
    const byDate = new Map<string, AttendanceEntry>();
    for (const e of entries) {
      const held = byDate.get(e.date);
      if (
        !held ||
        (e.slot === "second_half" ? 1 : 0) <
          (held.slot === "second_half" ? 1 : 0)
      ) {
        byDate.set(e.date, e);
      }
    }
    return byDate;
  }, [entries]);
  const activeCodes = codes.filter((c) => !c.archived);
  const today = getTodayInIst();

  // Same check as Home: an approved leave today must be confirmed before marking cancels it.
  const myRequestsResult = useQuery(myRequestsQuery(me?.employee?.id));
  const approvedTodayLeaveIds = useMemo(
    () =>
      (myRequestsResult.data ?? [])
        .filter((r) => r.date === today && r.status === "approved")
        .map((r) => r.id),
    [myRequestsResult.data, today],
  );

  /** Only approved days count towards the month-to-date totals. */
  const summary = useMemo(
    () =>
      summarizeEntries(
        entries
          .filter((e) => (e.approval_state ?? "approved") === "approved")
          .flatMap((e) => {
            const code = codeById.get(e.code_id)?.short_code;
            return code ? [{ code, slot: e.slot }] : [];
          }),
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
    mutationFn: async ({
      date,
      codeId,
      slot,
      confirmCancelLeave,
    }: SaveAttendanceInput) => {
      if (!employeeId)
        throw new Error("No employee record linked to your account");
      // An approved leave the employee just confirmed to cancel is not a blocker; the server
      // withdraws it. Any other leave-linked or pending entry still blocks.
      const existing = entryByDate.get(date) ?? null;
      const cancellingLeave =
        !!confirmCancelLeave &&
        !!existing?.leave_request_id &&
        existing.approval_state === "approved" &&
        approvedTodayLeaveIds.includes(existing.leave_request_id);
      // F17 / FE-46: the eligibility rules live in lib/punch-bounds; a database trigger
      // (migration 0036) still enforces the code rule even if this client check is bypassed.
      const eligibility = checkSelfPunchEligibility({
        date,
        today,
        lastWorkingDay,
        isSettled,
        existingEntry: cancellingLeave ? null : existing,
        code: codeById.get(codeId) ?? null,
      });
      if (!eligibility.allowed) throw new Error(eligibility.message);
      const mode =
        codeById.get(codeId)?.short_code === "WFH" ? "wfh" : "office";
      await punch({
        data: {
          codeId,
          mode,
          slot,
          confirmCancelLeave: Boolean(confirmCancelLeave),
        },
      });
    },
    onMutate: async ({ date, codeId, slot }) => {
      if (!employeeId) return;
      const queryKey = ["entries", month, employeeId];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

      if (previous) {
        // Match the half too, so marking one half leaves the other half alone.
        const sameSlot = (e: AttendanceEntry) =>
          (e.slot ?? "full_day") === (slot ?? "full_day");
        const idx = previous.findIndex((e) => e.date === date && sameSlot(e));
        let updated: AttendanceEntry[];
        if (idx >= 0) {
          updated = [...previous];
          updated[idx] = {
            ...updated[idx]!,
            code_id: codeId,
            slot,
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
              slot,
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
      toastError(e, "Could not save attendance. Try again.");
      announce(
        toUserMessage(e, "Could not save attendance. Try again."),
        "assertive",
      );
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
      toastError(err, "Could not send the correction request. Try again.");
      announce(
        toUserMessage(err, "Could not send the correction request. Try again."),
        "assertive",
      );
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
        <div className="mx-auto my-8 max-w-xl space-y-4 rounded-md border border-warning/30 bg-warning/10 p-6 text-center">
          <div className="mx-auto inline-flex size-12 items-center justify-center rounded-md bg-warning/20 text-warning-text">
            <Landmark className="size-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Attendance is closed for former employees
            </h2>
            <p className="text-xs text-muted-foreground">
              Your employment has ended and your full and final settlement is
              complete, so check in and check out are turned off. Open the
              Alumni Vault on the home page to download your separation
              documents and past payslips.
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
        <div className="flex flex-wrap items-center gap-1">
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
          <span className="min-w-[9rem] max-w-full text-center text-sm font-medium">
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
            title="View company holidays"
            aria-label="Company holidays"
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
                  label={col.key === "payable" ? "Recorded days" : col.label}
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
      <p className="mt-2 text-xs text-muted-foreground">
        Days waiting for approval show a clock and stay plain until your
        approver decides.{" "}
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
        approvedTodayLeave={approvedTodayLeaveIds.length > 0}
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
