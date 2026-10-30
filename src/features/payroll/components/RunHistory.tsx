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
  runs: PayrollRun[];
  runId: string | null;
  teamName: TeamNameFn;
  setSelectedId: (id: string) => void;
}

export function RunHistory({ runs, runId, teamName, setSelectedId }: Props) {
  return (
    <div className="flex lg:flex-col overflow-x-auto gap-2 lg:gap-1 pb-2 lg:pb-0">
      {runs.map((run) => (
        <button
          key={run.id}
          onClick={() => setSelectedId(run.id)}
          className={`shrink-0 lg:w-full rounded-md border border-border px-3 py-2 text-left text-xs transition-colors hover:bg-accent ${
            run.id === runId
              ? "bg-accent font-medium border-primary/40"
              : "bg-card shadow-none"
          }`}
        >
          <div className="font-medium">
            {monthLabel(run.period_start.slice(0, 7))}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="truncate max-w-[100px]">
              {teamName(run.team_id)}
            </span>
            <StatusChip status={run.status} />
          </div>
        </button>
      ))}
    </div>
  );
}
