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
import {
  codesQuery,
  holidaysQuery,
  meQuery,
  ownLeaveBalancesQuery,
} from "@/lib/data";
import { holidayDatesForEmployee } from "@/lib/holidays";
import { ownLeaveBalanceDays } from "@/lib/leave-balance-summary";
import { getTodayInIst, getCurrentYearInIst } from "@/lib/timezone";
import {
  getLeavePresetDates,
  calculateProjectedBalance,
  validateLeaveApplication,
  type LeavePreset,
} from "@/lib/leave-application";
import { weekOffTest } from "@/lib/week-off";
import { weekOffRulesQuery } from "@/lib/week-off.functions";
import { submitLeaveRequestRange } from "@/lib/approvals.functions";
import type { AttendanceSlot } from "@/lib/attendance";

export type LeaveRequestSheetProps = {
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
  const { data: balances = [] } = useQuery({
    ...ownLeaveBalancesQuery(employeeId),
    enabled: !!employeeId,
  });
  const { data: weekOffRules } = useQuery(weekOffRulesQuery);
  const { data: companyHolidays } = useQuery(holidaysQuery);
  // WP 6.8: the employee's own mandatory holidays (all locations plus their office).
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

  // Leave codes requiring approval (no generic half-day option added; HCL remains available)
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

  // Selected code metadata
  const selectedCode = useMemo(
    () => leaveCodes.find((c) => c.id === selectedCodeId) ?? null,
    [leaveCodes, selectedCodeId],
  );

  // Balance calculation
  const codeBalance = useMemo(() => {
    if (!selectedCode || !employeeId) return 0;
    return ownLeaveBalanceDays(
      balances,
      employeeId,
      selectedCode.id,
      getCurrentYearInIst(),
    );
  }, [balances, selectedCode, employeeId]);

  // Validation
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

  // Balance projection
  const effectiveRequestedDays =
    startDate === endDate && selectedSlot !== "full_day"
      ? 0.5
      : validation.workingDays;
  const balancePreview = useMemo(
    () => calculateProjectedBalance(codeBalance, effectiveRequestedDays),
    [codeBalance, effectiveRequestedDays],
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

      const daysCount =
        startDate === endDate && selectedSlot !== "full_day"
          ? 0.5
          : validation.workingDays;
      toast.success(
        `Leave request submitted for ${daysCount} working day${
          daysCount === 1 ? "" : "s"
        }!`,
      );
      announce("Leave request submitted");
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      const message = (err as Error).message;
      toast.error(message || "Failed to submit leave request");
      announce(message || "Failed to submit leave request", "assertive");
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
              <CalendarIcon className="size-4 text-primary" /> Apply for Leave
            </SheetTitle>
            <SheetDescription>
              Select dates, leave category, and preview your live balance before
              submission.
            </SheetDescription>
          </SheetHeader>

          {/* Preset Chips (1-tap selection) */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              Quick dates
            </Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => handlePresetClick("today")}
                className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                  activePreset === "today"
                    ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                    : "border-border/80 bg-background hover:bg-muted text-foreground"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handlePresetClick("tomorrow")}
                className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                  activePreset === "tomorrow"
                    ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                    : "border-border/80 bg-background hover:bg-muted text-foreground"
                }`}
              >
                Tomorrow
              </button>
              <button
                type="button"
                onClick={() => handlePresetClick("friday")}
                className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                  activePreset === "friday"
                    ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                    : "border-border/80 bg-background hover:bg-muted text-foreground"
                }`}
              >
                This Friday
              </button>
              <button
                type="button"
                onClick={() => handlePresetClick("monday")}
                className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                  activePreset === "monday"
                    ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                    : "border-border/80 bg-background hover:bg-muted text-foreground"
                }`}
              >
                Next Mon
              </button>
            </div>
          </div>

          {/* Date Range Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="leave-start" className="text-xs">
                Start Date
              </Label>
              <Input
                id="leave-start"
                type="date"
                min={joinDate}
                max={maxDate}
                value={startDate}
                onChange={(e) => handleDateChange("start", e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="leave-end" className="text-xs">
                End Date
              </Label>
              <Input
                id="leave-end"
                type="date"
                min={joinDate}
                max={maxDate}
                value={endDate}
                onChange={(e) => handleDateChange("end", e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* Inline Range Errors */}
          {validation.errors.dates && (
            <p className="text-xs text-destructive font-medium">
              {validation.errors.dates}
            </p>
          )}
          {validation.errors.rangeCap && (
            <p className="text-xs text-destructive font-medium">
              {validation.errors.rangeCap}
            </p>
          )}
          {validation.errors.workingDays && (
            <p className="text-xs text-destructive font-medium">
              {validation.errors.workingDays}
            </p>
          )}

          {/* Slot Selector for Single-Day Requests */}
          {startDate === endDate && (
            <div className="space-y-1.5" data-testid="leave-slot-selector">
              <Label className="text-xs font-semibold text-foreground">
                Day Slot
              </Label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  data-testid="leave-slot-full-day"
                  onClick={() => setSelectedSlot("full_day")}
                  className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                    selectedSlot === "full_day"
                      ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                      : "border-border/80 bg-background hover:bg-muted text-foreground"
                  }`}
                >
                  Full Day
                </button>
                <button
                  type="button"
                  data-testid="leave-slot-first-half"
                  onClick={() => setSelectedSlot("first_half")}
                  className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                    selectedSlot === "first_half"
                      ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                      : "border-border/80 bg-background hover:bg-muted text-foreground"
                  }`}
                >
                  1st Half
                </button>
                <button
                  type="button"
                  data-testid="leave-slot-second-half"
                  onClick={() => setSelectedSlot("second_half")}
                  className={`rounded-md border p-2 text-center text-xs transition-colors cursor-pointer ${
                    selectedSlot === "second_half"
                      ? "border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary"
                      : "border-border/80 bg-background hover:bg-muted text-foreground"
                  }`}
                >
                  2nd Half
                </button>
              </div>
            </div>
          )}

          {/* Leave Type Selector */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-foreground">
              Leave Category
            </Label>
            <div className="grid grid-cols-2 gap-2">
              {leaveCodes.map((code) => {
                const isSelected = selectedCodeId === code.id;
                return (
                  <button
                    key={code.id}
                    type="button"
                    onClick={() => setSelectedCodeId(code.id)}
                    className={`flex items-center justify-between rounded-md border p-2.5 text-left text-xs transition-all cursor-pointer ${
                      isSelected
                        ? "border-primary bg-primary/10 font-bold text-foreground ring-1 ring-primary"
                        : "border-border/80 bg-background hover:bg-muted text-foreground"
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{code.label}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {code.short_code}
                      </div>
                    </div>
                    <span
                      className="rounded px-1.5 py-0.5 text-[11px] font-bold"
                      style={{ backgroundColor: code.color, color: "#fff" }}
                    >
                      {code.short_code}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Balance Preview Card */}
          <div className="rounded-md border border-border/80 bg-muted/30 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between font-semibold text-foreground">
              <span>Live Balance Preview</span>
              <span className="font-mono text-primary font-bold">
                {selectedCode?.label ?? "Leave"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-border/60">
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-[11px] text-muted-foreground uppercase">
                  Current
                </div>
                <div className="font-bold text-xs font-mono">
                  {codeBalance}d
                </div>
              </div>
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-[11px] text-muted-foreground uppercase">
                  Requested
                </div>
                <div className="font-bold text-xs font-mono text-primary">
                  {validation.workingDays}d
                </div>
              </div>
              <div className="rounded bg-background p-1.5 border border-border/60">
                <div className="text-[11px] text-muted-foreground uppercase">
                  Projected
                </div>
                <div
                  className={`font-bold text-xs font-mono ${
                    balancePreview.exceedsBalance
                      ? "text-destructive font-black"
                      : "text-emerald-700 dark:text-emerald-400"
                  }`}
                >
                  {balancePreview.projectedBalance}d
                </div>
              </div>
            </div>

            {balancePreview.exceedsBalance && (
              <div className="flex items-center gap-1.5 text-xs text-destructive font-medium pt-1">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>
                  Requested days exceed your current available balance.
                </span>
              </div>
            )}
          </div>

          {/* Note Input (Required for past dates) */}
          <div className="space-y-1.5">
            <Label htmlFor="leave-note" className="text-xs">
              Reason / Explanatory Note{" "}
              {startDate && startDate < today ? (
                <span className="text-destructive font-semibold">
                  (Required for past dates)
                </span>
              ) : (
                <span className="text-muted-foreground">(Optional)</span>
              )}
            </Label>
            <Input
              id="leave-note"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                startDate && startDate < today
                  ? "Reason required for past-dated absence"
                  : "Doctor visit, vacation, personal..."
              }
              className="h-8 text-xs"
            />
            {validation.errors.note && (
              <p className="text-xs text-destructive font-medium">
                {validation.errors.note}
              </p>
            )}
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
            disabled={!validation.valid || submitting}
            className="gap-1.5"
          >
            Submit Leave Request
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
