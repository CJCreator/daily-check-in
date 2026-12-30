import { useState, useMemo, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Calendar as CalendarIcon, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { announce } from "@/components/LiveAnnouncer";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/ui/field-error";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { toastError } from "@/lib/friendly-error";
import { toUserMessage } from "@/lib/user-message";
import { formatDayShortIst } from "@/lib/format";
import {
  codesQuery,
  holidaysQuery,
  meQuery,
  ownLeaveBalancesQuery,
} from "@/lib/data";
import { holidayDatesForEmployee } from "@/lib/holidays";
import { leaveFormBalance } from "@/lib/leave-balance-summary";
import { getTodayInIst } from "@/lib/timezone";
import {
  getLeavePresetDates,
  calculateProjectedBalance,
  validateLeaveApplication,
  listLeaveSkippedDates,
  type LeavePreset,
} from "@/lib/leave-application";
import { weekOffTest } from "@/lib/week-off";
import { weekOffRulesQuery } from "@/lib/week-off.functions";
import { submitLeaveRequestRange } from "@/lib/approvals.functions";
import { contrastText, type AttendanceSlot } from "@/lib/attendance";

type LeaveRequestSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialStartDate?: string | undefined;
  initialEndDate?: string | undefined;
  initialCodeId?: string | undefined;
  onSuccess?: (() => void) | undefined;
};

