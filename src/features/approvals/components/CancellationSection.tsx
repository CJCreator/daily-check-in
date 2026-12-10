import { Inbox } from "lucide-react";
import type { ReactNode } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { formatDayShortIst } from "@/lib/format";
import type { RequestWithEvents } from "@/lib/data";

import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
  type Setter,
} from "../helpers";
import type { QueueState } from "../hooks/useApprovalsData";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface CancellationSectionProps {
  queueState: QueueState;
  openCancellations: RequestWithEvents[];
  nameById: Map<string, string>;
  codeChip: (codeId: string) => ReactNode;
  cancelAct: ApprovalsActions["cancelAct"];
  setRejectDialogTarget: Setter<RejectDialogTarget | null>;
  setSelectedPresetReason: Setter<string>;
  setSingleRejectReason: Setter<string>;
}

export function CancellationSection({
  queueState,
  openCancellations,
  nameById,
  codeChip,
  cancelAct,
  setRejectDialogTarget,
  setSelectedPresetReason,
  setSingleRejectReason,
}: CancellationSectionProps) {
  const queueReady = !queueState.isPending && !queueState.isError;
  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Cancellation requests
        {queueReady ? ` (${openCancellations.length})` : ""}
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Employees who asked to cancel approved leave. The leave stays in force
        until you decide.
      </p>
      <div className="space-y-2.5">
        <QueryState
          query={{ ...queueState, data: openCancellations }}
          isEmpty={(items) => items.length === 0}
          empty={{
            icon: Inbox,
            heading: "No open cancellation requests",
            subtext:
              "When an employee asks to cancel approved leave, it will appear here.",
          }}
          className="rounded-md border border-dashed py-8"
        >
          {(items) =>
            items.map((request) => (
              <div
                key={request.id}
                className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {nameById.get(request.employee_id) ?? "Employee"}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {formatDayShortIst(request.date)}
                  </span>
                  {codeChip(request.code_id)}
                  <span className="inline-flex items-center rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text">
                    Cancellation requested
                  </span>
                  {request.cancellation_requested_by && (
                    <span className="text-xs text-muted-foreground">
                      Requested by{" "}
                      {nameById.get(request.cancellation_requested_by) ??
                        "Employee"}
                    </span>
                  )}
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={cancelAct.isPending}
                      onClick={() => {
                        setRejectDialogTarget({
                          requestId: request.id,
                          employeeName:
                            nameById.get(request.employee_id) ?? "Employee",
                          date: request.date,
                          isCancellation: true,
                        });
                        setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
                        setSingleRejectReason("");
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      disabled={cancelAct.isPending}
                      onClick={() =>
                        cancelAct.mutate({
                          requestId: request.id,
                          action: "approve",
                        })
                      }
                    >
                      Approve cancellation
                    </Button>
                  </div>
                </div>
                {request.note && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {request.note}
                  </p>
                )}
              </div>
            ))
          }
        </QueryState>
      </div>
    </>
  );
}
