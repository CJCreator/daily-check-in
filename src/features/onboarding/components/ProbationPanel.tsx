import { useState } from "react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Input } from "@/components/ui/input";
import { useOnboardingMutations } from "@/features/onboarding/hooks/useOnboarding";
import { daysBetween } from "@/lib/documents";
import { PROBATION_LABELS } from "@/lib/onboarding-checklist";
import type { ProbationRow } from "@/lib/onboarding-checklist.functions";

function EndChip({ end, today }: { end: string | null; today: string }) {
  if (!end) return <StatusChip variant="neutral" label="No end date" />;
  const left = daysBetween(today, end);
  if (left < 0)
    return <StatusChip variant="danger" label={`Overdue by ${-left} days`} />;
  if (left === 0) return <StatusChip variant="warning" label="Ends today" />;
  if (left <= 14)
    return <StatusChip variant="warning" label={`${left} days left`} />;
  return <StatusChip variant="neutral" label={`${left} days left`} />;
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
        Extend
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
  return (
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
              <td className="px-4 py-3 tabular-nums">{p.join_date ?? ""}</td>
              <td className="px-4 py-3 tabular-nums">
                {p.probation_end_date ?? ""}
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusChip
                    variant="info"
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
                      onClick={() =>
                        decideProbation.mutate({
                          data: { employeeId: p.id, action: "confirm" },
                        })
                      }
                    >
                      Confirm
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
  );
}
