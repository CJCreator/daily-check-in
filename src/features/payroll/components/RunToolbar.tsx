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
  selected: PayrollRun;
  payslips: Payslip[];
  teamName: TeamNameFn;
  hasConflicts: boolean;
  actionPending: boolean;
  deletePending: boolean;
  isExportingBank: boolean;
  isExportingReport: boolean;
  onRecalculate: () => void;
  onOpenFinalize: () => void;
  onOpenPublish: () => void;
  onOpenDelete: () => void;
  handleExportRegister: () => void;
  handleExportBank: () => void;
  handleExportReport: (
    type: "ecr" | "esic" | "pt" | "form24q" | "summary",
  ) => void;
}

export function RunToolbar({
  selected,
  payslips,
  teamName,
  hasConflicts,
  actionPending,
  deletePending,
  isExportingBank,
  isExportingReport,
  onRecalculate,
  onOpenFinalize,
  onOpenPublish,
  onOpenDelete,
  handleExportRegister,
  handleExportBank,
  handleExportReport,
}: Props) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="mr-auto">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {monthLabel(selected.period_start.slice(0, 7))} —{" "}
          {teamName(selected.team_id)}
        </h2>
      </div>
      {selected.status === "draft" && (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onRecalculate()}
            disabled={actionPending}
          >
            Recalculate wages
          </Button>
          <Button
            size="sm"
            onClick={() => onOpenFinalize()}
            disabled={actionPending || payslips.length === 0 || hasConflicts}
          >
            Finalize payroll run
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive-text hover:bg-destructive/10"
            onClick={() => onOpenDelete()}
            disabled={deletePending}
          >
            <Trash2 className="mr-1.5 size-4" />
            Delete draft
          </Button>
        </>
      )}
      {selected.status === "finalized" && (
        <Button
          size="sm"
          onClick={() => onOpenPublish()}
          disabled={actionPending || hasConflicts}
        >
          Publish payslips
        </Button>
      )}
      {selected.status === "published" && (
        <StatusChip
          status="published"
          label={`Published on ${selected.published_at?.slice(0, 10)}`}
        />
      )}
      {payslips.length > 0 && (
        <Button variant="outline" size="sm" onClick={handleExportRegister}>
          <Download className="mr-1.5 size-4" /> Export Register
        </Button>
      )}

      {selected && payslips.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          disabled={isExportingBank}
          onClick={handleExportBank}
        >
          <Download className="mr-1.5 size-4" /> Export Bank Payout
        </Button>
      )}

      {selected &&
        (selected.status === "finalized" || selected.status === "published") &&
        payslips.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={isExportingReport}>
                <FileText className="mr-1.5 size-4" /> Statutory Reports
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Compliance Returns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => handleExportReport("ecr")}>
                EPFO ECR Text (#~#)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("esic")}>
                ESIC Return (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("pt")}>
                Karnataka PT Form 5 (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("form24q")}>
                Form 24Q Annexure-II (CSV)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => handleExportReport("summary")}>
                Run Audit Summary (JSON)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
    </div>
  );
}
