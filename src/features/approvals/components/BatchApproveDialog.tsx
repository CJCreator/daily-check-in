import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDayShortIst } from "@/lib/format";
import { employeesQuery, scopedRequestsQuery } from "@/lib/data";
import { cn } from "@/lib/utils";

import type { Setter, WaitingItem } from "../helpers";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface BatchApproveDialogProps {
  batchModalOpen: boolean;
  setBatchModalOpen: Setter<boolean>;
  selectedIds: Set<string>;
  selectedList: WaitingItem[];
  nameById: Map<string, string>;
  batchApproveComment: string;
  setBatchApproveComment: Setter<string>;
  batchAct: ApprovalsActions["batchAct"];
  checkCoverageConflict?: (req: {
    employee_id: string;
    date: string;
    id?: string;
  }) => boolean;
}

/** Bulk approval dialog for the selected requests with inline coverage conflict deselection (F-14). */
export function BatchApproveDialog({
  batchModalOpen,
  setBatchModalOpen,
  selectedIds: _selectedIds,
  selectedList,
  nameById,
  batchApproveComment,
  setBatchApproveComment,
  batchAct,
  checkCoverageConflict,
}: BatchApproveDialogProps) {
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);

  const employeeTeamMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.team_id])),
    [employees],
  );

  const teamDateLeavesMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const r of requests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const teamId = employeeTeamMap.get(r.employee_id);
      if (!teamId) continue;
      const key = `${teamId}|${r.date}`;
      let set = map.get(key);
      if (!set) {
        set = new Set<string>();
        map.set(key, set);
      }
      set.add(r.employee_id);
    }
    return map;
  }, [requests, employeeTeamMap]);

  const isConflict = useCallback(
    (req: { employee_id: string; date: string; id?: string }) => {
      if (checkCoverageConflict) {
        return checkCoverageConflict(req);
      }
      const teamId = employeeTeamMap.get(req.employee_id);
      if (teamId) {
        const key = `${teamId}|${req.date}`;
        const emps = teamDateLeavesMap.get(key);
        if (emps && emps.size > 1) {
          for (const empId of emps) {
            if (empId !== req.employee_id) return true;
          }
        }
      }
      // Fallback: check within selectedList if multiple employees share the same date
      return selectedList.some(
        (other) =>
          other.request.id !== req.id &&
          other.request.date === req.date &&
          other.request.employee_id !== req.employee_id,
      );
    },
    [checkCoverageConflict, employeeTeamMap, teamDateLeavesMap, selectedList],
  );

  const [checkedIds, setCheckedIds] = useState<Set<string>>(
    () => new Set(selectedList.map((item) => item.request.id)),
  );
  const [convertToLwp, setConvertToLwp] = useState(false);

  useEffect(() => {
    if (batchModalOpen) {
      setCheckedIds(new Set(selectedList.map((item) => item.request.id)));
      setConvertToLwp(false);
    }
  }, [batchModalOpen, selectedList]);

  const toggleRow = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const conflictItems = useMemo(
    () => selectedList.filter(({ request }) => isConflict(request)),
    [selectedList, isConflict],
  );

  const routineItems = useMemo(
    () => selectedList.filter(({ request }) => !isConflict(request)),
    [selectedList, isConflict],
  );

  const uncheckAllConflicts = () => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const item of conflictItems) {
        next.delete(item.request.id);
      }
      return next;
    });
  };

  return (
    <Dialog open={batchModalOpen} onOpenChange={setBatchModalOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Approve {checkedIds.size} Requests</DialogTitle>
          <DialogDescription>
            Review the batch summary before approving all selected requests.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          {conflictItems.length > 0 && (
            <div className="rounded border border-destructive/30 bg-destructive/5 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-destructive-text">
                  <AlertTriangle className="size-3.5 text-destructive-text" />
                  Flagged coverage conflicts ({conflictItems.length})
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs text-destructive-text hover:bg-destructive/10"
                  onClick={uncheckAllConflicts}
                >
                  Uncheck all conflicts
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                The following requests have team coverage conflicts. Uncheck
                conflict rows to approve only routine requests.
              </p>
              <div className="divide-y rounded border border-destructive/20 bg-background max-h-36 overflow-y-auto">
                {conflictItems.map(({ request }) => {
                  const isChecked = checkedIds.has(request.id);
                  const empName =
                    nameById.get(request.employee_id) ?? "Employee";
                  return (
                    <label
                      key={request.id}
                      className={cn(
                        "flex items-center justify-between p-2 cursor-pointer transition-colors",
                        isChecked
                          ? "bg-background hover:bg-destructive/5"
                          : "bg-muted/30 opacity-60 hover:opacity-80",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleRow(request.id)}
                          aria-label={`Approve request for ${empName}`}
                          className="size-4 rounded border-input cursor-pointer accent-destructive"
                        />
                        <span className="font-medium text-foreground">
                          {empName}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive-text">
                          <AlertTriangle className="size-2.5" />
                          Coverage conflict
                        </span>
                      </div>
                      <span className="text-muted-foreground tabular-nums">
                        {formatDayShortIst(request.date)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-muted-foreground font-medium text-xs">
              <span>
                {conflictItems.length > 0
                  ? `Routine requests (${routineItems.length})`
                  : `Selected requests (${selectedList.length})`}
              </span>
              <span>
                {checkedIds.size} of {selectedList.length} to approve
              </span>
            </div>
            <div className="max-h-44 overflow-y-auto divide-y border rounded">
              {(conflictItems.length > 0 ? routineItems : selectedList).map(
                ({ request }) => {
                  const isChecked = checkedIds.has(request.id);
                  const empName =
                    nameById.get(request.employee_id) ?? "Employee";
                  return (
                    <label
                      key={request.id}
                      className={cn(
                        "flex items-center justify-between p-2 cursor-pointer transition-colors",
                        isChecked
                          ? "hover:bg-muted/40"
                          : "bg-muted/20 opacity-60 hover:opacity-80",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleRow(request.id)}
                          aria-label={`Approve request for ${empName}`}
                          className="size-4 rounded border-input cursor-pointer accent-primary"
                        />
                        <span className="font-medium text-foreground">
                          {empName}
                        </span>
                      </div>
                      <span className="text-muted-foreground tabular-nums">
                        {formatDayShortIst(request.date)}
                      </span>
                    </label>
                  );
                },
              )}
              {conflictItems.length > 0 && routineItems.length === 0 && (
                <div className="p-3 text-center text-muted-foreground">
                  All selected requests have coverage conflicts.
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label
              htmlFor="approvals-batch-approve-comment"
              className="text-xs"
            >
              Optional approval comment
            </Label>
            <Input
              id="approvals-batch-approve-comment"
              value={batchApproveComment}
              maxLength={250}
              onChange={(e) => setBatchApproveComment(e.target.value)}
              placeholder="E.g., Approved by management"
              className="h-8 text-xs"
            />
          </div>

          <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
            <input
              type="checkbox"
              id="batch-convert-lwp"
              checked={convertToLwp}
              onChange={(e) => setConvertToLwp(e.target.checked)}
              className="size-4 rounded border-input cursor-pointer accent-primary"
            />
            <span className="text-xs font-medium text-foreground">
              Convert balance shortfall to Loss of Pay (LWP) for excess days
            </span>
          </label>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setBatchModalOpen(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={batchAct.isPending || checkedIds.size === 0}
            onClick={() => {
              batchAct.mutate({
                requestIds: Array.from(checkedIds),
                action: "approve",
                comment: batchApproveComment.trim() || null,
                convertToLwp,
              });
              setBatchModalOpen(false);
            }}
          >
            Confirm batch approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
