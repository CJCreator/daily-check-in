import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCheck, CheckSquare, Inbox } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

import { RequestHistory } from "@/components/RequestHistory";
import { QueryState } from "@/components/QueryState";
import { StagePanel } from "@/components/StagePanel";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resolveVisibleStatus } from "@/lib/approval";
import { weightOf } from "@/lib/attendance";
import {
  codesQuery,
  meQuery,
  leaveBalancesQuery,
  type RequestWithEvents,
} from "@/lib/data";
import { formatDayShortIst } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { cn } from "@/lib/utils";

import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
  type Setter,
  type StageViews,
  type WaitingItem,
} from "../helpers";
import type { QueueState } from "../hooks/useApprovalsData";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface WaitingSectionProps {
  queueState: QueueState;
  visibleWaiting: WaitingItem[];
  bulkMode: boolean;
  setBulkMode: Setter<boolean>;
  selectedIds: Set<string>;
  setSelectedIds: Setter<Set<string>>;
  open: string | null;
  setOpen: Setter<string | null>;
  focusedIndex: number;
  setFocusedIndex: Setter<number>;
  deepLinkRequestId: string | undefined;
  nameById: Map<string, string>;
  viewsFor: (request: RequestWithEvents) => StageViews;
  checkCoverageConflict: (req: {
    employee_id: string;
    date: string;
  }) => boolean;
  policyAdvisoryFor: (request: {
    employee_id: string;
    code_id: string;
    date: string;
  }) => string | null;
  codeChip: (codeId: string) => ReactNode;
  act: ApprovalsActions["act"];
  batchAct: ApprovalsActions["batchAct"];
  handleApproveWithDeferredUndo: ApprovalsActions["handleApproveWithDeferredUndo"];
  setApproveAllDialogOpen: Setter<boolean>;
  setBatchModalOpen: Setter<boolean>;
  setRejectDialogTarget: Setter<RejectDialogTarget | null>;
  setSelectedPresetReason: Setter<string>;
  setSingleRejectReason: Setter<string>;
  toggleSelect: (id: string) => void;
  selectAll: () => void;
  selectAllRoutine: () => void;
  deselectAll: () => void;
}

