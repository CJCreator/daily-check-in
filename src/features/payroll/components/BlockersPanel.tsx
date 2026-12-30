import { Link } from "@tanstack/react-router";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import type { RunBlocker } from "@/lib/blockers.server";

interface Props {
  blockers: RunBlocker[];
  overrideSalary: { isPending: boolean; mutate: (employeeId: string) => void };
  forceLop: { isPending: boolean; mutate: (leaveRequestId: string) => void };
  confirmNoSalary: {
    isPending: boolean;
    mutate: (employeeId: string) => void;
  };
}

export function BlockersPanel({
  blockers,
  overrideSalary,
  forceLop,
  confirmNoSalary,
}: Props) {
  // Missing attendance holds finalizing only; the other items hold calculation.
  const onlyAttendance = blockers.every((b) => b.kind === "no_attendance");
  return (
    <section className="mb-4 rounded-md border border-warning/30 bg-warning/10 p-3.5 text-xs text-foreground shadow-none">
      <h3 className="text-sm font-semibold text-foreground">
        {plural(blockers.length, "item")} to sort out before{" "}
        {onlyAttendance ? "finalizing" : "calculation"}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Resolve pending leave requests, leave cancellations or missing employee
        salaries. Pending leave and missing salaries can also be overridden.
        Someone with no approved attendance holds finalizing until you confirm
        they get no salary.
      </p>
      <ul className="mt-3 space-y-2">
        {blockers.map((blocker) => (
          <li
            key={blocker.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-warning/20 pt-2 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground">
                {blocker.employee_name}
              </span>
              <StatusChip status={blocker.kind} />
              {blocker.suggestedActionLabel && (
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium ${
                    blocker.suggestedAction === "override_and_proceed"
                      ? "border-info/40 bg-info/10 text-info-text"
                      : blocker.suggestedAction === "must_resolve_first"
                        ? "border-destructive/40 bg-destructive/10 text-destructive-text"
                        : "border-warning/40 bg-warning/10 text-warning-text"
                  }`}
                >
                  {blocker.suggestedActionLabel}
                </span>
              )}
              <span className="text-muted-foreground">{blocker.reason}</span>
            </div>
            {blocker.kind === "no_attendance" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={confirmNoSalary.isPending}
                onClick={() => confirmNoSalary.mutate(blocker.employee_id)}
              >
                Confirm no salary
              </Button>
            ) : blocker.kind === "missing_salary" ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={overrideSalary.isPending}
                  onClick={() => overrideSalary.mutate(blocker.employee_id)}
                >
                  Allow zero salary
                </Button>
                <Link
                  to="/employees"
                  className="text-xs text-primary underline hover:text-primary/80"
                >
                  Edit in People
                </Link>
              </div>
            ) : blocker.kind === "pending_cancellation" ? (
              <Link
                to="/approvals"
                className="text-xs text-primary underline hover:text-primary/80"
              >
                Open Approvals
              </Link>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={forceLop.isPending}
                onClick={() => forceLop.mutate(blocker.id)}
              >
                Record as Loss of Pay (LOP)
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
