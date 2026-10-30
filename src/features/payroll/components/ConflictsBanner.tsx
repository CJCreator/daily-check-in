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
  conflicts: any[];
  teamName: TeamNameFn;
  setSelectedId: (id: string) => void;
}

export function ConflictsBanner({ conflicts, teamName, setSelectedId }: Props) {
  return (
    <div
      role="alert"
      className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
    >
      <p className="font-semibold text-destructive">
        Overlapping pay periods — this run can't be finalized or published
      </p>
      <ul className="mt-2 space-y-1.5">
        {conflicts.map((c) => (
          <li
            key={c.otherRunId}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div>
              Clashes with the {c.otherStatus} {teamName(c.otherTeamId)} run (
              {c.otherStart} to {c.otherEnd})
              {c.employees.length > 0
                ? `: ${c.employees.map((e: { name: string }) => e.name).join(", ")} would be paid twice.`
                : " — it covers the same people and dates."}
            </div>
            {c.otherRunId && (
              <Button
                variant="outline"
                size="sm"
                className="h-6 text-xs px-2 shrink-0"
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
