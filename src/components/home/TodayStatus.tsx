import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Edit2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Empty, Panel } from "@/components/home/HomeBits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { categoryOf, contrastText } from "@/lib/attendance";
import { overrideAttendanceEntry } from "@/lib/approvals.functions";
import {
  codesQuery,
  dayEntriesQuery,
  employeesQuery,
  meQuery,
  teamsQuery,
} from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";

const LEAVE_CATEGORIES = new Set(["casual_leave", "comp_leave", "other"]);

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

  const [targetEmployee, setTargetEmployee] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [selectedCodeId, setSelectedCodeId] = useState("");

  const roles = me?.roles ?? [];
  const canEditOthers = roles.some(
    (r) => r === "team_lead" || r === "manager" || r === "hr_admin",
  );

  const codeById = new Map(codes.map((c) => [c.id, c]));
  const teamById = new Map(teams.map((t) => [t.id, t.name]));
  const entryByEmployee = new Map(entries.map((e) => [e.employee_id, e]));

  const hasExplicitZeroScope =
    teamIds !== undefined && teamIds !== null && teamIds.length === 0;

  const people = employees
    .filter((e) => e.active)
    .filter((e) =>
      teamIds && teamIds.length > 0
        ? e.team_id && teamIds.includes(e.team_id)
        : true,
    );

  const marked = people.filter((p) => entryByEmployee.has(p.id));
  const unmarked = people.filter((p) => !entryByEmployee.has(p.id));
  const onLeave = marked.filter((p) => {
    const entry = entryByEmployee.get(p.id)!;
    const code = codeById.get(entry.code_id);
    return (
      entry.approval_state === "approved" &&
      !!code &&
      LEAVE_CATEGORIES.has(categoryOf(code.short_code))
    );
  });

  const recordAttendance = useMutation({
    mutationFn: async () => {
      if (!targetEmployee || !selectedCodeId) return;
      await overrideAttendance({
        data: {
          employeeId: targetEmployee.id,
          date: today,
          codeId: selectedCodeId,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setTargetEmployee(null);
      setSelectedCodeId("");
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
            </div>

            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {people.map((person) => {
                    const entry = entryByEmployee.get(person.id);
                    const code = entry
                      ? codeById.get(entry.code_id)
                      : undefined;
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
                            {code ? (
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
        onOpenChange={(open) => !open && setTargetEmployee(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Update Attendance</DialogTitle>
            <DialogDescription>
              Record or update today's attendance for {targetEmployee?.name}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <div className="grid grid-cols-2 gap-2">
              {codes
                .filter((c) => !c.archived)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCodeId(c.id)}
                    className={`flex items-center justify-between rounded-md border p-2 text-xs transition-colors ${
                      selectedCodeId === c.id
                        ? "border-primary bg-primary/5 font-semibold text-foreground"
                        : "hover:bg-accent text-foreground"
                    }`}
                  >
                    <span>{c.label}</span>
                    <StatusChip code={c.short_code} status={c.short_code} />
                  </button>
                ))}
            </div>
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
              disabled={recordAttendance.isPending || !selectedCodeId}
              onClick={() => recordAttendance.mutate()}
            >
              Record Attendance
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
