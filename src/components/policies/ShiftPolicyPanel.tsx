import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_SHIFT, shiftSettingsQuery, shortTime } from "@/lib/worktime";

/** Organization shift standards (moved from the Work Hours dashboard, behavior unchanged). */
export function ShiftPolicyPanel() {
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

  const saveSettings = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("work_shift_settings")
        .update({
          start_time: shortTime(orgStart ?? settings.start_time),
          end_time: shortTime(orgEnd ?? settings.end_time),
          max_daily_hours: Number(maxHours ?? settings.max_daily_hours),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-shift-settings"] });
      toast.success("Standard shift timings updated.");
      setOrgStart(null);
      setOrgEnd(null);
      setMaxHours(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="rounded-md border bg-card p-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Organization Shift Standards &amp; Overtime Rules
          </h3>
          <p className="text-xs text-muted-foreground">
            Applies organization-wide to all employees who do not have custom
            personal shift overrides.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 pt-1">
        <div>
          <Label className="text-xs" htmlFor="org-shift-start">
            Standard Start
          </Label>
          <Input
            id="org-shift-start"
            type="time"
            className="h-8 w-32 text-xs"
            aria-label="Organisation standard shift start time"
            value={shortTime(orgStart ?? settings.start_time)}
            onChange={(e) => setOrgStart(e.target.value)}
          />
        </div>
        <div>
          <Label className="text-xs" htmlFor="org-shift-end">
            Standard End
          </Label>
          <Input
            id="org-shift-end"
            type="time"
            className="h-8 w-32 text-xs"
            aria-label="Organisation standard shift end time"
            value={shortTime(orgEnd ?? settings.end_time)}
            onChange={(e) => setOrgEnd(e.target.value)}
          />
        </div>
        <div>
          <Label className="text-xs" htmlFor="org-shift-cap">
            Daily Cap (Hours)
          </Label>
          <Input
            id="org-shift-cap"
            type="number"
            step="0.5"
            min="1"
            max="24"
            className="h-8 w-32 text-xs"
            aria-label="Organisation daily hours cap"
            value={maxHours ?? String(settings.max_daily_hours)}
            onChange={(e) => setMaxHours(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          disabled={saveSettings.isPending || !dirty}
          onClick={() => saveSettings.mutate()}
          className="h-8 text-xs"
        >
          Save Shift Standards
        </Button>
      </div>
    </div>
  );
}
