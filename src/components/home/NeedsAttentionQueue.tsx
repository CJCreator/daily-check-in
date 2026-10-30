import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  ArrowRight,
  CheckCheck,
  CheckSquare,
  Clock,
  FileText,
  Inbox,
  UserCheck,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Panel } from "@/components/home/HomeBits";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import {
  hasCoverageConflict,
  requestsAwaiting,
  type CoverageConflictContext,
} from "@/lib/approval";
import { canActorActOnStage } from "@/lib/approval-authority";
import { batchOverrideAttendanceEntries } from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  dayEntriesQuery,
  employeesQuery,
  holidaysQuery,
  managerLinksQuery,
  meQuery,
  salaryRulesQuery,
  scopedRequestsQuery,
  teamsQuery,
  type Employee,
} from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import { filterTodayRoster } from "@/lib/today-roster";
import { holdsAtLeast } from "@/lib/permissions";
import { cn } from "@/lib/utils";

interface NeedsAttentionQueueProps {
  limit?: number;
}

export function NeedsAttentionQueue({ limit = 4 }: NeedsAttentionQueueProps) {
  const queryClient = useQueryClient();
  const today = getTodayInIst();

  const { data: me } = useQuery(meQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: managerLinks = [] } = useQuery(managerLinksQuery);
  const { data: entries = [] } = useQuery(dayEntriesQuery(today));
  const { data: holidays = [] } = useQuery(holidaysQuery);
  const { data: salaryRules = [] } = useQuery(salaryRulesQuery);

  const batchOverride = useServerFn(batchOverrideAttendanceEntries);

  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const myEmployeeId = me?.employee?.id ?? null;
  const isHrAdmin = holdsAtLeast(roles, "people.view", "org");

  // Determine scoped team IDs based on hierarchy
  const managedTeamIds = useMemo(
    () =>
      new Set(
        managerLinks
          .filter((l) => l.manager_employee_id === myEmployeeId)
          .map((l) => l.team_id),
      ),
    [managerLinks, myEmployeeId],
  );

  const leadTeamIds = useMemo(
    () =>
      new Set(
        teams
          .filter((t) => t.lead_employee_id === myEmployeeId)
          .map((t) => t.id),
      ),
    [teams, myEmployeeId],
  );

  const scopedTeamIds = useMemo(() => {
    if (isHrAdmin) return null; // HR Admin sees company-wide
    const combined = new Set<string>([...managedTeamIds, ...leadTeamIds]);
    return Array.from(combined);
  }, [isHrAdmin, managedTeamIds, leadTeamIds]);

  const hasManagementScope =
    isHrAdmin || (scopedTeamIds && scopedTeamIds.length > 0);

  const employeeById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);

  const presentCode = useMemo(() => {
    return (
      codes.find((c) => !c.archived && c.short_code.toUpperCase() === "P") ??
      codes.find(
        (c) => !c.archived && c.label.toLowerCase().includes("present"),
      ) ??
      codes.find((c) => !c.archived)
    );
  }, [codes]);

  const activeCodes = useMemo(() => codes.filter((c) => !c.archived), [codes]);

  // Coverage context for conflict checking
  const employeeTeamMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.team_id])),
    [employees],
  );
  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === "pending"),
    [requests],
  );
  const approvedLeaves = useMemo(
    () =>
      requests
        .filter((r) => r.status === "approved")
        .map((r) => ({ employee_id: r.employee_id, date: r.date })),
    [requests],
  );
  const coverageContext: CoverageConflictContext = useMemo(
    () => ({
      employeeTeamMap,
      pendingRequests,
      approvedLeaves,
    }),
    [employeeTeamMap, pendingRequests, approvedLeaves],
  );

  // Approvals awaiting viewer
  const waitingApprovals = useMemo(() => {
    const rawWaiting = requestsAwaiting(requests, chains, roles, myEmployeeId);
    return rawWaiting.filter(({ request, stage }) => {
      const targetTeamId =
        employeeById.get(request.employee_id)?.team_id ?? null;
      return canActorActOnStage(
        stage,
        { employeeId: myEmployeeId ?? "", roles },
        {
          targetTeamId,
          isTeamLeadOfTeam: targetTeamId
            ? leadTeamIds.has(targetTeamId)
            : false,
          isManagerOfTeam: targetTeamId
            ? managedTeamIds.has(targetTeamId)
            : false,
        },
      );
    });
  }, [
    requests,
    chains,
    roles,
    myEmployeeId,
    employeeById,
    leadTeamIds,
    managedTeamIds,
  ]);

  // Today's unmarked direct reports
  const { unmarked } = useMemo(() => {
    if (!hasManagementScope) {
      return { unmarked: [] as Employee[] };
    }
    return filterTodayRoster({
      employees,
      today,
      entries,
      codes,
      salaryRules,
      holidays,
      teamIds: scopedTeamIds,
    });
  }, [
    hasManagementScope,
    employees,
    today,
    entries,
    codes,
    salaryRules,
    holidays,
    scopedTeamIds,
  ]);

  // State for unmarked selection and per-person code picker
  const [selectedUnmarked, setSelectedUnmarked] = useState<Set<string>>(
    () => new Set(),
  );
  const [perPersonCode, setPerPersonCode] = useState<Record<string, string>>(
    {},
  );
  const [markReason, setMarkReason] = useState("");

  const toggleSelectUnmarked = (id: string) => {
    setSelectedUnmarked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllUnmarked = () => {
    if (selectedUnmarked.size === unmarked.length) {
      setSelectedUnmarked(new Set());
    } else {
      setSelectedUnmarked(new Set(unmarked.map((u) => u.id)));
    }
  };

  const markUnmarkedMutation = useMutation({
    mutationFn: async (employeeIds: string[]) => {
      if (employeeIds.length === 0) return;
      const entriesToCreate = employeeIds.map((empId) => ({
        employeeId: empId,
        date: today,
        codeId: perPersonCode[empId] || presentCode?.id || null,
      }));
      await batchOverride({
        data: { entries: entriesToCreate, reason: markReason.trim() },
      });
    },
    onSuccess: (_, employeeIds) => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setSelectedUnmarked((prev) => {
        const next = new Set(prev);
        for (const id of employeeIds) next.delete(id);
        return next;
      });
      toast.success(
        `Marked attendance for ${employeeIds.length} team member${employeeIds.length === 1 ? "" : "s"}.`,
      );
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to mark attendance");
    },
  });

  const visibleApprovals = waitingApprovals.slice(0, limit);
  const overflowApprovalsCount = Math.max(0, waitingApprovals.length - limit);

  const totalActionItems = waitingApprovals.length + unmarked.length;

  if (totalActionItems === 0) {
    return (
      <Panel
        title="Needs Attention"
        action={
          <Link
            to="/approvals"
            className="text-xs font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
          >
            Approvals <ArrowRight className="size-3" />
          </Link>
        }
      >
        <EmptyState
          icon={Inbox}
          heading="All caught up"
          subtext="You're all caught up! Pending leave requests and unmarked direct reports for today will appear here."
          className="py-6 border-dashed"
        />
      </Panel>
    );
  }

  return (
    <Panel
      title="Needs Attention"
      action={
        <div className="flex items-center gap-2">
          <Link
            to="/approvals"
            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
          >
            Open Approvals ({waitingApprovals.length}){" "}
            <ArrowRight className="size-3" />
          </Link>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Summary Badges Header */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-foreground shadow-xs">
            <Clock className="size-3.5 text-amber-500" />
            <span>
              <strong className="font-semibold tabular-nums">
                {waitingApprovals.length}
              </strong>{" "}
              pending approval{waitingApprovals.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-foreground shadow-xs">
            <Users className="size-3.5 text-blue-500" />
            <span>
              <strong className="font-semibold tabular-nums">
                {unmarked.length}
              </strong>{" "}
              unmarked report{unmarked.length === 1 ? "" : "s"} today
            </span>
          </div>
        </div>

        {/* Section 1: Pending Approvals */}
        {waitingApprovals.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Leave Approvals ({waitingApprovals.length})
              </h3>
              {overflowApprovalsCount > 0 && (
                <Link
                  to="/approvals"
                  className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                >
                  +{overflowApprovalsCount} more in Approvals
                </Link>
              )}
            </div>

            <div className="grid gap-2">
              {visibleApprovals.map(({ request, stage }) => {
                const emp = employeeById.get(request.employee_id);
                const code = codeById.get(request.code_id);
                const hasConflict = hasCoverageConflict(
                  request,
                  coverageContext,
                );
                const hasNote = Boolean(request.note);

                return (
                  <div
                    key={request.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card/60 p-2.5 text-xs transition-colors hover:bg-card"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {emp?.name ?? "Employee"}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {request.date}
                      </span>
                      {code && (
                        <StatusChip
                          code={code.short_code}
                          status={code.short_code}
                        />
                      )}

                      {/* Coverage Conflict Indicator */}
                      {hasConflict && (
                        <span
                          className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive-text"
                          title="Another team member has pending or approved leave on this date"
                        >
                          <AlertTriangle className="size-3" />
                          Coverage Conflict
                        </span>
                      )}

                      {/* Attached Note Indicator */}
                      {hasNote && (
                        <span
                          className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/5 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                          title={request.note ?? undefined}
                        >
                          <FileText className="size-3 text-primary" />
                          Note attached
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <Link
                        to="/approvals"
                        className="rounded border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-accent transition-colors"
                      >
                        Review
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Section 2: Unmarked Direct Reports */}
        {unmarked.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Today's Unmarked Direct Reports ({unmarked.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={selectAllUnmarked}
                  className="h-7 text-xs px-2"
                >
                  <CheckSquare className="size-3 mr-1" />
                  {selectedUnmarked.size === unmarked.length
                    ? "Deselect All"
                    : "Select All"}
                </Button>
                <Button
                  size="sm"
                  disabled={
                    (selectedUnmarked.size === 0 && unmarked.length > 0
                      ? false
                      : selectedUnmarked.size === 0) ||
                    !markReason.trim() ||
                    markUnmarkedMutation.isPending
                  }
                  onClick={() => {
                    const targetIds =
                      selectedUnmarked.size > 0
                        ? Array.from(selectedUnmarked)
                        : unmarked.map((u) => u.id);
                    markUnmarkedMutation.mutate(targetIds);
                  }}
                  className="h-7 text-xs gap-1 bg-emerald-700 hover:bg-emerald-800 text-white font-medium cursor-pointer"
                >
                  <UserCheck className="size-3.5" />
                  {selectedUnmarked.size > 0
                    ? `Mark Selected Present (${selectedUnmarked.size})`
                    : `Mark All Present (${unmarked.length})`}
                </Button>
              </div>
            </div>

            <Input
              aria-label="Reason (required)"
              value={markReason}
              onChange={(e) => setMarkReason(e.target.value)}
              placeholder="Reason (required) for marking attendance"
              className="h-7 text-xs"
            />

            <div className="grid gap-1.5">
              {unmarked.map((emp) => {
                const isSelected = selectedUnmarked.has(emp.id);
                const assignedCodeId =
                  perPersonCode[emp.id] || presentCode?.id || "";

                return (
                  <div
                    key={emp.id}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-xs transition-colors",
                      isSelected
                        ? "border-primary/40 bg-primary/5"
                        : "border-border bg-card/60 hover:bg-card",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectUnmarked(emp.id)}
                        aria-label={`Select ${emp.name}`}
                        className="size-4 rounded border-input cursor-pointer accent-primary"
                      />
                      <span className="font-medium text-foreground">
                        {emp.name}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {emp.email}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      {/* Per-person override code picker */}
                      <label
                        htmlFor={`override-code-${emp.id}`}
                        className="sr-only"
                      >
                        Override code for {emp.name}
                      </label>
                      <select
                        id={`override-code-${emp.id}`}
                        value={assignedCodeId}
                        onChange={(e) =>
                          setPerPersonCode((prev) => ({
                            ...prev,
                            [emp.id]: e.target.value,
                          }))
                        }
                        className="h-7 rounded border border-border bg-background px-2 text-[11px] text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        {activeCodes.map((code) => (
                          <option key={code.id} value={code.id}>
                            {code.short_code} — {code.label}
                          </option>
                        ))}
                      </select>

                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={
                          !markReason.trim() || markUnmarkedMutation.isPending
                        }
                        onClick={() => markUnmarkedMutation.mutate([emp.id])}
                        className="h-7 text-xs px-2 text-primary hover:text-primary hover:bg-primary/10"
                      >
                        Mark
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
