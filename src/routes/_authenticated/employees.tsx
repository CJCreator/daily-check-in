import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  ArrowUpDown,
  Mail,
  Plus,
  Search,
  Sparkles,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { NotifyDialog } from "@/components/NotifyDialog";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { EmptyState } from "@/components/ui/empty-state";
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
import { supabase } from "@/integrations/supabase/client";
import {
  employeesQuery,
  managedTeamsQuery,
  meQuery,
  rolesQuery,
  teamsQuery,
  type Employee,
} from "@/lib/data";
import { canManageTeam } from "@/lib/nav";
import { formatMoney } from "@/lib/payroll";
import { listBaseSalaries, setBaseSalary } from "@/lib/payroll.functions";
import {
  saveEmployee as saveEmployeeFn,
  addEmployeeRole as addEmployeeRoleFn,
  removeEmployeeRole as removeEmployeeRoleFn,
  offboardEmployee as offboardEmployeeFn,
  setTeamLead as setTeamLeadFn,
  assignTeam as assignTeamFn,
  createTeam as createTeamFn,
  updateTeamDepartment as updateTeamDepartmentFn,
  listStatutoryDetails,
} from "@/lib/employee.functions";
import { getTodayInIst } from "@/lib/timezone";
import { ROLE_LABEL, type Role } from "@/lib/roles";

export type EmployeesSearchParams = {
  search?: string | undefined;
  teamId?: string | undefined;
  sort?: "name" | "team" | "role" | undefined;
  order?: "asc" | "desc" | undefined;
};

