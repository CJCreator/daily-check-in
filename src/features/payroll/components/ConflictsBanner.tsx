import { Button } from "@/components/ui/button";
import { formatDateIst } from "@/lib/format";

import type { PayPeriodConflict } from "@/lib/payroll-overlap";

import type { TeamNameFn } from "../helpers";

interface Props {
  conflicts: PayPeriodConflict[];
  teamName: TeamNameFn;
  setSelectedId: (id: string) => void;
}

export function ConflictsBanner({ conflicts, teamName, setSelectedId }: Props) {
  return (
    <div
      role="alert"
      className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
    >
      <p className="font-semibold text-destructive-text">
        Overlapping pay periods — this run can't be finalized or published
      </p>
      <ul className="mt-2 space-y-1.5">
        {conflicts.map((c) => (
          <li
            key={c.otherRunId}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div>
              Overlaps the {c.otherStatus} {teamName(c.otherTeamId)} run (
              {formatDateIst(c.otherStart)} to {formatDateIst(c.otherEnd)})
              {c.employees.length > 0
                ? `: ${c.employees.map((e: { name: string }) => e.name).join(", ")} would be paid twice.`
                : " — it covers the same people and dates."}
            </div>
            {c.otherRunId && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => setSelectedId(c.otherRunId)}
              >
                Open conflicting run
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-muted-foreground">
        Remove the duplicate run before continuing.
      </p>
    </div>
  );
}
