import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Mail, Plus, Upload } from "lucide-react";
import { useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { NotifyDialog } from "@/components/NotifyDialog";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { EmployeeEditDialog } from "@/features/employees/EmployeeEditDialog";
import { EmployeeFilterBar } from "@/features/employees/EmployeeFilterBar";
import { EmployeesTable } from "@/features/employees/EmployeesTable";
import {
  SalaryRevisionDialog,
  type SalaryDraft,
} from "@/features/employees/SalaryRevisionDialog";
import { TeamsSection } from "@/features/employees/TeamsSection";
import {
  filterAndSortEmployees,
  type EmployeesSearchParams,
} from "@/features/employees/employee-filter";
import {
  formatDirectorySummary,
  notifyDisabledReason,
  summarizeDirectory,
} from "@/features/employees/employee-table-format";
import {
  buildEmployeeDraft,
  splitSelection,
} from "@/features/employees/employee-draft";
import type { Draft } from "@/features/employees/types";
import { useEmployeeMutations } from "@/features/employees/useEmployeeMutations";
import {
  employeesQuery,
  isHrAdmin,
  managedTeamsQuery,
  meQuery,
  rolesQuery,
  teamsQuery,
} from "@/lib/data";
import { listStatutoryDetails } from "@/lib/employee.functions";
import { canManageTeam } from "@/lib/nav";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import { listBaseSalaries } from "@/lib/payroll.functions";
import type { Role } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated/employees")({
  validateSearch: (search: Record<string, unknown>): EmployeesSearchParams => {
    const s =
      typeof search["search"] === "string" ? search["search"] : undefined;
    const teamId =
      typeof search["teamId"] === "string" ? search["teamId"] : undefined;
    const sort = ["name", "team", "role"].includes(search["sort"] as string)
      ? (search["sort"] as "name" | "team" | "role")
      : undefined;
    const order = ["asc", "desc"].includes(search["order"] as string)
      ? (search["order"] as "asc" | "desc")
      : undefined;
    // ?employee=<id> opens that person's profile, so a person can be linked to.
    const employee =
      typeof search["employee"] === "string" ? search["employee"] : undefined;
    return {
      search: s || undefined,
      teamId: teamId || undefined,
      sort,
      order,
      employee: employee || undefined,
    };
  },
  head: () => ({
    meta: [
      { title: "People — CheckInDaily" },
      {
        name: "description",
        content: "People directory, team memberships and role management.",
      },
      { property: "og:title", content: "People" },
      {
        property: "og:description",
        content: "Manage employees, teams and role assignments.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EmployeesPage,
});

function EmployeesPage() {
  const { data: me } = useQuery(meQuery);
  const employeesQ = useQuery(employeesQuery);
  const teamsQ = useQuery(teamsQuery);
  const rolesQ = useQuery(rolesQuery);
  const { data: employees = [] } = employeesQ;
  const { data: teams = [] } = teamsQ;
  const { data: roleRows = [] } = rolesQ;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [salaryDraft, setSalaryDraft] = useState<SalaryDraft | null>(null);
  const [teamName, setTeamName] = useState("");
  const [teamDepartment, setTeamDepartment] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notifyOpen, setNotifyOpen] = useState(false);

  const navigate = Route.useNavigate();
  const searchParams = Route.useSearch();
  const searchQuery = searchParams.search ?? "";
  const teamFilter = searchParams.teamId ?? "all";
  const sortBy = searchParams.sort ?? "name";
  const sortOrder = searchParams.order ?? "asc";
  const viewingEmployeeId = searchParams.employee ?? null;
  const setViewingEmployeeId = (id: string | null) =>
    updateSearch({ employee: id ?? undefined });

  const updateSearch = (updates: Partial<EmployeesSearchParams>) => {
    navigate({
      search: (prev: EmployeesSearchParams) => {
        const next = { ...prev, ...updates };
        if (!next.search) delete next.search;
        if (!next.teamId || next.teamId === "all") delete next.teamId;
        if (!next.sort || next.sort === "name") delete next.sort;
        if (!next.order || next.order === "asc") delete next.order;
        if (!next.employee) delete next.employee;
        return next;
      },
      replace: true,
    });
  };

  const isHr = holdsAtLeast(me?.roles ?? [], "people.edit", "org");
  const myRoles = useMemo(() => me?.roles ?? [], [me?.roles]);
  // Same rules as the pages these buttons open, so nobody lands on a dead end.
  const canOnboard =
    holdsAtLeast(myRoles, "people.onboard", "org") ||
    roleGrantsAtLeast(myRoles, "manager", "people.onboard", "managed");
  const canBulkSalaries = isHrAdmin(myRoles);
  const { data: managedTeams = [] } = useQuery(
    managedTeamsQuery(me?.employee?.id),
  );
  const managedTeamIds = useMemo(() => new Set(managedTeams), [managedTeams]);
  const loadSalaries = useServerFn(listBaseSalaries);
  const activeHrAdminEmployees = useMemo(() => {
    const hrUserIds = new Set(
      roleRows.filter((r) => r.role === "hr_admin").map((r) => r.user_id),
    );
    return employees.filter(
      (e) => e.active && e.user_id && hrUserIds.has(e.user_id),
    );
  }, [roleRows, employees]);

  const isSoleActiveAdmin = (empId?: string) => {
    if (!empId) return false;
    const emp = employees.find((e) => e.id === empId);
    if (!emp || !emp.active || !emp.user_id) return false;
    const isHrRole = roleRows.some(
      (r) => r.user_id === emp.user_id && r.role === "hr_admin",
    );
    return isHrRole && activeHrAdminEmployees.length <= 1;
  };

  const { data: salaries = {} } = useQuery({
    queryKey: ["base-salaries"],
    enabled: isHr,
    queryFn: async () => loadSalaries({}),
  });

  const { data: statutoryRows = [] } = useQuery({
    queryKey: ["statutory-details"],
    enabled: isHr,
    queryFn: async () => listStatutoryDetails({}),
  });

  const statutoryById = useMemo(
    () => new Map(statutoryRows.map((r) => [r.id, r])),
    [statutoryRows],
  );

  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  /**
   * Teams this viewer may assign someone to. A Manager may only move people between the
   * teams they manage, because the database's `WITH CHECK (can_manage_team(team_id))`
   * would reject any other target — so the option list is narrowed up front instead of
   * letting the write fail.
   */
  const assignableTeams = useMemo(
    () => (isHr ? teams : teams.filter((t) => managedTeamIds.has(t.id))),
    [isHr, teams, managedTeamIds],
  );

  const rolesByUser = useMemo(() => {
    const map = new Map<string, Role[]>();
    for (const row of roleRows) {
      map.set(row.user_id, [...(map.get(row.user_id) ?? []), row.role]);
    }
    return map;
  }, [roleRows]);

  /** Only employees with a base salary recorded — the rest show as "missing salary". */
  const salaryByEmployee = useMemo(() => {
    const map = new Map<string, number>();
    for (const [employeeId, amount] of Object.entries(salaries)) {
      if (amount !== null && amount !== undefined) map.set(employeeId, amount);
    }
    return map;
  }, [salaries]);

  /** Employee id → their reporting manager's name, for the "Reports to" column. */
  const managerByEmployee = useMemo(() => {
    const map = new Map<string, string>();
    for (const employee of employees) {
      const managerName = employee.reporting_manager_id
        ? nameById.get(employee.reporting_manager_id)
        : undefined;
      map.set(employee.id, managerName ?? "—");
    }
    return map;
  }, [employees, nameById]);

  const {
    reviseSalary,
    saveEmployee,
    addTeam,
    updateTeamDepartment,
    setTeamLead,
  } = useEmployeeMutations({
    setDraft,
    setSalaryDraft,
    setTeamName,
    setTeamDepartment,
  });

  // UIS-11: the header counts the teams people actually sit in, with
  // "no team" counted separately, so it matches the rows below.
  const directorySummary = useMemo(
    () => formatDirectorySummary(summarizeDirectory(employees, teams)),
    [employees, teams],
  );
  const filteredEmployees = useMemo(
    () =>
      filterAndSortEmployees({
        employees,
        search: searchQuery,
        teamId: teamFilter,
        sort: sortBy,
        order: sortOrder,
        rolesByUser,
        teamById,
      }),
    [
      employees,
      searchQuery,
      teamFilter,
      sortBy,
      sortOrder,
      rolesByUser,
      teamById,
    ],
  );

  // Selected people who are hidden by the current search or team filter are kept
  // but never emailed: Notify only reaches the people you can see ticked.
  const { visible: visibleSelected, hiddenCount } = useMemo(
    () =>
      splitSelection(
        selected,
        new Set(filteredEmployees.map((e) => e.id)),
        new Set(employees.map((e) => e.id)),
      ),
    [selected, filteredEmployees, employees],
  );
  const setVisibleSelected = (ids: string[]) => {
    const visibleIds = new Set(filteredEmployees.map((e) => e.id));
    setSelected([...selected.filter((id) => !visibleIds.has(id)), ...ids]);
  };
  const notifyReason = notifyDisabledReason(visibleSelected.length);

  const editEmployee = (employeeId: string) => {
    const employee = employees.find((e) => e.id === employeeId);
    if (!employee) return;
    const roles = employee.user_id
      ? (rolesByUser.get(employee.user_id) ?? [])
      : [];
    setDraft(
      buildEmployeeDraft({
        employee,
        roles,
        canEditTeam: canManageTeam({
          roles: myRoles,
          teamId: employee.team_id,
          managedTeamIds,
        }),
        statutory: statutoryById.get(employee.id),
      }),
    );
    setViewingEmployeeId(null);
  };

  // The directory body reads employees, teams and roles, so it waits for all three
  // and shows one error state instead of a table that looks empty.
  const directoryQuery = {
    data: employeesQ.data,
    isPending: employeesQ.isPending || teamsQ.isPending || rolesQ.isPending,
    isError: employeesQ.isError || teamsQ.isError || rolesQ.isError,
    error: employeesQ.error ?? teamsQ.error ?? rolesQ.error,
    refetch: () =>
      Promise.all([employeesQ.refetch(), teamsQ.refetch(), rolesQ.refetch()]),
  };

  return (
    <AppShell
      wide
      title="People"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {notifyReason && (
            // A disabled button gets no hover or focus, so the reason is
            // shown as visible text and tied to the button for screen readers.
            <span
              id="notify-disabled-reason"
              className="text-xs text-muted-foreground"
            >
              {notifyReason}
            </span>
          )}
          {hiddenCount > 0 && (
            <span
              id="notify-hidden-note"
              className="text-xs text-muted-foreground"
            >
              {visibleSelected.length} selected ({hiddenCount} hidden by your
              filters, so they won't be emailed)
            </span>
          )}
          <span title={notifyReason ?? undefined}>
            <Button
              size="sm"
              variant="outline"
              disabled={notifyReason !== null}
              aria-describedby={
                [
                  notifyReason ? "notify-disabled-reason" : null,
                  hiddenCount > 0 ? "notify-hidden-note" : null,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              onClick={() => setNotifyOpen(true)}
            >
              <Mail className="mr-1.5 size-4" /> Notify
              {visibleSelected.length ? ` (${visibleSelected.length})` : ""}
            </Button>
          </span>
          {canOnboard && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/employees/bulk-upload">
                <Upload className="mr-1.5 size-4" /> Bulk upload
              </Link>
            </Button>
          )}
          {canBulkSalaries && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/employees/bulk-salaries">
                <Upload className="mr-1.5 size-4" /> Bulk salaries
              </Link>
            </Button>
          )}
          {canOnboard && (
            <Button size="sm" asChild>
              <Link to="/onboard">
                <Plus className="mr-1.5 size-4" /> Onboard user
              </Link>
            </Button>
          )}
        </div>
      }
    >
      <QueryState query={directoryQuery}>
        {() => (
          <>
            {/* Cockpit Operational Banner */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
              <div className="flex items-center gap-2">
                <Activity className="size-3.5 text-primary" />
                <span className="font-semibold text-foreground">
                  {isHr ? "People, teams and roles" : "People and teams"}
                </span>
                <span>• Times shown in IST</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-foreground font-medium">
                  {directorySummary}
                </span>
              </div>
            </div>
            <EmployeeFilterBar
              employees={employees}
              filteredEmployees={filteredEmployees}
              teams={teams}
              searchQuery={searchQuery}
              teamFilter={teamFilter}
              sortBy={sortBy}
              sortOrder={sortOrder}
              updateSearch={updateSearch}
            />

            <EmployeesTable
              employees={employees}
              filteredEmployees={filteredEmployees}
              isHr={isHr}
              selected={visibleSelected}
              setSelected={setVisibleSelected}
              searchQuery={searchQuery}
              teamFilter={teamFilter}
              updateSearch={updateSearch}
              rolesByUser={rolesByUser}
              myRoles={myRoles}
              managedTeamIds={managedTeamIds}
              teamById={teamById}
              managerByEmployee={managerByEmployee}
              salaryByEmployee={salaryByEmployee}
              statutoryById={statutoryById}
              setViewingEmployeeId={setViewingEmployeeId}
              setDraft={setDraft}
            />

            <TeamsSection
              teams={teams}
              employees={employees}
              teamName={teamName}
              setTeamName={setTeamName}
              teamDepartment={teamDepartment}
              setTeamDepartment={setTeamDepartment}
              updateTeamDepartment={updateTeamDepartment}
              setTeamLead={setTeamLead}
              addTeam={addTeam}
            />
          </>
        )}
      </QueryState>

      <EmployeeEditDialog
        draft={draft}
        setDraft={setDraft}
        teams={teams}
        assignableTeams={assignableTeams}
        employees={employees}
        saveEmployee={saveEmployee}
        isHr={isHr}
        isSoleActiveAdmin={isSoleActiveAdmin}
      />

      <SalaryRevisionDialog
        salaryDraft={salaryDraft}
        setSalaryDraft={setSalaryDraft}
        reviseSalary={reviseSalary}
      />

      <NotifyDialog
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
        employees={employees
          .filter((e) => visibleSelected.includes(e.id))
          .map((e) => ({ id: e.id, name: e.name }))}
      />
      <EmployeeProfileDialog
        open={!!viewingEmployeeId}
        onOpenChange={(open) => !open && setViewingEmployeeId(null)}
        employeeId={viewingEmployeeId}
        onEdit={isHr ? editEmployee : undefined}
        baseSalary={
          viewingEmployeeId
            ? salaryByEmployee.get(viewingEmployeeId)
            : undefined
        }
        statutory={
          viewingEmployeeId ? statutoryById.get(viewingEmployeeId) : undefined
        }
      />
    </AppShell>
  );
}