export function filterAndSortEmployees({
  employees,
  search = "",
  teamId = "all",
  sort = "name",
  order = "asc",
  rolesByUser = new Map(),
  teamById = new Map(),
}: {
  employees: Employee[];
  search?: string;
  teamId?: string;
  sort?: "name" | "team" | "role";
  order?: "asc" | "desc";
  rolesByUser?: Map<string, Role[]>;
  teamById?: Map<string, string>;
}): Employee[] {
  const query = (search ?? "").trim().toLowerCase();
  let result = employees;

  if (query) {
    result = result.filter((e) => {
      const name = (e.name ?? "").toLowerCase();
      const email = (e.email ?? "").toLowerCase();
      const code = (e.employee_code ?? "").toLowerCase();
      return (
        name.includes(query) || email.includes(query) || code.includes(query)
      );
    });
  }

  if (teamId && teamId !== "all") {
    if (teamId === "none") {
      result = result.filter((e) => !e.team_id);
    } else {
      result = result.filter((e) => e.team_id === teamId);
    }
  }

  const sorted = [...result].sort((a, b) => {
    let cmp = 0;
    if (sort === "team") {
      const teamA = (a.team_id ? teamById.get(a.team_id) : "") ?? "";
      const teamB = (b.team_id ? teamById.get(b.team_id) : "") ?? "";
      cmp = teamA.localeCompare(teamB);
    } else if (sort === "role") {
      const rolesA = a.user_id ? rolesByUser.get(a.user_id) : undefined;
      const rolesB = b.user_id ? rolesByUser.get(b.user_id) : undefined;
      const roleA = rolesA?.[0] ?? "employee";
      const roleB = rolesB?.[0] ?? "employee";
      cmp = roleA.localeCompare(roleB);
    }
    if (cmp === 0) {
      cmp = (a.name ?? "").localeCompare(b.name ?? "");
    }
    return order === "desc" ? -cmp : cmp;
  });

  return sorted;
}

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
    return {
      search: s || undefined,
      teamId: teamId || undefined,
      sort,
      order,
    };
  },
  head: () => ({
    meta: [
      { title: "People — Attendance Tracker" },
      {
        name: "description",
        content: "Employee directory, team memberships and role management.",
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

type Draft = {
  id?: string;
  name: string;
  email: string;
  team_id: string;
  join_date: string;
  phone_number: string;
  employee_code: string;
  reporting_manager_id: string;
  skip_level_manager_id: string;
  hr_contact_id: string;
  pan: string;
  uan: string;
  esi_number: string;
  is_pf_eligible: boolean;
  pf_capped: boolean;
  is_esi_eligible: boolean;
  monthly_tds: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_account_holder_name: string;
};

const ASSIGNEE_ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];

function EmployeesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [salaryDraft, setSalaryDraft] = useState<{
    id: string;
    name: string;
    amount: string;
  } | null>(null);
  const [offboardDraft, setOffboardDraft] = useState<{
    id: string;
    name: string;
    exitDate: string;
  } | null>(null);
  const [offboardConsent, setOffboardConsent] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamDepartment, setTeamDepartment] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [viewingEmployeeId, setViewingEmployeeId] = useState<string | null>(
    null,
  );

  const navigate = Route.useNavigate();
  const searchParams = Route.useSearch();
  const searchQuery = searchParams.search ?? "";
  const teamFilter = searchParams.teamId ?? "all";
  const sortBy = searchParams.sort ?? "name";
  const sortOrder = searchParams.order ?? "asc";

  const updateSearch = (updates: Partial<EmployeesSearchParams>) => {
    navigate({
      search: (prev: EmployeesSearchParams) => {
        const next = { ...prev, ...updates };
        if (!next.search) delete next.search;
        if (!next.teamId || next.teamId === "all") delete next.teamId;
        if (!next.sort || next.sort === "name") delete next.sort;
        if (!next.order || next.order === "asc") delete next.order;
        return next;
      },
      replace: true,
    });
  };

  const isHr = me?.roles.includes("hr_admin") ?? false;
  const myRoles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const { data: managedTeams = [] } = useQuery(
    managedTeamsQuery(me?.employee?.id),
  );
  const managedTeamIds = useMemo(() => new Set(managedTeams), [managedTeams]);
  const loadSalaries = useServerFn(listBaseSalaries);
  const saveSalaryFn = useServerFn(setBaseSalary);
  const saveEmployeeServer = useServerFn(saveEmployeeFn);
  const addEmployeeRoleServer = useServerFn(addEmployeeRoleFn);
  const removeEmployeeRoleServer = useServerFn(removeEmployeeRoleFn);
  const offboardEmployeeServer = useServerFn(offboardEmployeeFn);
  const setTeamLeadServer = useServerFn(setTeamLeadFn);
  const assignTeamServer = useServerFn(assignTeamFn);
  const createTeamServer = useServerFn(createTeamFn);
  const updateTeamDepartmentServer = useServerFn(updateTeamDepartmentFn);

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

  const saveSalary = useMutation({
    mutationFn: async ({ id, amount }: { id: string; amount: string }) => {
      const trimmed = amount.trim();
      return saveSalaryFn({
        data: {
          employeeId: id,
          amount: trimmed === "" ? null : Number(trimmed),
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["base-salaries"] });
      setSalaryDraft(null);
      toast.success("Base salary saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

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

  const saveEmployee = useMutation({
    mutationFn: async (d: Draft) => {
      const payload = {
        ...(d.id ? { id: d.id } : {}),
        name: d.name.trim(),
        email: d.email.trim(),
        team_id: d.team_id || null,
        join_date: d.join_date,
        phone_number: d.phone_number.trim() || null,
        employee_code: d.employee_code.trim() || null,
        reporting_manager_id: d.reporting_manager_id || null,
        skip_level_manager_id: d.skip_level_manager_id || null,
        hr_contact_id: d.hr_contact_id || null,
        pan: d.pan.trim() || null,
        uan: d.uan.trim() || null,
        esi_number: d.esi_number.trim() || null,
        is_pf_eligible: d.is_pf_eligible,
        pf_capped: d.pf_capped,
        is_esi_eligible: d.is_esi_eligible,
        monthly_tds: d.monthly_tds.trim() ? Number(d.monthly_tds.trim()) : 0,
        bank_name: d.bank_name.trim() || null,
        bank_account_number: d.bank_account_number.trim() || null,
        bank_ifsc: d.bank_ifsc.trim().toUpperCase() || null,
        bank_account_holder_name: d.bank_account_holder_name.trim() || null,
      };
      return saveEmployeeServer({ data: payload });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      queryClient.invalidateQueries({ queryKey: ["statutory-details"] });
      setDraft(null);
      toast.success("Employee saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // D6: checkbox-style multi-role assignment — checking a role adds it
  // (additively, alongside any roles already held) and unchecking removes
  // it, instead of the old single-select that replaced the whole role set.
  const toggleRole = useMutation({
    mutationFn: async ({
      employee,
      role,
      checked,
    }: {
      employee: Employee;
      role: Role;
      checked: boolean;
    }) => {
      if (!employee.user_id)
        throw new Error(
          "This person hasn't signed in yet, so no role can be set.",
        );
      const data = { userId: employee.user_id, role };
      return checked
        ? addEmployeeRoleServer({ data })
        : removeEmployeeRoleServer({ data });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success("Role updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const offboard = useMutation({
    mutationFn: async ({ id, exitDate }: { id: string; exitDate: string }) => {
      return offboardEmployeeServer({ data: { employeeId: id, exitDate } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      setOffboardDraft(null);
      toast.success("Employee offboarded");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addTeam = useMutation({
    mutationFn: async ({
      name,
      department,
    }: {
      name: string;
      department?: string | null;
    }) => {
      await createTeamServer({ data: { name, department } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      setTeamName("");
      setTeamDepartment("");
      toast.success("Team added");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateTeamDepartment = useMutation({
    mutationFn: async ({
      teamId,
      department,
    }: {
      teamId: string;
      department: string | null;
    }) => {
      await updateTeamDepartmentServer({ data: { teamId, department } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Team department updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // F93/F18: both go through HR-checked, audited server functions now —
  // this used to be a raw `teams`/`employees` write straight from the
  // browser with no validation at all (any employee could be named lead of
  // any team; team reassignment had no server-side check).
  const setTeamLead = useMutation({
    mutationFn: async ({
      teamId,
      employeeId,
    }: {
      teamId: string;
      employeeId: string | null;
    }) => {
      await setTeamLeadServer({ data: { teamId, employeeId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Team lead updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const assignTeam = useMutation({
    mutationFn: async ({
      employeeId,
      teamId,
    }: {
      employeeId: string;
      teamId: string | null;
    }) => {
      await assignTeamServer({ data: { employeeId, teamId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Team updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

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

  return (
    <AppShell
      wide
      title="People & Teams"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={selected.length === 0}
            onClick={() => setNotifyOpen(true)}
          >
            <Mail className="mr-1.5 size-4" /> Notify
            {selected.length ? ` (${selected.length})` : ""}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/employees/bulk-upload">
              <Upload className="mr-1.5 size-4" /> Bulk upload
            </Link>
          </Button>
          {isHr && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/employees/bulk-salaries">
                <Upload className="mr-1.5 size-4" /> Bulk salaries
              </Link>
            </Button>
          )}
          <Button size="sm" asChild>
            <Link to="/onboard">
              <Plus className="mr-1.5 size-4" /> Onboard user
            </Link>
          </Button>
        </div>
      }
    >
      {/* Cockpit Operational Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            {isHr
              ? "Organization Directory & Role Governance"
              : "People & Team Directory"}
          </span>
          <span>• Asia/Kolkata (IST)</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-foreground font-medium">
            {employees.length} Active Member{employees.length === 1 ? "" : "s"}{" "}
            across {teams.length} Teams
          </span>
          {/* allowed exception: status dot */}
          <span className="inline-block size-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
          <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
            Active Roster
          </span>
        </div>
      </div>

      {/* Directory Search & Filter Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/70 bg-card p-3 shadow-xs">
        <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search by name, email, or code..."
              value={searchQuery}
              onChange={(e) => updateSearch({ search: e.target.value })}
              className="h-8 pl-8 pr-7 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => updateSearch({ search: undefined })}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Team:</span>
            <select
              aria-label="Filter by team"
              value={teamFilter}
              onChange={(e) => updateSearch({ teamId: e.target.value })}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value="all">All Teams</option>
              <option value="none">No Team</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Sort:</span>
            <select
              aria-label="Sort by"
              value={`${sortBy}-${sortOrder}`}
              onChange={(e) => {
                const [s, o] = e.target.value.split("-") as [
                  "name" | "team" | "role",
                  "asc" | "desc",
                ];
                updateSearch({ sort: s, order: o });
              }}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value="name-asc">Name (A-Z)</option>
              <option value="name-desc">Name (Z-A)</option>
              <option value="team-asc">Team (A-Z)</option>
              <option value="team-desc">Team (Z-A)</option>
              <option value="role-asc">Role (A-Z)</option>
              <option value="role-desc">Role (Z-A)</option>
            </select>
          </div>
          {(searchQuery ||
            teamFilter !== "all" ||
            sortBy !== "name" ||
            sortOrder !== "asc") && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                updateSearch({
                  search: undefined,
                  teamId: undefined,
                  sort: undefined,
                  order: undefined,
                })
              }
              className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              Reset
            </Button>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          Showing {filteredEmployees.length} of {employees.length} member
          {employees.length === 1 ? "" : "s"}
        </div>
      </div>

      <DataTableFrame className="rounded-md border border-border/80 bg-card text-card-foreground shadow-xs">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">
                <div className="flex items-center justify-center min-h-[24px] min-w-[24px]">
                  <input
                    type="checkbox"
                    className="size-4 cursor-pointer rounded border-border"
                    aria-label="Select everyone"
                    checked={
                      selected.length > 0 &&
                      selected.length === filteredEmployees.length
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? filteredEmployees.map((x) => x.id)
                          : [],
                      )
                    }
                  />
                </div>
              </th>
              <th className="px-3 py-2 text-left font-medium">Name</th>
              <th className="px-3 py-2 text-left font-medium">Email</th>
              <th className="px-3 py-2 text-left font-medium">Employee ID</th>
              <th className="px-3 py-2 text-left font-medium">Team</th>
              <th className="px-3 py-2 text-left font-medium">Role</th>
              <th className="px-3 py-2 text-left font-medium">Reports to</th>
              <th className="px-3 py-2 text-left font-medium">Account</th>
              {isHr && (
                <th className="px-3 py-2 text-right font-medium">
                  Base salary
                </th>
              )}
              <th className="px-3 py-2 text-left font-medium">Joined</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan={isHr ? 11 : 10} className="p-0">
                  <EmptyState
                    icon={Users}
                    heading={
                      employees.length === 0
                        ? "No employees found"
                        : "No matching employees"
                    }
                    subtext={
                      employees.length === 0
                        ? "No active employees or team members match your current view."
                        : "No employees match your search or filter criteria."
                    }
                    action={
                      employees.length > 0 &&
                      (searchQuery || teamFilter !== "all") ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            updateSearch({
                              search: undefined,
                              teamId: undefined,
                            })
                          }
                        >
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                </td>
              </tr>
            ) : (
              filteredEmployees.map((employee) => {
                const roles = employee.user_id
                  ? (rolesByUser.get(employee.user_id) ?? [])
                  : [];
                const canAssignTeam = canManageTeam({
                  roles: myRoles,
                  teamId: employee.team_id,
                  managedTeamIds,
                });
                return (
                  <tr
                    key={employee.id}
                    className="border-t hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-center min-h-[24px] min-w-[24px]">
                        <input
                          type="checkbox"
                          className="size-4 cursor-pointer rounded border-border"
                          aria-label={`Select ${employee.name}`}
                          checked={selected.includes(employee.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, employee.id]
                                : selected.filter((x) => x !== employee.id),
                            )
                          }
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2 font-medium">
                      <button
                        type="button"
                        onClick={() => setViewingEmployeeId(employee.id)}
                        className="text-left hover:underline hover:text-primary transition-colors cursor-pointer"
                        title="View employee profile"
                      >
                        {employee.name}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {employee.email}
                    </td>
                    <td className="px-3 py-2 text-xs font-mono text-muted-foreground">
                      {employee.employee_code ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      {canAssignTeam ? (
                        <select
                          aria-label={`Team for ${employee.name}`}
                          value={employee.team_id ?? ""}
                          onChange={(e) =>
                            assignTeam.mutate({
                              employeeId: employee.id,
                              teamId: e.target.value || null,
                            })
                          }
                          className="h-8 rounded-md border bg-background px-2 text-xs"
                        >
                          {/* Clearing a team is HR-only: can_manage_team(NULL) is false for managers. */}
                          {isHr && <option value="">No team</option>}
                          {assignableTeams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className="text-xs text-muted-foreground"
                          title="Only HR or a manager of this employee's team can reassign them"
                        >
                          {employee.team_id
                            ? (teamById.get(employee.team_id) ?? "—")
                            : "No team"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {isHr ? (
                        <div className="flex flex-col gap-1">
                          {/* D6: checkbox-style multi-role assignment — a
                              person may hold several roles at once. */}
                          <div className="flex flex-col gap-0.5">
                            {ASSIGNEE_ROLES.map((r) => {
                              const checked = roles.includes(r);
                              const lastRole = checked && roles.length === 1;
                              const soleAdmin =
                                r === "hr_admin" &&
                                checked &&
                                isSoleActiveAdmin(employee.id);
                              const disabled =
                                toggleRole.isPending ||
                                !employee.user_id ||
                                (checked && (lastRole || soleAdmin));
                              return (
                                <label
                                  key={r}
                                  className="flex items-center gap-1.5 text-xs min-h-[24px] cursor-pointer"
                                  title={
                                    soleAdmin
                                      ? "Sole HR Admin — assign another HR Admin first"
                                      : lastRole
                                        ? "This person's only role — assign another first"
                                        : undefined
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    className="size-4 cursor-pointer rounded border-border"
                                    aria-label={`${ROLE_LABEL[r]} for ${employee.name}`}
                                    checked={checked}
                                    disabled={disabled}
                                    onChange={(e) =>
                                      toggleRole.mutate({
                                        employee,
                                        role: r,
                                        checked: e.target.checked,
                                      })
                                    }
                                  />
                                  {ROLE_LABEL[r]}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {roles.map((r) => ROLE_LABEL[r] ?? r).join(", ") ||
                            "Employee"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {managerByEmployee.get(employee.id) ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip
                        status={
                          !employee.active
                            ? "offboarded"
                            : !employee.user_id
                              ? "pending_first_login"
                              : "active"
                        }
                      />
                    </td>
                    {isHr && (
                      <td className="px-3 py-2 text-right">
                        {salaryByEmployee.has(employee.id) ? (
                          <span className="font-mono text-xs">
                            {formatMoney(
                              salaryByEmployee.get(employee.id) ?? 0,
                            )}
                          </span>
                        ) : (
                          <StatusChip status="missing_salary" />
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2 text-muted-foreground">
                      {employee.join_date}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setDraft({
                              id: employee.id,
                              name: employee.name,
                              email: employee.email,
                              team_id: employee.team_id ?? "",
                              join_date: employee.join_date,
                              phone_number: employee.phone_number ?? "",
                              employee_code: employee.employee_code ?? "",
                              reporting_manager_id:
                                employee.reporting_manager_id ?? "",
                              skip_level_manager_id:
                                employee.skip_level_manager_id ?? "",
                              hr_contact_id: employee.hr_contact_id ?? "",
                              pan: statutoryById.get(employee.id)?.pan ?? "",
                              uan: statutoryById.get(employee.id)?.uan ?? "",
                              esi_number:
                                statutoryById.get(employee.id)?.esi_number ??
                                "",
                              is_pf_eligible: employee.is_pf_eligible ?? true,
                              pf_capped: employee.pf_capped ?? true,
                              is_esi_eligible: employee.is_esi_eligible ?? true,
                              monthly_tds: String(
                                statutoryById.get(employee.id)?.monthly_tds ??
                                  "",
                              ),
                              bank_name:
                                statutoryById.get(employee.id)?.bank_name ?? "",
                              bank_account_number:
                                statutoryById.get(employee.id)
                                  ?.bank_account_number ?? "",
                              bank_ifsc:
                                statutoryById.get(employee.id)?.bank_ifsc ?? "",
                              bank_account_holder_name:
                                statutoryById.get(employee.id)
                                  ?.bank_account_holder_name ?? "",
                            })
                          }
                        >
                          Edit
                        </Button>
                        {isHr && employee.active && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isSoleActiveAdmin(employee.id)}
                            title={
                              isSoleActiveAdmin(employee.id)
                                ? "Cannot offboard the only active HR Admin."
                                : undefined
                            }
                            className="text-destructive-text hover:bg-destructive/10 hover:text-destructive-text disabled:opacity-40"
                            onClick={() =>
                              setOffboardDraft({
                                id: employee.id,
                                name: employee.name,
                                exitDate: getTodayInIst(),
                              })
                            }
                          >
                            Offboard
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </DataTableFrame>

      <h2 className="mt-8 text-base font-semibold tracking-tight">Teams</h2>
      <div className="mt-3 overflow-hidden rounded-md border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Team</th>
              <th className="px-3 py-2 text-left font-medium">Department</th>
              <th className="px-3 py-2 text-left font-medium">Lead</th>
            </tr>
          </thead>
          <tbody>
            {teams.map((team) => (
              <tr key={team.id} className="border-t">
                <td className="px-3 py-2 font-medium">{team.name}</td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Department for ${team.name}`}
                    value={team.department ?? ""}
                    onChange={(e) =>
                      updateTeamDepartment.mutate({
                        teamId: team.id,
                        department: e.target.value || null,
                      })
                    }
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">Unassigned</option>
                    <option value="Engineering">Engineering</option>
                    <option value="Product & Design">Product & Design</option>
                    <option value="Human Resources">Human Resources</option>
                    <option value="Executive & Leadership">
                      Executive & Leadership
                    </option>
                    <option value="Operations & Administration">
                      Operations & Administration
                    </option>
                    <option value="General">General</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Team lead for ${team.name}`}
                    value={team.lead_employee_id ?? ""}
                    onChange={(e) =>
                      setTeamLead.mutate({
                        teamId: team.id,
                        employeeId: e.target.value || null,
                      })
                    }
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">No lead</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Input
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          placeholder="New team name"
          className="h-9 w-56"
          maxLength={60}
        />
        <select
          aria-label="Department for new team"
          value={teamDepartment}
          onChange={(e) => setTeamDepartment(e.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-xs"
        >
          <option value="">Select department (optional)</option>
          <option value="Engineering">Engineering</option>
          <option value="Product & Design">Product & Design</option>
          <option value="Human Resources">Human Resources</option>
          <option value="Executive & Leadership">Executive & Leadership</option>
          <option value="Operations & Administration">
            Operations & Administration
          </option>
          <option value="General">General</option>
        </select>
        <Button
          variant="outline"
          onClick={() =>
            addTeam.mutate({ name: teamName, department: teamDepartment })
          }
        >
          Add team
        </Button>
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit employee" : "New employee"}
            </DialogTitle>
            <DialogDescription>
              Update details for an existing person. New accounts are created
              from the Onboard screen.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="ename">Name</Label>
                <Input
                  id="ename"
                  value={draft.name}
                  maxLength={100}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="eemail">Email</Label>
                <Input
                  id="eemail"
                  type="email"
                  value={draft.email}
                  maxLength={255}
                  onChange={(e) =>
                    setDraft({ ...draft, email: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="eteam">Team</Label>
                <select
                  id="eteam"
                  value={draft.team_id}
                  onChange={(e) =>
                    setDraft({ ...draft, team_id: e.target.value })
                  }
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="">No team</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ejoin">Join date</Label>
                <Input
                  id="ejoin"
                  type="date"
                  value={draft.join_date}
                  onChange={(e) =>
                    setDraft({ ...draft, join_date: e.target.value })
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ephone">Phone number</Label>
                  <Input
                    id="ephone"
                    value={draft.phone_number}
                    maxLength={40}
                    onChange={(e) =>
                      setDraft({ ...draft, phone_number: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ecode">Employee ID</Label>
                  <Input
                    id="ecode"
                    value={draft.employee_code}
                    maxLength={40}
                    onChange={(e) =>
                      setDraft({ ...draft, employee_code: e.target.value })
                    }
                  />
                </div>
              </div>
              {(
                [
                  {
                    id: "erm",
                    label: "Reports to",
                    key: "reporting_manager_id",
                  },
                  {
                    id: "eskip",
                    label: "Skip-level manager",
                    key: "skip_level_manager_id",
                  },
                  { id: "ehr", label: "HR contact", key: "hr_contact_id" },
                ] as const
              ).map((field) => (
                <div key={field.id} className="space-y-1.5">
                  <Label htmlFor={field.id}>{field.label}</Label>
                  <select
                    id={field.id}
                    value={draft[field.key]}
                    onChange={(e) =>
                      setDraft({ ...draft, [field.key]: e.target.value })
                    }
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="">Not set</option>
                    {employees
                      .filter((e) => e.id !== draft.id)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                  </select>
                </div>
              ))}

              <div className="pt-3 border-t space-y-3">
                <p className="text-xs font-semibold text-foreground">
                  Statutory Deductions &amp; Tax Details
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="epan">PAN</Label>
                    <Input
                      id="epan"
                      value={draft.pan}
                      maxLength={10}
                      placeholder="ABCDE1234F"
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          pan: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="euan">UAN</Label>
                    <Input
                      id="euan"
                      value={draft.uan}
                      maxLength={20}
                      placeholder="12 digits"
                      onChange={(e) =>
                        setDraft({ ...draft, uan: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="eesi">ESI Number</Label>
                    <Input
                      id="eesi"
                      value={draft.esi_number}
                      maxLength={20}
                      placeholder="17 digits"
                      onChange={(e) =>
                        setDraft({ ...draft, esi_number: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="etds">Monthly TDS (₹)</Label>
                    <Input
                      id="etds"
                      type="number"
                      min={0}
                      value={draft.monthly_tds}
                      placeholder="0"
                      onChange={(e) =>
                        setDraft({ ...draft, monthly_tds: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-2 pt-1">
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.is_pf_eligible}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            is_pf_eligible: e.target.checked,
                          })
                        }
                      />
                      PF Eligible (12% of Basic)
                    </label>
                    {draft.is_pf_eligible && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground pl-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.pf_capped}
                          onChange={(e) =>
                            setDraft({ ...draft, pf_capped: e.target.checked })
                          }
                        />
                        Cap at ₹15k wage ceiling (₹1,800/mo)
                      </label>
                    )}
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.is_esi_eligible}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            is_esi_eligible: e.target.checked,
                          })
                        }
                      />
                      ESI Eligible (0.75% if Gross &le; ₹21k)
                    </label>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t space-y-3">
                <p className="text-xs font-semibold text-foreground">
                  Direct Salary Bank Details
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankname">Bank Name</Label>
                    <Input
                      id="ebankname"
                      value={draft.bank_name}
                      placeholder="e.g. HDFC Bank, ICICI Bank"
                      onChange={(e) =>
                        setDraft({ ...draft, bank_name: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankaccname">
                      Beneficiary / Holder Name
                    </Label>
                    <Input
                      id="ebankaccname"
                      value={draft.bank_account_holder_name}
                      placeholder="Name as registered on account"
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          bank_account_holder_name: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankacc">Bank Account Number</Label>
                    <Input
                      id="ebankacc"
                      value={draft.bank_account_number}
                      placeholder="Account number"
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          bank_account_number: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankifsc">IFSC Code</Label>
                    <Input
                      id="ebankifsc"
                      value={draft.bank_ifsc}
                      maxLength={11}
                      placeholder="e.g. HDFC0001234"
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          bank_ifsc: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => draft && saveEmployee.mutate(draft)}
              disabled={saveEmployee.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!salaryDraft}
        onOpenChange={(open) => !open && setSalaryDraft(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Base salary</DialogTitle>
            <DialogDescription>
              {salaryDraft?.name} — used to derive per-day pay in payroll runs.
              Only HR / Admin can see this.
            </DialogDescription>
          </DialogHeader>
          {salaryDraft && (
            <div className="space-y-1.5">
              <Label htmlFor="salary">Amount per period</Label>
              <Input
                id="salary"
                type="number"
                min={0}
                step="0.01"
                value={salaryDraft.amount}
                onChange={(e) =>
                  setSalaryDraft({ ...salaryDraft, amount: e.target.value })
                }
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSalaryDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                salaryDraft &&
                saveSalary.mutate({
                  id: salaryDraft.id,
                  amount: salaryDraft.amount,
                })
              }
              disabled={saveSalary.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!offboardDraft}
        onOpenChange={(open) => {
          if (!open) {
            setOffboardDraft(null);
            setOffboardConsent(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Offboard Employee
            </DialogTitle>
            <DialogDescription>
              Deactivate {offboardDraft?.name} and terminate active access.
            </DialogDescription>
          </DialogHeader>
          {offboardDraft && (
            <div className="space-y-3 py-2 text-xs">
              <div className="space-y-1.5">
                <Label htmlFor="exit-date" className="text-xs">
                  Last Working Day (Exit Date)
                </Label>
                <Input
                  id="exit-date"
                  type="date"
                  value={offboardDraft.exitDate}
                  onChange={(e) =>
                    setOffboardDraft({
                      ...offboardDraft,
                      exitDate: e.target.value,
                    })
                  }
                  className="h-8 text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Days past this date are excluded from future payroll runs.
                  Final month payroll will prorate automatically.
                </p>
              </div>

              <div className="rounded border bg-muted/40 p-3 space-y-1.5">
                <div className="font-semibold text-foreground">
                  Operational Impact Checklist:
                </div>
                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                  <li>
                    Active authentication sessions and passwords will be
                    immediately terminated.
                  </li>
                  <li>
                    Pending leave requests awaiting decision will be
                    auto-rejected.
                  </li>
                  <li>
                    Approved future leave entries after the exit date will be
                    auto-withdrawn.
                  </li>
                  <li>
                    Historical payroll and tax records are permanently
                    preserved.
                  </li>
                </ul>
              </div>

              {isSoleActiveAdmin(offboardDraft.id) && (
                <div className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive-text font-medium">
                  Zero-Admin Safeguard: This employee is the sole active HR
                  Admin. At least one active HR Admin is required to manage the
                  organization. You must appoint or activate another HR Admin
                  before offboarding this account.
                </div>
              )}

              <label className="flex items-start gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isSoleActiveAdmin(offboardDraft.id)}
                  checked={offboardConsent}
                  onChange={(e) => setOffboardConsent(e.target.checked)}
                  className="mt-0.5 size-3.5 rounded border-input cursor-pointer"
                />
                <span className="text-[11px] leading-tight">
                  I confirm that {offboardDraft.name} is separating from the
                  organization and understand their access will be revoked
                  immediately.
                </span>
              </label>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setOffboardDraft(null);
                setOffboardConsent(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={
                offboard.isPending ||
                !offboardConsent ||
                isSoleActiveAdmin(offboardDraft?.id)
              }
              onClick={() => offboardDraft && offboard.mutate(offboardDraft)}
            >
              Confirm Offboarding
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <NotifyDialog
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
        employees={employees
          .filter((e) => selected.includes(e.id))
          .map((e) => ({ id: e.id, name: e.name }))}
      />
      <EmployeeProfileDialog
        open={!!viewingEmployeeId}
        onOpenChange={(open) => !open && setViewingEmployeeId(null)}
        employeeId={viewingEmployeeId}
        statutory={
          viewingEmployeeId ? statutoryById.get(viewingEmployeeId) : undefined
        }
      />
    </AppShell>
  );
}