export function WaitingSection({
  queueState,
  visibleWaiting,
  bulkMode,
  setBulkMode,
  selectedIds,
  setSelectedIds,
  open,
  setOpen,
  focusedIndex,
  setFocusedIndex,
  deepLinkRequestId,
  nameById,
  viewsFor,
  checkCoverageConflict,
  policyAdvisoryFor,
  codeChip,
  act,
  batchAct,
  handleApproveWithDeferredUndo,
  setApproveAllDialogOpen,
  setBatchModalOpen,
  setRejectDialogTarget,
  setSelectedPresetReason,
  setSingleRejectReason,
  toggleSelect,
  selectAll,
  selectAllRoutine,
  deselectAll,
}: WaitingSectionProps) {
  const [convertToLwpById, setConvertToLwpById] = useState<
    Record<string, boolean>
  >({});
  // One comment per request, keyed by request id, so a note typed on one card
  // can never be sent with another card's decision.
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const { data: balances = [] } = useQuery(leaveBalancesQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: me } = useQuery(meQuery);
  const myEmployeeId = me?.employee?.id;
  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const queueReady = !queueState.isPending && !queueState.isError;
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          Waiting for your decision
          {queueReady ? ` (${visibleWaiting.length})` : ""}
        </h2>
        {visibleWaiting.length > 0 && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={batchAct.isPending}
              onClick={() => setApproveAllDialogOpen(true)}
              className="h-7 text-xs gap-1.5 font-medium cursor-pointer"
            >
              <CheckCheck className="size-3.5" />
              Approve all ({visibleWaiting.length})
            </Button>
            <Button
              variant={bulkMode ? "secondary" : "outline"}
              size="sm"
              onClick={() => {
                const next = !bulkMode;
                setBulkMode(next);
                if (!next) setSelectedIds(new Set());
              }}
              className="h-7 text-xs gap-1.5 cursor-pointer"
            >
              <CheckSquare className="size-3.5" />
              {bulkMode ? "Exit selection" : "Select specific"}
            </Button>
          </div>
        )}
      </div>

      {/* Bulk Action Toolbar */}
      {bulkMode && visibleWaiting.length > 0 && (
        <div className="mb-3 rounded-md border border-primary/30 bg-primary/5 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">Select mode</span>
              <span className="text-muted-foreground">
                ({selectedIds.size} of {visibleWaiting.length} selected)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={selectAll}
                className="h-7 text-xs px-2"
              >
                Select all
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={selectAllRoutine}
                className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
              >
                Select routine
              </Button>
              {selectedIds.size > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={deselectAll}
                  className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
                >
                  Clear
                </Button>
              )}
              <div className="h-4 w-px bg-border mx-1" />
              <Button
                size="sm"
                disabled={selectedIds.size === 0 || batchAct.isPending}
                onClick={() => setBatchModalOpen(true)}
                className="h-7 text-xs gap-1"
              >
                <CheckCheck className="size-3.5" />
                Approve ({selectedIds.size})
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        <QueryState
          query={{ ...queueState, data: visibleWaiting }}
          isEmpty={(items) => items.length === 0}
          empty={{
            icon: Inbox,
            heading: "All caught up",
            subtext:
              "No leave requests waiting for your decision. New requests from your team will appear here.",
          }}
          className="rounded-md border border-dashed py-12"
        >
          {(items) => (
            <div
              className="space-y-2.5"
              role="feed"
              aria-label="Leave approvals queue"
            >
              {items.map(({ request, stage, isStepIn }, index) => {
                const visible = resolveVisibleStatus(
                  request.status,
                  request.events,
                );
                const expanded = open === request.id;
                const views = viewsFor(request);
                const isChecked = selectedIds.has(request.id);
                const hasConflict = checkCoverageConflict(request);
                const advisory = policyAdvisoryFor(request);
                const isItemFocused = focusedIndex === index;
                const isOwnRequest =
                  !!myEmployeeId && request.employee_id === myEmployeeId;
                const employeeName =
                  nameById.get(request.employee_id) ?? "Employee";
                const dateLabel = formatDayShortIst(request.date);

                const shortfallFlags = request as typeof request & {
                  slot?: string | null;
                  allowShortfall?: boolean;
                  allow_shortfall?: boolean;
                };
                const code = codeById.get(request.code_id);
                const weight =
                  shortfallFlags.slot && shortfallFlags.slot !== "full_day"
                    ? 0.5
                    : code
                      ? weightOf(code.short_code)
                      : 1;
                const year = parseInt(request.date.slice(0, 4), 10);
                const balanceRow = balances.find(
                  (b) =>
                    b.employee_id === request.employee_id &&
                    b.code_id === request.code_id &&
                    b.year === year,
                );
                const closingBalance = balanceRow
                  ? Number(balanceRow.carried_forward_days ?? 0) +
                    Number(balanceRow.accrued_days ?? 0) -
                    Number(balanceRow.used_days ?? 0)
                  : 0;
                const hasShortfall = Boolean(
                  shortfallFlags.allowShortfall ||
                  shortfallFlags.allow_shortfall ||
                  (code?.requires_approval &&
                    (balanceRow ? closingBalance < weight : false)) ||
                  request.note?.toLowerCase().includes("shortfall"),
                );

                return (
                  <div
                    key={request.id}
                    role="article"
                    id={`approval-${request.id}`}
                    data-deep-linked={
                      deepLinkRequestId === request.id ? "true" : undefined
                    }
                    tabIndex={isItemFocused ? 0 : -1}
                    aria-current={isItemFocused ? "true" : undefined}
                    className={cn(
                      "rounded-md border p-3.5 text-card-foreground shadow-none transition-all duration-150 focus-visible:outline-none",
                      isItemFocused || deepLinkRequestId === request.id
                        ? "ring-2 ring-primary ring-offset-2 border-primary/50 bg-card"
                        : bulkMode && isChecked
                          ? "border-primary/40 bg-primary/5"
                          : "border-border bg-card",
                    )}
                    onClick={(e) => {
                      setFocusedIndex(index);
                      if (
                        bulkMode &&
                        (e.target as HTMLElement).tagName !== "BUTTON"
                      ) {
                        toggleSelect(request.id);
                      }
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {bulkMode && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(request.id)}
                          aria-label={`Select ${employeeName}'s request for ${dateLabel}`}
                          className="size-4 rounded border-input cursor-pointer accent-primary"
                        />
                      )}
                      <span className="font-medium text-foreground">
                        {nameById.get(request.employee_id) ?? "Employee"}
                      </span>
                      <span className="tabular-nums text-xs text-muted-foreground">
                        {dateLabel}
                      </span>
                      {codeChip(request.code_id)}
                      <StatusChip status={visible} />
                      {request.request_kind === "regularization" && (
                        <span className="inline-flex items-center rounded border border-border px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                          Attendance correction
                        </span>
                      )}
                      {isStepIn && (
                        <span className="inline-flex items-center rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text">
                          Step-in
                        </span>
                      )}
                      {hasConflict && (
                        <span
                          className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive-text"
                          title="Another team member has pending or approved leave on this date"
                        >
                          <AlertTriangle className="size-3" />
                          Coverage conflict
                        </span>
                      )}
                      {advisory && (
                        <span
                          className="inline-flex items-center rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text"
                          title="Advisory only — this does not block your decision"
                        >
                          {advisory}
                        </span>
                      )}
                      {hasShortfall && (
                        <span className="inline-flex items-center rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text">
                          Balance shortfall
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        Step {stage.stage_order}:{" "}
                        {ROLE_LABEL[stage.approver_role]} review
                      </span>
                      {isOwnRequest && (
                        <span
                          className="inline-flex items-center rounded border border-info/40 bg-info/10 px-1.5 py-0.5 text-xs font-medium text-info-text"
                          title="You can't decide your own request. Another approver will."
                        >
                          Your own request
                        </span>
                      )}
                      {!bulkMode && (
                        <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto">
                          {hasShortfall && (
                            <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none max-md:min-h-11">
                              <input
                                type="checkbox"
                                checked={!!convertToLwpById[request.id]}
                                onChange={(e) => {
                                  setConvertToLwpById((prev) => ({
                                    ...prev,
                                    [request.id]: e.target.checked,
                                  }));
                                }}
                                className="size-3.5 rounded border-input cursor-pointer accent-primary"
                              />
                              <span className="text-muted-foreground text-xs">
                                Convert shortfall to Loss of Pay (LOP)
                              </span>
                            </label>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? "Hide" : "View"} steps for ${employeeName}, ${dateLabel}`}
                            onClick={() =>
                              setOpen(expanded ? null : request.id)
                            }
                          >
                            {expanded ? "Hide steps" : "View steps"}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={act.isPending || isOwnRequest}
                            aria-label={`Reject ${employeeName}'s request for ${dateLabel}`}
                            onClick={() => {
                              setRejectDialogTarget({
                                requestId: request.id,
                                employeeName,
                                date: request.date,
                              });
                              setSelectedPresetReason(
                                REJECTION_PRESET_REASONS[0],
                              );
                              setSingleRejectReason("");
                            }}
                          >
                            Reject request
                          </Button>
                          <Button
                            size="sm"
                            disabled={act.isPending || isOwnRequest}
                            aria-label={`Approve ${employeeName}'s request for ${dateLabel}`}
                            onClick={() =>
                              handleApproveWithDeferredUndo(
                                request.id,
                                request,
                                false,
                                commentById[request.id]?.trim() || null,
                                hasShortfall && !!convertToLwpById[request.id],
                              )
                                .then(() =>
                                  setCommentById((prev) => {
                                    const { [request.id]: _sent, ...rest } =
                                      prev;
                                    return rest;
                                  }),
                                )
                                // The mutation's onError already shows the failure; the
                                // typed comment is kept so the approver can retry.
                                .catch(() => {})
                            }
                            className="bg-primary hover:bg-primary/90 text-primary-foreground"
                          >
                            Approve request
                          </Button>
                        </div>
                      )}
                    </div>
                    {request.note && (
                      <p className="mt-2 text-sm text-muted-foreground">
                        {request.note}
                      </p>
                    )}
                    <div className="mt-2">
                      <StagePanel
                        views={views}
                        nameOf={(id) =>
                          id ? (nameById.get(id) ?? "Someone") : "System"
                        }
                        compact
                      />
                    </div>
                    {expanded && (
                      <div className="mt-3 space-y-2 border-t pt-3">
                        <StagePanel
                          views={views}
                          nameOf={(id) =>
                            id ? (nameById.get(id) ?? "Someone") : "System"
                          }
                        />
                        <RequestHistory
                          events={request.events}
                          nameOf={(id) =>
                            id ? (nameById.get(id) ?? "Someone") : "System"
                          }
                        />
                        <div className="space-y-1">
                          <Label
                            htmlFor={`approval-comment-${request.id}`}
                            className="text-xs text-muted-foreground"
                          >
                            Comment (optional)
                          </Label>
                          <Input
                            id={`approval-comment-${request.id}`}
                            aria-label={`Comment for ${employeeName}'s request`}
                            value={commentById[request.id] ?? ""}
                            maxLength={300}
                            placeholder="Comment (optional)"
                            className="h-8 text-xs"
                            onChange={(e) =>
                              setCommentById((prev) => ({
                                ...prev,
                                [request.id]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </QueryState>
      </div>
    </>
  );
}
