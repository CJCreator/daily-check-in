import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { useReportDirty } from "@/components/policies/dirty";
import { FieldError } from "@/components/ui/field-error";
import { toastError } from "@/lib/friendly-error";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveShiftStandards, validateShiftTimes } from "@/lib/shift.functions";
import { DEFAULT_SHIFT, shiftSettingsQuery, shortTime } from "@/lib/worktime";

/** Organization shift standards (moved from the Work Hours dashboard, behavior unchanged). */
export function ShiftPolicyPanel({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);

  const [orgStart, setOrgStart] = useState<string | null>(null);
  const [orgEnd, setOrgEnd] = useState<string | null>(null);
  const [maxHours, setMaxHours] = useState<string | null>(null);

  const dirty =
    (orgStart !== null &&
      shortTime(orgStart) !== shortTime(settings.start_time)) ||
    (orgEnd !== null && shortTime(orgEnd) !== shortTime(settings.end_time)) ||
    (maxHours !== null &&
      Number(maxHours) !== Number(settings.max_daily_hours));

  useReportDirty(dirty, onDirtyChange);

  const startValue = shortTime(orgStart ?? settings.start_time);
  const endValue = shortTime(orgEnd ?? settings.end_time);
  const capValue = maxHours ?? String(settings.max_daily_hours);
  const timeError = validateShiftTimes(startValue, endValue);
  const capNumber = Number(capValue);
  const capError =
    capValue.trim() === "" || !(capNumber >= 1 && capNumber <= 24)
      ? "Enter a number of hours between 1 and 24."
      : null;

  const saveStandards = useServerFn(saveShiftStandards);

  const saveSettings = useMutation({
    mutationFn: async () => {
      await saveStandards({
        data: {
          startTime: shortTime(orgStart ?? settings.start_time),
          endTime: shortTime(orgEnd ?? settings.end_time),
          maxDailyHours: Number(maxHours ?? settings.max_daily_hours),
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-shift-settings"] });
      toast.success("Standard shift timings updated.");
      setOrgStart(null);
      setOrgEnd(null);
      setMaxHours(null);
    },
    onError: (e) => toastError(e, "Could not save shift hours."),
  });

  return (
    <div className="rounded-md border bg-card p-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Standard shift hours
          </h3>
          <p className="text-xs text-muted-foreground">
            Applies to everyone who does not have their own shift times.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 pt-1">
        <div>
          <Label className="text-xs" htmlFor="org-shift-start">
            Shift start
          </Label>
          <Input
            id="org-shift-start"
            type="time"
            className="h-8 w-32 text-xs"
            aria-invalid={!!timeError}
            aria-describedby={timeError ? "org-shift-err" : undefined}
            value={startValue}
            onChange={(e) => setOrgStart(e.target.value)}
          />
        </div>
        <div>
          <Label className="text-xs" htmlFor="org-shift-end">
            Shift end
          </Label>
          <Input
            id="org-shift-end"
            type="time"
            className="h-8 w-32 text-xs"
            aria-invalid={!!timeError}
            aria-describedby={timeError ? "org-shift-err" : undefined}
            value={endValue}
            onChange={(e) => setOrgEnd(e.target.value)}
          />
        </div>
        <div>
          <Label className="text-xs" htmlFor="org-shift-cap">
            Daily hours cap
          </Label>
          <Input
            id="org-shift-cap"
            type="number"
            step="0.5"
            min="1"
            max="24"
            className="h-8 w-32 text-xs"
            aria-invalid={!!capError}
            aria-describedby={
              capError ? "org-shift-cap-err" : "org-shift-cap-help"
            }
            value={capValue}
            onChange={(e) => setMaxHours(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          loading={saveSettings.isPending}
          disabled={
            saveSettings.isPending || !dirty || !!timeError || !!capError
          }
          onClick={() => saveSettings.mutate()}
          className="h-8 text-xs"
        >
          Save shift hours
        </Button>
      </div>
      <FieldError id="org-shift-err" className="mt-2">
        {timeError}
      </FieldError>
      <FieldError id="org-shift-cap-err" className="mt-2">
        {capError}
      </FieldError>
      <p id="org-shift-cap-help" className="mt-2 text-xs text-muted-foreground">
        The daily cap is the most hours counted for one day when someone forgets
        to check out. It does not set overtime pay.
      </p>
    </div>
  );
}
