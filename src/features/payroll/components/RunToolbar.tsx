import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Download, MoreHorizontal, Trash2 } from "lucide-react";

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

import { formatDateIst } from "@/lib/format";
import { monthLabel } from "@/lib/month";
import { type PayrollRun, type Payslip } from "@/lib/payroll";
import {
  finalizeBlockedReason,
  paymentBatchesQueryKey,
  publishBlockedReason,
  type TeamNameFn,
} from "../helpers";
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
  onOpenReopen: () => void;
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
  onOpenReopen,
  onOpenDelete,
  handleExportRegister,
  handleExportBank,
  handleExportReport,
}: Props) {
  const queryClient = useQueryClient();
  const isFinal =
    selected.status === "finalized" || selected.status === "published";
  const hasPayslips = payslips.length > 0;
  const finalizeReason = finalizeBlockedReason(
    selected,
    payslips.length,
    hasConflicts,
  );
  const publishReason = publishBlockedReason(hasConflicts);
  const blockedReason =
    selected.status === "draft"
      ? finalizeReason
      : selected.status === "finalized"
        ? publishReason
        : null;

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
            disabled={actionPending || finalizeReason !== null}
            aria-describedby={finalizeReason ? "run-action-reason" : undefined}
          >
            Finalize run
          </Button>
        </>
      )}
      {selected.status === "finalized" && (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenReopen()}
            disabled={actionPending}
          >
            Reopen draft
          </Button>
          <Button
            size="sm"
            onClick={() => onOpenPublish()}
            disabled={actionPending || publishReason !== null}
            aria-describedby={publishReason ? "run-action-reason" : undefined}
          >
            Publish payslips
          </Button>
        </>
      )}
      {selected.status === "published" && (
        <StatusChip
          status="published"
          label={
            selected.published_at
              ? `Published on ${formatDateIst(selected.published_at)}`
              : "Published"
          }
        />
      )}

      {hasPayslips && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={isExportingBank || isExportingReport}
            >
              <Download className="mr-1.5 size-4" /> Downloads
              <ChevronDown className="ml-1.5 size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={() => handleExportRegister()}>
              Payroll register
            </DropdownMenuItem>
            {isFinal && (
              <>
                <DropdownMenuItem
                  onSelect={async () => {
                    // The handler shows its own success or error message.
                    await handleExportBank();
                    void queryClient.invalidateQueries({
                      queryKey: paymentBatchesQueryKey(selected.id),
                    });
                  }}
                >
                  Bank payout file
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Statutory working papers</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => handleExportReport("ecr")}>
                  ECR working paper (text)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleExportReport("esic")}>
                  ESIC working paper (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleExportReport("pt")}>
                  PT working papers by state (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => handleExportReport("form24q")}
                >
                  24Q working paper (CSV)
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => handleExportReport("summary")}
                >
                  Run summary (JSON)
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <Button variant="ghost" size="sm" asChild>
        <Link to="/pilot-reconciliation">Compare payable days</Link>
      </Button>

      {selected.status === "draft" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="More actions">
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              className="text-destructive-text focus:text-destructive-text"
              disabled={deletePending}
              onSelect={() => onOpenDelete()}
            >
              <Trash2 className="mr-2 size-4" />
              Delete draft run
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {blockedReason && (
        <p
          id="run-action-reason"
          className="basis-full text-xs text-muted-foreground"
        >
          {blockedReason}
        </p>
      )}

      {isFinal && hasPayslips && (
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