export function LeaveRequestSheet({
  open,
  onOpenChange,
  initialStartDate,
  initialEndDate,
  initialCodeId,
  onSuccess,
}: LeaveRequestSheetProps) {
  const queryClient = useQueryClient();
  const today = getTodayInIst();

  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;

  const { data: codes = [] } = useQuery(codesQuery);
  // Only the viewer's own balances: the projected balance below must come from their row.
  const balancesQuery = useQuery({
    ...ownLeaveBalancesQuery(employeeId),
    enabled: !!employeeId,
  });
  const { data: weekOffRules } = useQuery(weekOffRulesQuery);
  const { data: companyHolidays } = useQuery(holidaysQuery);
  // The employee's own mandatory holidays (all locations plus their office).
  const employeeLocationId = me?.employee?.location_id ?? null;
  const holidayList = useMemo(
    () => [
      ...holidayDatesForEmployee(companyHolidays ?? [], employeeLocationId),
    ],
    [companyHolidays, employeeLocationId],
  );
  // The date picker only offers days from the join date to the last working
  // day (or exit date). The server refuses anything outside this as well.
  const joinDate = me?.employee?.join_date
    ? String(me.employee.join_date).slice(0, 10)
    : undefined;
  const lastDay =
    me?.employee?.last_working_day || me?.employee?.exit_date || null;
  const maxDate = lastDay ? String(lastDay).slice(0, 10) : undefined;
  const employeeTeamId = me?.employee?.team_id ?? null;
  const isWeekOffDay = useMemo(
    () => weekOffTest({ team_id: employeeTeamId }, weekOffRules ?? []),
    [employeeTeamId, weekOffRules],
  );

  const leaveCodes = useMemo(
    () => codes.filter((c) => c.requires_approval && !c.archived),
    [codes],
  );

  const [startDate, setStartDate] = useState(initialStartDate || today);
  const [endDate, setEndDate] = useState(initialEndDate || today);
  const [selectedSlot, setSelectedSlot] = useState<AttendanceSlot>("full_day");
  const [selectedCodeId, setSelectedCodeId] = useState<string>(
    initialCodeId || leaveCodes[0]?.id || "",
  );
  const [note, setNote] = useState("");
  const [activePreset, setActivePreset] = useState<LeavePreset | null>(null);

  // Each time the sheet opens, start from the requested dates (or today) with a clean form.
  useEffect(() => {
    if (!open) return;
    setStartDate(initialStartDate || today);
    setEndDate(initialEndDate || initialStartDate || today);
    setSelectedSlot("full_day");
    setNote("");
    setActivePreset(null);
    setSelectedCodeId(initialCodeId || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStartDate, initialEndDate, initialCodeId]);

  // Default the leave type to the first one once the codes have loaded.
  useEffect(() => {
    if (open && !selectedCodeId && leaveCodes.length > 0) {
      setSelectedCodeId(leaveCodes[0]!.id);
    }
  }, [open, selectedCodeId, leaveCodes]);

  const applyRange = useServerFn(submitLeaveRequestRange);

  const selectedCode = useMemo(
    () => leaveCodes.find((c) => c.id === selectedCodeId) ?? null,
    [leaveCodes, selectedCodeId],
  );

  const formBalance = leaveFormBalance({
    balances: balancesQuery.data,
    failed: balancesQuery.isError,
    employeeId,
    codeId: selectedCode?.id,
    startDate,
    endDate,
  });
  const balanceKnown = formBalance.state === "known";
  const codeBalance = formBalance.state === "known" ? formBalance.days : 0;

  const validation = useMemo(
    () =>
      validateLeaveApplication({
        startDate,
        endDate,
        codeId: selectedCodeId,
        note,
        today,
        maxDays: 30,
        holidays: holidayList,
        isWeekOffDay,
      }),
    [
      startDate,
      endDate,
      selectedCodeId,
      note,
      today,
      holidayList,
      isWeekOffDay,
    ],
  );

  const datesError =
    validation.errors.dates ||
    validation.errors.rangeCap ||
    validation.errors.workingDays;

  const effectiveRequestedDays =
    startDate === endDate && selectedSlot !== "full_day"
      ? 0.5
      : validation.workingDays;
  const balancePreview = useMemo(
    () => calculateProjectedBalance(codeBalance, effectiveRequestedDays),
    [codeBalance, effectiveRequestedDays],
  );

  // Dates in the range that are not counted: holidays and week-offs.
  const skippedDates = useMemo(
    () =>
      validation.errors.dates || validation.errors.rangeCap
        ? []
        : listLeaveSkippedDates(startDate, endDate, holidayList, isWeekOffDay),
    [
      startDate,
      endDate,
      holidayList,
      isWeekOffDay,
      validation.errors.dates,
      validation.errors.rangeCap,
    ],
  );

  const handlePresetClick = (preset: LeavePreset) => {
    setActivePreset(preset);
    const bounds = getLeavePresetDates(preset, today);
    setStartDate(bounds.startDate);
    setEndDate(bounds.endDate);
  };

  const handleDateChange = (type: "start" | "end", val: string) => {
    setActivePreset(null);
    if (type === "start") {
      setStartDate(val);
      if (val > endDate) setEndDate(val);
    } else {
      setEndDate(val);
    }
  };

  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!validation.valid || !employeeId || !selectedCodeId) return;

    setSubmitting(true);
    try {
      const slotToSubmit = startDate === endDate ? selectedSlot : "full_day";
      await applyRange({
        data: {
          startDate,
          endDate,
          codeId: selectedCodeId,
          note: note.trim() || null,
          slot: slotToSubmit,
        },
      });

      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      // A Home read still in flight holds rows from before this request; see loadHomeBootstrap.
      queryClient.invalidateQueries({ queryKey: ["home-bootstrap"] });

      const daysCount = effectiveRequestedDays;
      toast.success(
        `Leave request submitted for ${daysCount} working day${
          daysCount === 1 ? "" : "s"
        }!`,
      );
      announce("Leave request submitted");
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      toastError(err, "Could not submit your leave request.");
      announce(
        toUserMessage(err, "Could not submit your leave request."),
        "assertive",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-md flex flex-col justify-between overflow-y-auto"
      >
        <div className="space-y-5">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <CalendarIcon className="size-4 text-primary" /> Apply for leave
            </SheetTitle>
            <SheetDescription>
              Pick your dates and leave type, and check your balance before you
              submit.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              Quick dates
            </Label>
            <ToggleGroup<LeavePreset>
              label="Quick dates"
              value={activePreset ?? ("" as LeavePreset)}
              onValueChange={handlePresetClick}
              className="grid w-full grid-cols-2 sm:grid-cols-4"
              options={[
                { value: "today", label: "Today" },
                { value: "tomorrow", label: "Tomorrow" },
                { value: "friday", label: "This Friday" },
                { value: "monday", label: "Next Monday" },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="leave-start" className="text-xs">
                Start date
              </Label>
              <Input
                id="leave-start"
                type="date"
                min={joinDate}
                max={maxDate}
                value={startDate}
                onChange={(e) => handleDateChange("start", e.target.value)}
                aria-invalid={datesError ? true : undefined}
                aria-describedby={datesError ? "leave-dates-error" : undefined}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="leave-end" className="text-xs">
                End date
              </Label>
              <Input
                id="leave-end"
                type="date"
                min={joinDate}
                max={maxDate}
                value={endDate}
                onChange={(e) => handleDateChange("end", e.target.value)}
                aria-invalid={datesError ? true : undefined}
                aria-describedby={datesError ? "leave-dates-error" : undefined}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <FieldError id="leave-dates-error">{datesError}</FieldError>

          {skippedDates.length > 0 && !validation.errors.workingDays && (
            <p
              className="text-xs text-muted-foreground"
              data-testid="leave-skipped-dates"
            >
              Not counted as leave:{" "}
              {skippedDates
                .map(
                  (d) =>
                    `${formatDayShortIst(d.date)} (${
                      d.reason === "holiday" ? "holiday" : "week-off"
                    })`,
                )
                .join(", ")}
              .
            </p>
          )}

          {startDate === endDate && (
            <div className="space-y-1.5" data-testid="leave-slot-selector">
              <Label className="text-xs font-semibold text-foreground">
                Part of the day
              </Label>
              <ToggleGroup<AttendanceSlot>
                label="Part of the day"
                value={selectedSlot}
                onValueChange={setSelectedSlot}
                className="grid w-full grid-cols-3"
                options={[
                  { value: "full_day", label: "Full day" },
                  { value: "first_half", label: "First half" },
                  { value: "second_half", label: "Second half" },
                ]}
              />
            </div>
          )}

          <div className="space-y-2">
            <Label className="text-xs font-semibold text-foreground">
              Leave type
            </Label>
            <ToggleGroup<string>
              label="Leave type"
              value={selectedCodeId}
              onValueChange={setSelectedCodeId}
              className="grid w-full grid-cols-2"
              options={leaveCodes.map((code) => ({
                value: code.id,
                label: (
                  <span className="flex w-full items-center justify-between gap-2 text-left text-xs">
                    <span className="font-semibold">{code.label}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-xs font-bold"
                      style={{
                        backgroundColor: code.color,
                        color: contrastText(code.color),
                      }}
                    >
                      {code.short_code}
                    </span>
                  </span>
                ),
              }))}
            />
          </div>

          <div className="rounded-md border border-border/80 bg-muted/30 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between font-semibold text-foreground">
              <span>Balance preview</span>
              <span className="font-mono text-primary font-bold">
                {selectedCode?.label ?? "Leave"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-border/60">
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-xs text-muted-foreground uppercase">
                  Current
                </div>
                <div className="font-bold text-xs font-mono">
                  {balanceKnown ? `${codeBalance}d` : "—"}
                </div>
              </div>
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-xs text-muted-foreground uppercase">
                  Requested
                </div>
                <div className="font-bold text-xs font-mono text-primary">
                  {effectiveRequestedDays}d
                </div>
              </div>
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-xs text-muted-foreground uppercase">
                  Projected
                </div>
                <div
                  className={`font-bold text-xs font-mono ${
                    balanceKnown && balancePreview.exceedsBalance
                      ? "text-destructive-text font-black"
                      : "text-success-text"
                  }`}
                >
                  {balanceKnown ? `${balancePreview.projectedBalance}d` : "—"}
                </div>
              </div>
            </div>

            {formBalance.state === "error" && (
              <p role="alert" className="text-destructive-text font-medium">
                Couldn't load your leave balance.{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => balancesQuery.refetch()}
                >
                  Try again
                </button>
              </p>
            )}
            {formBalance.state === "missing" && (
              <p className="text-muted-foreground">
                No balance is recorded for {formBalance.year} yet. It is worked
                out when you submit.
              </p>
            )}
            {formBalance.state === "two_years" && (
              <p className="text-muted-foreground">
                These dates fall in two years. Each year's days come out of that
                year's balance.
              </p>
            )}

            {balanceKnown && balancePreview.exceedsBalance && (
              <div
                role="alert"
                className="flex items-start gap-1.5 text-xs text-destructive-text font-medium pt-1"
              >
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                <span>
                  You are asking for more days than your balance. If this leave
                  type checks balances, the request will be refused. Your
                  approver may approve the extra days only as Loss of Pay (LOP).
                </span>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="leave-note" className="text-xs">
              Reason{" "}
              {startDate && startDate < today ? (
                <span className="text-destructive-text font-semibold">
                  (required for past dates)
                </span>
              ) : (
                <span className="text-muted-foreground">(optional)</span>
              )}
            </Label>
            <Input
              id="leave-note"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-invalid={validation.errors.note ? true : undefined}
              aria-describedby={
                validation.errors.note ? "leave-note-error" : undefined
              }
              placeholder={
                startDate && startDate < today
                  ? "Reason for taking leave in the past"
                  : "Doctor visit, vacation, personal..."
              }
              className="h-8 text-xs"
            />
            <FieldError id="leave-note-error">
              {validation.errors.note}
            </FieldError>
          </div>
        </div>

        <SheetFooter className="mt-6 pt-3 border-t border-border flex sm:justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={handleSubmit}
            loading={submitting}
            disabled={!validation.valid || submitting}
            className="gap-1.5"
          >
            Submit leave request
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
