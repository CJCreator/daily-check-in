import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOnboardingMutations } from "@/features/onboarding/hooks/useOnboarding";
import type { OnboardingSettingsRow } from "@/lib/onboarding-checklist.functions";

/** Default probation length and reminder lead time. Editable only with policies.manage. */
export function SettingsPanel({
  settings,
  canEdit,
}: {
  settings: OnboardingSettingsRow;
  canEdit: boolean;
}) {
  const { saveSettings } = useOnboardingMutations();
  const [months, setMonths] = useState(String(settings.probation_months));
  const [days, setDays] = useState(String(settings.review_reminder_days));
  useEffect(() => {
    setMonths(String(settings.probation_months));
    setDays(String(settings.review_reminder_days));
  }, [settings.probation_months, settings.review_reminder_days]);

  return (
    <form
      className="flex flex-wrap items-end gap-4 rounded-md border bg-card p-4 text-card-foreground"
      onSubmit={(e) => {
        e.preventDefault();
        saveSettings.mutate({
          data: {
            probation_months: Number(months),
            review_reminder_days: Number(days),
          },
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="probation-months">Probation length (months)</Label>
        <Input
          id="probation-months"
          type="number"
          min={0}
          max={24}
          className="w-36"
          disabled={!canEdit}
          value={months}
          onChange={(e) => setMonths(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="review-days">Review reminder (days before end)</Label>
        <Input
          id="review-days"
          type="number"
          min={0}
          max={60}
          className="w-36"
          disabled={!canEdit}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </div>
      {canEdit ? (
        <Button type="submit" disabled={saveSettings.isPending}>
          Save settings
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">
          Only HR with policy access can change these.
        </p>
      )}
      <p className="basis-full text-xs text-muted-foreground">
        New hires get a probation end date this many months after their join
        date. A length of 0 means no probation.
      </p>
    </form>
  );
}
