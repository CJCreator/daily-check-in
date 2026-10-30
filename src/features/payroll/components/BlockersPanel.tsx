import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ListPlus,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDays } from "@/lib/attendance";
import { monthLabel } from "@/lib/month";
import {
  formatMoney,
  PAYSLIP_DAY_COLUMNS,
  type CustomDeductionItem,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";
import type { PayslipTotals, TeamNameFn } from "../helpers";

interface Props {
  blockers: any[];
  overrideSalary: { isPending: boolean; mutate: (employeeId: string) => void };
  forceLop: { isPending: boolean; mutate: (leaveRequestId: string) => void };
}

export function BlockersPanel({ blockers, overrideSalary, forceLop }: Props) {
  return (
    <section className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-300 shadow-none">
      <h3 className="text-sm font-semibold text-foreground">
        {blockers.length} item(s) require attention before calculation
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Resolve pending leave requests or missing employee salaries, or
        authorize an override.
      </p>
      <ul className="mt-3 space-y-2">
        {blockers.map((blocker: any) => (
          <li
            key={blocker.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-2 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground">
                {blocker.employee_name}
              </span>
              <StatusChip status={blocker.kind} />
              {blocker.suggestedActionLabel && (
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                    blocker.suggestedAction === "override_and_proceed"
                      ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400"
                      : blocker.suggestedAction === "must_resolve_first"
                        ? "border-destructive/40 bg-destructive/10 text-destructive"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-400"
                  }`}
                >
                  {blocker.suggestedActionLabel}
                </span>
              )}
              <span className="text-muted-foreground">{blocker.reason}</span>
            </div>
            {blocker.kind === "missing_salary" ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={overrideSalary.isPending}
                  onClick={() => overrideSalary.mutate(blocker.employee_id)}
                >
                  Authorize Zero Salary
                </Button>
                <Link
                  to="/employees"
                  className="text-xs text-primary underline hover:text-primary/80"
                >
                  Edit in People
                </Link>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={forceLop.isPending}
                onClick={() => forceLop.mutate(blocker.id)}
              >
                Record as Loss of Pay
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
