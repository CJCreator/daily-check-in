import { useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Input } from "@/components/ui/input";
import { useOnboardingMutations } from "@/features/onboarding/hooks/useOnboarding";
import { daysBetween } from "@/lib/documents";
import { formatDateIst } from "@/lib/format";
import { PROBATION_LABELS } from "@/lib/onboarding-checklist";
import type { ProbationRow } from "@/lib/onboarding-checklist.functions";

function EndChip({ end, today }: { end: string | null; today: string }) {
  if (!end) return <StatusChip tone="neutral" label="No end date" />;
  const left = daysBetween(today, end);
  if (left < 0)
    return <StatusChip tone="destructive" label={`Overdue by ${-left} days`} />;
  if (left === 0) return <StatusChip tone="warning" label="Ends today" />;
  if (left <= 14)
    return <StatusChip tone="warning" label={`${left} days left`} />;
  return <StatusChip tone="neutral" label={`${left} days left`} />;
}

function ExtendForm({ person }: { person: ProbationRow }) {
  const { decideProbation } = useOnboardingMutations();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  if (!open)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={() => setOpen(true)}
      >
        Extend probation
      </Button>
    );
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="date"
        aria-label={`New probation end date for ${person.name}`}
        className="h-7 w-36 text-xs"
        value={date}
        min={person.probation_end_date ?? undefined}
        onChange={(e) => setDate(e.target.value)}
      />
      <Button
        size="sm"
        className="h-7 text-xs"
        disabled={!date || decideProbation.isPending}
        onClick={() =>
          decideProbation.mutate(
            {
              data: {
                employeeId: person.id,
                action: "extend",
                newEndDate: date,
              },
            },
            { onSuccess: () => setOpen(false) },
          )
        }
      >
        Save
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={() => setOpen(false)}
      >
        Cancel
      </Button>
    </div>
  );
}

export function ProbationPanel({
  people,
  today,
  canManage,
}: {
  people: ProbationRow[];
  today: string;
  canManage: boolean;
}) {
  const { decideProbation } = useOnboardingMutations();
  const [confirming, setConfirming] = useState<ProbationRow | null>(null);
  return (
    <>
      <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
        <table className="w-full text-xs">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">Person</th>
              <th className="px-4 py-2.5 text-left font-medium">Joined</th>
              <th className="px-4 py-2.5 text-left font-medium">
                Probation ends
              </th>
              <th className="px-4 py-2.5 text-left font-medium">Status</th>
              {canManage && (
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {people.map((p) => (
              <tr key={p.id} className="hover:bg-muted/30">
                <td className="px-4 py-3">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-muted-foreground">
                    {p.employee_code ?? ""}
                  </div>
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {formatDateIst(p.join_date)}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {formatDateIst(p.probation_end_date)}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusChip
                      tone="info"
                      label={PROBATION_LABELS[p.probation_status]}
                    />
                    <EndChip end={p.probation_end_date} today={today} />
                  </div>
                </td>
                {canManage && (
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={decideProbation.isPending}
                        onClick={() => setConfirming(p)}
                      >
                        Confirm probation
                      </Button>
                      <ExtendForm person={p} />
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </DataTableFrame>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(o) => {
          if (!o) setConfirming(null);
        }}
        title={`Confirm ${confirming?.name ?? "this person"} as a permanent employee?`}
        description="Their probation will be marked as confirmed. You can't undo this from here."
        confirmLabel="Confirm probation"
        onConfirm={async () => {
          if (!confirming) return;
          await decideProbation.mutateAsync({
            data: { employeeId: confirming.id, action: "confirm" },
          });
        }}
      />
    </>
  );
}
