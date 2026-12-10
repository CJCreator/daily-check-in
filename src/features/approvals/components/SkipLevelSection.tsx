import type { ReactNode } from "react";

import { RequestHistory } from "@/components/RequestHistory";
import { StagePanel } from "@/components/StagePanel";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { formatDayShortIst } from "@/lib/format";
import { resolveVisibleStatus } from "@/lib/approval";
import type { RequestWithEvents } from "@/lib/data";

import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
  type Setter,
  type StageViews,
} from "../helpers";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface SkipLevelSectionProps {
  skipLevel: RequestWithEvents[];
  nameById: Map<string, string>;
  codeChip: (codeId: string) => ReactNode;
  viewsFor: (request: RequestWithEvents) => StageViews;
  actOverride: ApprovalsActions["actOverride"];
  handleApproveWithDeferredUndo: ApprovalsActions["handleApproveWithDeferredUndo"];
  setRejectDialogTarget: Setter<RejectDialogTarget | null>;
  setSelectedPresetReason: Setter<string>;
  setSingleRejectReason: Setter<string>;
}

/** Team members who list the viewer as skip-level manager; only rendered when there are some. */
export function SkipLevelSection({
  skipLevel,
  nameById,
  codeChip,
  viewsFor,
  actOverride,
  handleApproveWithDeferredUndo,
  setRejectDialogTarget,
  setSelectedPresetReason,
  setSingleRejectReason,
}: SkipLevelSectionProps) {
  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Skip-level team members
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Team members listing you as their skip-level manager. You can step in to
        approve or reject at any stage.
      </p>
      <div className="space-y-2.5">
        {skipLevel.map((request) => (
          <div
            key={request.id}
            className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none transition-all duration-150"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">
                {nameById.get(request.employee_id) ?? "Employee"}
              </span>
              <span className="tabular-nums text-xs text-muted-foreground">
                {formatDayShortIst(request.date)}
              </span>
              {codeChip(request.code_id)}
              <StatusChip
                status={resolveVisibleStatus(request.status, request.events)}
              />
              <StatusChip status="skip_level_override" />
              <div className="ml-auto flex gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={actOverride.isPending}
                  onClick={() => {
                    setRejectDialogTarget({
                      requestId: request.id,
                      employeeName:
                        nameById.get(request.employee_id) ?? "Employee",
                      date: request.date,
                      isOverride: true,
                    });
                    setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
                    setSingleRejectReason("");
                  }}
                >
                  Reject request
                </Button>
                <Button
                  size="sm"
                  disabled={actOverride.isPending}
                  onClick={() =>
                    handleApproveWithDeferredUndo(request.id, request, true)
                  }
                >
                  Approve request
                </Button>
              </div>
            </div>
            {request.note && (
              <p className="mt-2 text-sm text-muted-foreground">
                {request.note}
              </p>
            )}
            <div className="mt-2">
              <StagePanel
                views={viewsFor(request)}
                nameOf={(id) =>
                  id ? (nameById.get(id) ?? "Someone") : "System"
                }
                compact
              />
            </div>
            <div className="mt-2">
              <RequestHistory
                events={request.events}
                nameOf={(id) =>
                  id ? (nameById.get(id) ?? "Someone") : "System"
                }
              />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
