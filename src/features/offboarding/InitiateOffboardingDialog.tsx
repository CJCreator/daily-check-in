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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Search } from "lucide-react";

import type { OffboardingState } from "./types";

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
  } = o;
  return (
    <>
      <Dialog open={initiateModalOpen} onOpenChange={setInitiateModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Initiate Employee Offboarding</DialogTitle>
            <DialogDescription>
              Assign resignation date and Last Working Day (LWD). Checkpoints
              will be automatically scaffolded.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="init-emp">Select Employee</Label>
              {initDraft.employee_id ? (
                <div className="flex items-center justify-between rounded-md border bg-muted/40 p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-foreground">
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.name ?? "Selected Employee"}
                    </div>
                    <div className="text-muted-foreground text-[11px]">
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.employee_code
                        ? `${
                            candidateEmployees.find(
                              (e) => e.id === initDraft.employee_id,
                            )?.employee_code
                          } • `
                        : ""}
                      {candidateEmployees.find(
                        (e) => e.id === initDraft.employee_id,
                      )?.team_id
                        ? (teamNameById.get(
                            candidateEmployees.find(
                              (e) => e.id === initDraft.employee_id,
                            )!.team_id!,
                          ) ?? "No team")
                        : "No team"}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      setInitDraft({ ...initDraft, employee_id: "" })
                    }
                  >
                    Change
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                    <Input
                      id="init-emp-search"
                      placeholder="Search by name, code, or team..."
                      value={pickerSearch}
                      onChange={(e) => setPickerSearch(e.target.value)}
                      className="h-8 pl-8 text-xs"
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
                          filteredCandidates.slice(0, 50).map((emp) => {
                            const tName = emp.team_id
                              ? (teamNameById.get(emp.team_id) ?? "No team")
                              : "No team";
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
                                  <div className="text-[11px] text-muted-foreground">
                                    {emp.employee_code
                                      ? `${emp.employee_code} • `
                                      : ""}
                                    {tName}
                                  </div>
                                </div>
                                <span className="text-[11px] font-medium text-primary">
                                  Select
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </QueryState>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="init-res">Resignation Date</Label>
                <Input
                  id="init-res"
                  type="date"
                  value={initDraft.resignation_date}
                  onChange={(e) =>
                    setInitDraft({
                      ...initDraft,
                      resignation_date: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="init-lwd">Last Working Day (LWD)</Label>
                <Input
                  id="init-lwd"
                  type="date"
                  value={initDraft.last_working_day}
                  onChange={(e) =>
                    setInitDraft({
                      ...initDraft,
                      last_working_day: e.target.value,
                    })
                  }
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="init-notice">Notice Period Days</Label>
              <Input
                id="init-notice"
                type="number"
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
              <Label htmlFor="init-reason">Separation Reason (Optional)</Label>
              <Input
                id="init-reason"
                placeholder="e.g. Better opportunity / Personal reasons"
                value={initDraft.exit_reason}
                onChange={(e) =>
                  setInitDraft({ ...initDraft, exit_reason: e.target.value })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setInitiateModalOpen(false)}
            >
              Cancel
            </Button>
            {/* Standardize toast strictly to match action: 'Offboarding initiated' */}
            <Button
              onClick={() => initiateMutation.mutate()}
              disabled={initiateMutation.isPending}
            >
              Confirm Offboarding
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
