import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Edit2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Empty, Panel } from "@/components/home/HomeBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { overrideAttendanceEntry } from "@/lib/approvals.functions";
import {
  codesQuery,
  dayEntriesQuery,
  employeesQuery,
  holidaysQuery,
  meQuery,
  salaryRulesQuery,
  teamsQuery,
} from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import { filterTodayRoster } from "@/lib/today-roster";
import { holdsAtLeast } from "@/lib/permissions";

/** Who has marked today, who hasn't, who is on approved leave. */
export function TodayStatus({
  teamIds,
  title = "Today",
}: {
  /** null = every team the viewer can see */
  teamIds?: string[] | null;
  title?: string;
}) {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const overrideAttendance = useServerFn(overrideAttendanceEntry);
  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: entries = [] } = useQuery(dayEntriesQuery(today));
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: holidays = [] } = useQuery(holidaysQuery);
  const { data: salaryRules = [] } = useQuery(salaryRulesQuery);

  const [targetEmployee, setTargetEmployee] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [selectedCodeId, setSelectedCodeId] = useState("");
  const [reason, setReason] = useState("");

  const roles = me?.roles ?? [];
  const canEditOthers = holdsAtLeast(roles, "attendance.correct", "team");

  const teamById = new Map(teams.map((t) => [t.id, t.name]));

  const hasExplicitZeroScope =
    teamIds !== undefined && teamIds !== null && teamIds.length === 0;

  // F62: Filter by join/exit dates, week-off patterns and holidays; classify leave by payroll treatment
  const { people, statuses, marked, unmarked, onLeave, onWeekOffOrHoliday } =
    useMemo(
      () =>
        filterTodayRoster({
          employees,
          today,
          entries,
          codes,
          salaryRules,
          holidays,
          teamIds,
        }),
      [employees, today, entries, codes, salaryRules, holidays, teamIds],
    );

  const recordAttendance = useMutation({
    mutationFn: async () => {
      if (!targetEmployee || !selectedCodeId || !reason.trim()) return;
      await overrideAttendance({
        data: {
          employeeId: targetEmployee.id,
          date: today,
          codeId: selectedCodeId,
          reason: reason.trim(),
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setTargetEmployee(null);
      setSelectedCodeId("");
      setReason("");
      toast.success(`Attendance updated for ${targetEmployee?.name}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <Panel
        title={`${title} — ${today}`}
        action={
          <Link
            to="/report"
            search={{ month: undefined, teamId: undefined, search: undefined }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Open report
          </Link>
        }
      >
        {hasExplicitZeroScope ? (
          <div className="rounded border border-dashed p-4 text-center text-xs text-muted-foreground">
            No teams are currently assigned under your coverage. Please contact
            an Admin to link your team coverage.
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-4 text-sm">
              <span>
                <strong className="tabular-nums">{marked.length}</strong> marked
              </span>
              <span className="text-muted-foreground">
                <strong className="tabular-nums text-foreground">
                  {unmarked.length}
                </strong>{" "}
                not marked
              </span>
              <span className="text-muted-foreground">
                <strong className="tabular-nums text-foreground">
                  {onLeave.length}
                </strong>{" "}
                on approved leave
              </span>
              {onWeekOffOrHoliday.length > 0 && (
                <span className="text-muted-foreground">
                  <strong className="tabular-nums text-foreground">
                    {onWeekOffOrHoliday.length}
                  </strong>{" "}
                  week-off / holiday
                </span>
              )}
            </div>

            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {statuses.map(({ employee: person, kind, entry, code }) => {
                    return (
                      <tr
                        key={person.id}
                        className="border-t first:border-t-0 hover:bg-muted/30 transition-colors"
                      >
                        <td className="py-2 pr-3 font-medium">{person.name}</td>
                        <td className="py-2 pr-3 text-muted-foreground">
                          {person.team_id
                            ? (teamById.get(person.team_id) ?? "—")
                            : "No team"}
                        </td>
                        <td className="py-2 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {kind === "marked" && code ? (
                              <StatusChip
                                code={code.short_code}
                                status={
                                  entry!.approval_state === "approved"
                                    ? code.short_code
                                    : "applied"
                                }
                                label={
                                  entry!.approval_state === "approved"
                                    ? code.short_code
                                    : `${code.short_code} (Applied)`
                                }
                              />
                            ) : kind === "week_off" ? (
                              <StatusChip variant="neutral" label="Week-off" />
                            ) : kind === "holiday" ? (
                              <StatusChip variant="neutral" label="Holiday" />
                            ) : (
                              <StatusChip variant="neutral" label="Unmarked" />
                            )}

                            {canEditOthers && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTargetEmployee({
                                    id: person.id,
                                    name: person.name,
                                  });
                                  setSelectedCodeId(
                                    entry?.code_id ??
                                      codes.find((c) => c.short_code === "P")
                                        ?.id ??
                                      "",
                                  );
                                }}
                                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                title={`Update attendance for ${person.name}`}
                              >
                                <Edit2 className="size-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {people.length === 0 && <Empty>No people in this scope.</Empty>}
            </div>
          </>
        )}
      </Panel>

      {/* Quick Team Attendance Update Modal */}
      <Dialog
        open={!!targetEmployee}
        onOpenChange={(open) => {
          if (!open) {
            setTargetEmployee(null);
            setReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Update Attendance</DialogTitle>
            <DialogDescription>
              Record or update today's attendance for {targetEmployee?.name}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <label className="text-xs font-medium text-muted-foreground">
              Select Attendance Code
            </label>
            <div className="grid grid-cols-2 gap-2">
              {codes.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCodeId(c.id)}
                  className={`flex items-center gap-2 rounded border p-2 text-left text-xs transition-colors ${
                    selectedCodeId === c.id
                      ? "border-primary bg-primary/10 font-medium text-foreground"
                      : "border-border hover:bg-muted"
                  }`}
                >
                  {/* allowed exception: status dot */}
                  <span
                    className="inline-block size-2 rounded-full"
                    style={{ backgroundColor: c.color }}
                  />
                  <span>
                    {c.label} ({c.short_code})
                  </span>
                </button>
              ))}
            </div>
            <label
              htmlFor="today-override-reason"
              className="block text-xs font-medium text-muted-foreground"
            >
              Reason (required)
            </label>
            <Input
              id="today-override-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why is this attendance being changed?"
              className="h-8"
            />
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTargetEmployee(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                !selectedCodeId || !reason.trim() || recordAttendance.isPending
              }
              onClick={() => recordAttendance.mutate()}
            >
              Save Attendance
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
