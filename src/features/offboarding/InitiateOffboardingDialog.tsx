import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Search } from "lucide-react";

import type { OffboardingState } from "./types";

const PICKER_LIMIT = 50;

const IN_PROGRESS_LABEL: Record<string, string> = {
  notice_period: "Already in notice",
  clearance_pending: "Already in clearance",
  settlement_drafted: "Settlement already drafted",
};

export function InitiateOffboardingDialog({ o }: { o: OffboardingState }) {
  const {
    initiateModalOpen,
    setInitiateModalOpen,
    initDraft,
    setInitDraft,
    candidateEmployees,
    teamNameById,
    pickerSearch,
    setPickerSearch,
    filteredCandidates,
    allEmployeesQuery,
    initiateMutation,
    inProgressStatusById,
    initiateDateError,
  } = o;

  const selected = candidateEmployees.find(
    (e) => e.id === initDraft.employee_id,
  );
  const selectedTeam = selected?.team_id
    ? (teamNameById.get(selected.team_id) ?? "No team")
    : "No team";
  const selectedInProgress = initDraft.employee_id
    ? inProgressStatusById.get(initDraft.employee_id)
    : undefined;
  const hiddenCount = Math.max(0, filteredCandidates.length - PICKER_LIMIT);

  return (
    <Dialog open={initiateModalOpen} onOpenChange={setInitiateModalOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start offboarding</DialogTitle>
          <DialogDescription>
            Set the resignation date and the last working day. The clearance
            checklist is created for you.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            {initDraft.employee_id ? (
              <>
                <p
                  id="init-emp-label"
                  className="text-sm font-medium leading-none"
                >
                  Employee
                </p>
                <div
                  role="group"
                  aria-labelledby="init-emp-label"
                  className="flex items-center justify-between rounded-md border bg-muted/40 p-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-foreground">
                      {selected?.name ?? "Selected employee"}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {selected?.employee_code
                        ? `${selected.employee_code} • `
                        : ""}
                      {selectedTeam}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                    aria-label="Change employee"
                    onClick={() =>
                      setInitDraft({ ...initDraft, employee_id: "" })
                    }
                  >
                    Change
                  </Button>
                </div>
                {selectedInProgress && (
                  <p
                    role="alert"
                    className="rounded-md border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning-text"
                    data-testid="initiate-reinitiate-warning"
                  >
                    {selected?.name ?? "This person"} is already in offboarding.
                    Continuing updates their dates and restarts the draft
                    settlement preparation, so someone has to prepare it again.
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="init-emp-search">Employee</Label>
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
                  />
                  <Input
                    id="init-emp-search"
                    placeholder="Search by name, code or team"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    className="pl-8 text-xs"
                  />
                </div>
                <QueryState query={allEmployeesQuery}>
                  {() => (
                    <div className="max-h-40 overflow-y-auto rounded-md border divide-y text-xs bg-background">
                      {filteredCandidates.length === 0 ? (
                        <div className="p-3 text-center text-muted-foreground text-xs">
                          No employees found
                        </div>
                      ) : (
                        filteredCandidates.slice(0, PICKER_LIMIT).map((emp) => {
                          const tName = emp.team_id
                            ? (teamNameById.get(emp.team_id) ?? "No team")
                            : "No team";
                          const inProgress = inProgressStatusById.get(emp.id);
                          return (
                            <button
                              key={emp.id}
                              type="button"
                              className="w-full text-left p-2 hover:bg-muted/50 transition-colors flex items-center justify-between cursor-pointer"
                              onClick={() => {
                                setInitDraft({
                                  ...initDraft,
                                  employee_id: emp.id,
                                });
                                setPickerSearch("");
                              }}
                            >
                              <div>
                                <div className="font-medium text-foreground">
                                  {emp.name}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {emp.employee_code
                                    ? `${emp.employee_code} • `
                                    : ""}
                                  {tName}
                                </div>
                              </div>
                              <span
                                className={
                                  inProgress
                                    ? "text-xs font-medium text-warning-text"
                                    : "text-xs font-medium text-primary"
                                }
                              >
                                {inProgress
                                  ? (IN_PROGRESS_LABEL[inProgress] ??
                                    "Already in notice")
                                  : "Select"}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </QueryState>
                {hiddenCount > 0 && (
                  <p
                    className="text-xs text-muted-foreground"
                    data-testid="initiate-picker-limit"
                  >
                    Showing {PICKER_LIMIT} of {filteredCandidates.length}.
                    Refine your search to see the rest.
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="init-res">Resignation date</Label>
              <Input
                id="init-res"
                type="date"
                value={initDraft.resignation_date}
                aria-invalid={!!initiateDateError}
                aria-describedby={
                  initiateDateError ? "init-date-err" : undefined
                }
                onChange={(e) =>
                  setInitDraft({
                    ...initDraft,
                    resignation_date: e.target.value,
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="init-lwd">Last working day</Label>
              <Input
                id="init-lwd"
                type="date"
                value={initDraft.last_working_day}
                aria-invalid={!!initiateDateError}
                aria-describedby={
                  initiateDateError ? "init-date-err" : undefined
                }
                onChange={(e) =>
                  setInitDraft({
                    ...initDraft,
                    last_working_day: e.target.value,
                  })
                }
              />
            </div>
            <FieldError id="init-date-err" className="col-span-2 -mt-1">
              {initiateDateError}
            </FieldError>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="init-notice">Notice period (days)</Label>
            <Input
              id="init-notice"
              type="number"
              min={0}
              value={initDraft.notice_period_days}
              onChange={(e) =>
                setInitDraft({
                  ...initDraft,
                  notice_period_days: Number(e.target.value),
                })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="init-reason">Reason for leaving (optional)</Label>
            <Input
              id="init-reason"
              placeholder="For example: better opportunity, personal reasons"
              value={initDraft.exit_reason}
              onChange={(e) =>
                setInitDraft({ ...initDraft, exit_reason: e.target.value })
              }
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setInitiateModalOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => initiateMutation.mutate()}
            loading={initiateMutation.isPending}
            disabled={
              initiateMutation.isPending ||
              !initDraft.employee_id ||
              !!initiateDateError
            }
          >
            {selectedInProgress ? "Update offboarding" : "Start offboarding"}
          </Button>
        </DialogFooter>
        {!initDraft.employee_id && (
          <p className="text-xs text-muted-foreground text-right">
            Pick an employee to continue.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
