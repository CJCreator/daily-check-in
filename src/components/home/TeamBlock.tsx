import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, ArrowRight, UserCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { QueryState, type QueryLike } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Panel } from "@/components/home/HomeBits";
import {
  buildBulkMarkSummary,
  bulkSelectionState,
  defaultBulkCodeId,
  emptyBulkSelection,
  pruneBulkSelection,
  setAllBulkSelection,
  toggleBulkSelection,
} from "@/components/home/team-bulk-mark";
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
import { requestsAwaiting } from "@/lib/approval";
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
  requestQueueQuery,
  teamsQuery,
} from "@/lib/data";
import {
  approvalRequestSearch,
  buildBulkMarkPlan,
  chunkForBatch,
  orderRoster,
} from "@/lib/home-team";
import { formatDayShortIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { holdsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";
import { filterTodayRoster } from "@/lib/today-roster";

/** Cells the batch override endpoint accepts per call. */
const MARK_BATCH_SIZE = 200;

/** Several queries as one: pending while any is, errored when any is, retried together. */
function combineQueries(...queries: QueryLike<unknown>[]): QueryLike<true> {
  const failed = queries.find((q) => q.isError);
  return {
    data: true,
    isPending: queries.some((q) => q.isPending),
    isError: !!failed,
    error: failed?.error,
    refetch: () => queries.forEach((q) => void q.refetch()),
  };
}

/**
 * Home "Team" block for approvers: one roster (unmarked first), bulk mark with a confirmation that
 * names who and which code, and pending approvals that deep-link to the specific request.
 * The page decides whether to render it (permission-based, see `canSeeTeamBlock` in home.tsx).
 */
export function TeamBlock() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();

  const { data: me } = useQuery(meQuery);
  const employeesResult = useQuery(employeesQuery);
  const { data: employees = [] } = employeesResult;
  const entriesResult = useQuery(dayEntriesQuery(today));
  const { data: entries = [] } = entriesResult;
  const codesResult = useQuery(codesQuery);
  const { data: codes = [] } = codesResult;
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: holidays = [] } = useQuery(holidaysQuery);
  const { data: salaryRules = [] } = useQuery(salaryRulesQuery);
  const { data: managerLinks = [] } = useQuery(managerLinksQuery);
  const requestsResult = useQuery(requestQueueQuery);
  const { data: requests = [] } = requestsResult;
  const chainsResult = useQuery(chainsQuery);
  const { data: chains = [] } = chainsResult;
  const batchOverride = useServerFn(batchOverrideAttendanceEntries);

  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const myEmployeeId = me?.employee?.id ?? null;
  const canMarkForOthers = holdsAtLeast(roles, "attendance.correct", "team");
  const seesWholeOrg =
    holdsAtLeast(roles, "attendance.correct", "org") ||
    holdsAtLeast(roles, "request.approve", "org");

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
  const scopedTeamIds = useMemo(
    () =>
      seesWholeOrg ? null : [...new Set([...managedTeamIds, ...leadTeamIds])],
    [seesWholeOrg, managedTeamIds, leadTeamIds],
  );
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );
  const employeeById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );
  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);

  const noCoverage = scopedTeamIds !== null && scopedTeamIds.length === 0;

  const roster = useMemo(() => {
    if (noCoverage) return null;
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
    noCoverage,
    employees,
    today,
    entries,
    codes,
    salaryRules,
    holidays,
    scopedTeamIds,
  ]);

  // The roster is the viewer's reports, never the viewer.
  const ordered = useMemo(
    () =>
      roster
        ? orderRoster(
            roster.statuses.filter((s) => s.employee.id !== myEmployeeId),
          )
        : [],
    [roster, myEmployeeId],
  );
  const unmarked = useMemo(
    () => ordered.filter((s) => s.kind === "unmarked").map((s) => s.employee),
    [ordered],
  );

  const waiting = useMemo(
    () =>
      requestsAwaiting(requests, chains, roles, myEmployeeId).filter(
        ({ request, stage }) => {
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
        },
      ),
    [
      requests,
      chains,
      roles,
      myEmployeeId,
      employeeById,
      leadTeamIds,
      managedTeamIds,
    ],
  );

  const activeCodes = useMemo(() => codes.filter((c) => !c.archived), [codes]);

  // Nobody is selected on load (REQ-029): the approver opts people in, one by one or all at once.
  const [selected, setSelected] =
    useState<ReadonlySet<string>>(emptyBulkSelection);
  const [chosenCodeId, setChosenCodeId] = useState<string>("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");

  const unmarkedIds = useMemo(() => unmarked.map((u) => u.id), [unmarked]);
  // A tick for someone who got marked in the meantime must never survive into the plan.
  const selectedIds = useMemo(
    () => pruneBulkSelection(selected, unmarkedIds),
    [selected, unmarkedIds],
  );
  const selectionState = bulkSelectionState(selectedIds, unmarkedIds);
  const codeId = chosenCodeId || defaultBulkCodeId(codes);
  const plan = useMemo(
    () => buildBulkMarkPlan(unmarked, selectedIds, today, codeId),
    [unmarked, selectedIds, today, codeId],
  );
  const summary = useMemo(
    () =>
      buildBulkMarkSummary({
        unmarked,
        selected: selectedIds,
        codes,
        codeId,
        date: today,
      }),
    [unmarked, selectedIds, codes, codeId, today],
  );
  const chosenCode = summary.code;
  const peopleWord = summary.count === 1 ? "person" : "people";

  const toggle = (id: string) =>
    setSelected((prev) => toggleBulkSelection(prev, id));
  const toggleAll = () =>
    setSelected((prev) =>
      setAllBulkSelection(prev, unmarkedIds, selectionState !== "all"),
    );

  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current)
      selectAllRef.current.indeterminate = selectionState === "some";
  }, [selectionState]);

  const markMutation = useMutation({
    mutationFn: async () => {
      // The server refuses more than 200 cells per call, so send the plan in chunks.
      const chunks = chunkForBatch(plan.entries, MARK_BATCH_SIZE);
      let saved = 0;
      let warning: string | null = null;
      try {
        for (const chunk of chunks) {
          const result = await batchOverride({
            data: { entries: chunk, reason: reason.trim() },
          });
          warning ??= result.warning;
          saved += chunk.length;
        }
      } catch (err) {
        queryClient.invalidateQueries({ queryKey: ["entries"] });
        const detail = `Saved ${saved} of ${plan.entries.length}. Refresh before trying the rest.`;
        throw new Error(
          `${err instanceof Error ? err.message : "Could not mark attendance."} ${detail}`,
        );
      }
      return warning;
    },
    onSuccess: (warning) => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      toast.success(
        `Marked ${summary.count} ${peopleWord} as ${chosenCode?.short_code ?? "present"}.`,
      );
      if (warning) toast.warning(warning);
      setConfirmOpen(false);
      setReason("");
      setSelected(emptyBulkSelection());
    },
    onError: (err: Error) => toastError(err, "Could not mark attendance."),
  });

  if (noCoverage) {
    return (
      <Panel title="Team today">
        <div className="rounded border border-dashed p-4 text-center text-xs text-muted-foreground">
          No teams are assigned to you yet. Ask an admin to link your team.
        </div>
      </Panel>
    );
  }

  const visibleWaiting = waiting.slice(0, 5);
  const waitingQuery = combineQueries(
    requestsResult,
    chainsResult,
    employeesResult,
  );
  const rosterQuery = combineQueries(
    employeesResult,
    entriesResult,
    codesResult,
  );

  return (
    <div className="space-y-4" data-testid="home-team-block">
      <Panel
        title="Waiting for your approval"
        action={
          <Link
            to="/approvals"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            All approvals ({waiting.length}) <ArrowRight className="size-3" />
          </Link>
        }
      >
        <QueryState
          query={waitingQuery}
          isEmpty={() => waiting.length === 0}
          empty={{ heading: "Nothing waiting for you." }}
          className="py-6"
        >
          {() => (
            <ul className="grid gap-2">
              {visibleWaiting.map(({ request }) => {
                const emp = employeeById.get(request.employee_id);
                const code = codeById.get(request.code_id);
                return (
                  <li
                    key={request.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card/60 p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {emp?.name ?? "Employee"}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {formatDayShortIst(request.date)}
                      </span>
                      {code && (
                        <StatusChip
                          code={code.short_code}
                          status={code.short_code}
                        />
                      )}
                    </div>
                    <Link
                      to="/approvals"
                      search={approvalRequestSearch(request.id)}
                      data-testid="btn-review-request"
                      className="inline-flex items-center rounded border border-border px-2 py-1 font-medium hover:bg-accent max-md:min-h-11"
                    >
                      Review
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </QueryState>
      </Panel>

      <Panel
        title={`Team today, ${formatDayShortIst(today)}`}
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
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-4 text-sm">
            <span>
              <strong className="tabular-nums">{unmarked.length}</strong> not
              marked
            </span>
            <span className="text-muted-foreground">
              <strong className="tabular-nums text-foreground">
                {ordered.filter((s) => s.kind === "marked").length}
              </strong>{" "}
              marked
            </span>
          </div>

          {canMarkForOthers && unmarked.length > 0 && (
            <div className="flex items-center gap-3">
              <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={selectionState === "all"}
                  onChange={toggleAll}
                  data-testid="chk-bulk-select-all"
                  className="size-4 cursor-pointer accent-primary"
                />
                Select all unmarked
              </label>
              <Button
                size="sm"
                data-testid="btn-bulk-mark"
                disabled={summary.count === 0}
                onClick={() => setConfirmOpen(true)}
                className="h-8 gap-1 text-xs"
              >
                <UserCheck className="size-3.5" />
                Mark {summary.count} selected…
              </Button>
            </div>
          )}
        </div>

        <QueryState
          query={rosterQuery}
          isEmpty={() => ordered.length === 0}
          empty={{ heading: "No people in this scope." }}
          className="py-6"
        >
          {() => (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {ordered.map(
                    ({
                      employee: person,
                      kind,
                      allApproved,
                      code,
                      codes: dayCodes,
                    }) => {
                      // "CL" for a full day, "CL/P" when two halves are marked.
                      const short = code
                        ? (dayCodes?.length ? dayCodes : [code])
                            .map((c) => c.short_code)
                            .join("/")
                        : "";
                      return (
                        <tr
                          key={person.id}
                          className="border-t first:border-t-0"
                        >
                          <td className="w-8 py-2 pr-2">
                            {canMarkForOthers && kind === "unmarked" && (
                              <input
                                type="checkbox"
                                checked={selectedIds.has(person.id)}
                                onChange={() => toggle(person.id)}
                                aria-label={`Select ${person.name}`}
                                className="size-4 cursor-pointer accent-primary"
                              />
                            )}
                          </td>
                          <td className="py-2 pr-3 font-medium">
                            {person.name}
                          </td>
                          <td className="py-2 pr-3 text-muted-foreground">
                            {person.team_id
                              ? (teamById.get(person.team_id) ?? "—")
                              : "No team"}
                          </td>
                          <td className="py-2 text-right">
                            {kind === "marked" && code ? (
                              <StatusChip
                                code={code.short_code}
                                status={allApproved ? short : "applied"}
                                label={
                                  allApproved ? short : `${short} (Applied)`
                                }
                              />
                            ) : kind === "week_off" ? (
                              <StatusChip variant="neutral" label="Week-off" />
                            ) : kind === "holiday" ? (
                              <StatusChip variant="neutral" label="Holiday" />
                            ) : (
                              <StatusChip
                                variant="neutral"
                                label="Not marked"
                              />
                            )}
                          </td>
                        </tr>
                      );
                    },
                  )}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </Panel>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-warning-text" />
              {summary.title}
            </DialogTitle>
            <DialogDescription>
              {summary.description} The change is audited with your reason.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label
              htmlFor="team-bulk-code"
              className="text-xs font-medium text-muted-foreground"
            >
              Mark as
            </label>
            <select
              id="team-bulk-code"
              value={codeId}
              onChange={(e) => setChosenCodeId(e.target.value)}
              className="h-8 w-full rounded border border-border bg-background px-2 text-xs"
            >
              {activeCodes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.short_code} — {c.label}
                </option>
              ))}
            </select>
          </div>
          <ul
            className="max-h-48 space-y-1 overflow-auto rounded border p-2 text-xs"
            data-testid="bulk-mark-people"
            aria-label="People to be marked"
          >
            {summary.rows.map((p) => (
              <li key={p.id} className="flex justify-between">
                <span>{p.name}</span>
                <span className="font-medium">{p.code}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-1">
            <label
              htmlFor="team-bulk-reason"
              className="text-xs font-medium text-muted-foreground"
            >
              Reason (required)
            </label>
            <Input
              id="team-bulk-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why are you marking these for them?"
              className="h-8"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              data-testid="btn-confirm-bulk-mark"
              disabled={
                !reason.trim() ||
                !summary.ready ||
                plan.entries.length === 0 ||
                markMutation.isPending
              }
              onClick={() => markMutation.mutate()}
            >
              Confirm and mark
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
