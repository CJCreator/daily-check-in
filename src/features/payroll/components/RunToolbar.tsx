import { useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Trash2 } from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { monthLabel } from "@/lib/month";
import { type PayrollRun, type Payslip } from "@/lib/payroll";
import { paymentBatchesQueryKey, type TeamNameFn } from "../helpers";
import { OneTimeEarningsPanel } from "./OneTimeEarningsPanel";
import { PaymentBatchPanel } from "./PaymentBatchPanel";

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
  handleExportBank: () => void | Promise<void>;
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
  const queryClient = useQueryClient();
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

      {selected &&
        (selected.status === "finalized" || selected.status === "published") &&
        payslips.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={isExportingBank}
            onClick={async () => {
              // The handler shows its own success or error message.
              await handleExportBank();
              void queryClient.invalidateQueries({
                queryKey: paymentBatchesQueryKey(selected.id),
              });
            }}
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
                <FileText className="mr-1.5 size-4" /> Statutory working papers
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Compliance Returns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => handleExportReport("ecr")}>
                ECR working paper (text)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("esic")}>
                ESIC working paper (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("pt")}>
                PT working papers by state (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportReport("form24q")}>
                24Q working paper (CSV)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => handleExportReport("summary")}>
                Run Audit Summary (JSON)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      {(selected.status === "finalized" || selected.status === "published") &&
        payslips.length > 0 && (
          <div className="basis-full">
            <PaymentBatchPanel runId={selected.id} />
          </div>
        )}
      <div className="basis-full">
        <OneTimeEarningsPanel
          key={selected.id}
          selected={selected}
          payslips={payslips}
          onRecalculate={onRecalculate}
        />
      </div>
    </div>
  );
}
