import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { companyWeekOffTest } from "@/lib/week-off";
import { weekOffRulesQuery } from "@/lib/week-off.functions";
import { summarizeEntries } from "@/lib/attendance";
import type { VisibleStatus } from "@/lib/approval";
import {
  codesQuery,
  employeesQuery,
  managedTeamsQuery,
  meQuery,
  monthEntriesQuery,
  payrollRunsQuery,
  payslipRunEmployeeKeysQuery,
  teamsQuery,
} from "@/lib/data";
import { daysInMonth, isoDate, monthRange } from "@/lib/month";
import { canEditEmployeeAttendance } from "@/lib/nav";

import type { Cell } from "./types";

function slotRank(slot: Cell["slot"]): number {
  return slot === "second_half" ? 1 : 0;
}

/** All queries and derived maps behind the attendance report grid. */
export function useReportData(month: string, team: string, search: string) {
  const employeesQ = useQuery(employeesQuery);
  const entriesQ = useQuery(monthEntriesQuery(month));
  const { data: employees = [] } = employeesQ;
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: entries = [] } = entriesQ;
  const { data: me } = useQuery(meQuery);
  const { data: managedTeams = [] } = useQuery(
    managedTeamsQuery(me?.employee?.id),
  );
  const managedTeamIds = useMemo(() => new Set(managedTeams), [managedTeams]);
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);

  const { from, to } = useMemo(() => monthRange(month), [month]);
  const { data: payrollRuns = [] } = useQuery(payrollRunsQuery);
  const { data: weekOffRules } = useQuery(weekOffRulesQuery);
  // Header shading uses the company default; per-employee cells are not shaded here.
  const isCompanyWeekOff = useMemo(
    () => companyWeekOffTest(weekOffRules ?? []),
    [weekOffRules],
  );

  const finalizedRunIds = useMemo(() => {
    return payrollRuns
      .filter(
        (r) =>
          (r.status === "finalized" || r.status === "published") &&
          r.period_start <= to &&
          r.period_end >= from,
      )
      .map((r) => r.id);
  }, [payrollRuns, from, to]);

  const { data: payslipKeys } = useQuery(
    payslipRunEmployeeKeysQuery(finalizedRunIds),
  );
  const days = useMemo(() => daysInMonth(month), [month]);

  const lockedDatesSet = useMemo(() => {
    const set = new Set<string>();
    const locked = payrollRuns.filter(
      (r) =>
        (r.status === "finalized" || r.status === "published") &&
        r.period_start <= to &&
        r.period_end >= from,
    );
    if (locked.length === 0 || !payslipKeys || payslipKeys.length === 0)
      return set;

    const employeesByRun = new Map<string, string[]>();
    for (const key of payslipKeys) {
      const separator = key.indexOf(":");
      if (separator === -1) continue;
      const runId = key.slice(0, separator);
      const employeeId = key.slice(separator + 1);
      const existing = employeesByRun.get(runId);
      if (existing) existing.push(employeeId);
      else employeesByRun.set(runId, [employeeId]);
    }

    for (const d of days) {
      const dateStr = isoDate(d);
      for (const r of locked) {
        if (dateStr < r.period_start || dateStr > r.period_end) continue;
        const employeeIds = employeesByRun.get(r.id);
        if (!employeeIds) continue;
        for (const employeeId of employeeIds)
          set.add(`${employeeId}|${dateStr}`);
      }
    }
    return set;
  }, [payrollRuns, payslipKeys, days, from, to]);

  const canEditEmployeeMap = useMemo(() => {
    const map = new Map<string, boolean>();
    const myRoles = me?.roles ?? [];
    const myId = me?.employee?.id ?? null;
    for (const emp of employees) {
      map.set(
        emp.id,
        canEditEmployeeAttendance({
          roles: myRoles,
          myEmployeeId: myId,
          targetEmployee: emp,
          teams,
          managedTeamIds,
        }),
      );
    }
    return map;
  }, [employees, me?.roles, me?.employee?.id, teams, managedTeamIds]);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  const grid = useMemo(() => {
    const map = new Map<string, Map<string, Cell[]>>();
    for (const e of entries) {
      if (!map.has(e.employee_id)) map.set(e.employee_id, new Map());
      const byDate = map.get(e.employee_id)!;
      const cells = byDate.get(e.date) ?? [];
      cells.push({
        codeId: e.code_id,
        slot: e.slot ?? "full_day",
        state: (e.approval_state ?? "approved") as VisibleStatus,
        leaveRequestId: e.leave_request_id ?? null,
        createdBy: e.created_by ?? null,
      });
      byDate.set(e.date, cells);
    }
    // First half before second half, so a day reads "P/CL" in that order.
    for (const byDate of map.values()) {
      for (const cells of byDate.values()) {
        cells.sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
      }
    }
    return map;
  }, [entries]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees
      .filter((e) => (team === "all" ? true : e.team_id === team))
      .filter((e) =>
        term
          ? e.name.toLowerCase().includes(term) ||
            e.email.toLowerCase().includes(term)
          : true,
      );
  }, [employees, team, search]);

  const rows = useMemo(
    () =>
      filtered.map((employee) => {
        const byDate = grid.get(employee.id) ?? new Map<string, Cell[]>();
        const counted = days.flatMap((d) =>
          (byDate.get(isoDate(d)) ?? []).flatMap((c) => {
            const code = codeById.get(c.codeId)?.short_code;
            return c.state === "approved" && code
              ? [{ code, slot: c.slot }]
              : [];
          }),
        );
        return { employee, byDate, summary: summarizeEntries(counted) };
      }),
    [filtered, grid, days, codeById],
  );

  const activeCodes = useMemo(() => codes.filter((c) => !c.archived), [codes]);

  return {
    employeesQ,
    entriesQ,
    employees,
    teams,
    codes,
    me,
    roles,
    isCompanyWeekOff,
    days,
    lockedDatesSet,
    canEditEmployeeMap,
    codeById,
    teamById,
    grid,
    filtered,
    rows,
    activeCodes,
  };
}
