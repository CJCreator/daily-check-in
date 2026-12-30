import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Layers,
  List,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sliders,
  Users,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { toastError } from "@/lib/friendly-error";
import { setEmployeeShift } from "@/lib/shift.functions";
import {
  buildDailyHoursDashboard,
  type EmployeeDayRecord,
} from "@/lib/departments";
import {
  employeesQuery,
  holidaysQuery,
  meQuery,
  salaryRulesQuery,
  requestsOnDateQuery,
  teamsQuery,
} from "@/lib/data";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  DEFAULT_SHIFT,
  shiftSettingsQuery,
  shortTime,
  workBreaksQuery,
  workSessionsQuery,
} from "@/lib/worktime";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

import { DashboardFilters } from "./DashboardFilters";
import { DashboardGroups } from "./DashboardGroups";
import { DashboardKpis } from "./DashboardKpis";
import { TimelineDialog } from "./TimelineDialog";

export function HrWorkHoursDashboard() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(getTodayInIst());
  const [dateError, setDateError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [teamFilter, setTeamFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"hierarchy" | "teams" | "flat">(
    "hierarchy",
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    new Set(),
  );
  const [selectedTimelineEmp, setSelectedTimelineEmp] =
    useState<EmployeeDayRecord | null>(null);

  const { data: me } = useQuery(meQuery);
  const employeesQ = useQuery(employeesQuery);
  const { data: employees = [] } = employeesQ;
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);
  const sessionsQ = useQuery(workSessionsQuery(date));
  const { data: sessions = [], isFetching: isFetchingSessions } = sessionsQ;
  const breaksQ = useQuery(
    workBreaksQuery(
      date,
      sessions.map((s) => s.id),
    ),
  );
  const { data: breaks = [], isFetching: isFetchingBreaks } = breaksQ;
  const { data: holidays = [] } = useQuery(holidaysQuery);
  const { data: salaryRules = [] } = useQuery(salaryRulesQuery);
  const leaveQ = useQuery(requestsOnDateQuery(date));
  const { data: leaveRequests = [] } = leaveQ;

  const isHr = holdsAtLeast(me?.roles ?? [], "worktime.view", "org");
  const isManager = roleGrantsAtLeast(
    me?.roles ?? [],
    "manager",
    "worktime.view",
    "managed",
  );

  // Build the complete grouped data model
  const dashboard = useMemo(() => {
    return buildDailyHoursDashboard({
      date,
      employees,
      teams,
      sessions,
      breaks,
      settings,
      companyHolidays: holidays,
      salaryRules,
      leaveRequests: leaveRequests.map((r) => ({
        employee_id: r.employee_id,
        date: r.date,
        status: r.status,
      })),
    });
  }, [
    date,
    employees,
    teams,
    sessions,
    breaks,
    settings,
    holidays,
    salaryRules,
    leaveRequests,
  ]);

  const setShift = useServerFn(setEmployeeShift);
  const saveEmployeeShift = useMutation({
    mutationFn: async (input: { id: string; start: string; end: string }) => {
      await setShift({
        data: { employeeId: input.id, start: input.start, end: input.end },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast.success("Personal timings updated.");
    },
    onError: (e: Error) => toastError(e),
  });

  function toggleCollapse(key: string) {
    const next = new Set(collapsedGroups);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setCollapsedGroups(next);
  }

  function collapseAll() {
    const allKeys = new Set<string>();
    for (const d of dashboard.departments) {
      allKeys.add(`dept-${d.department}`);
      for (const t of d.teams) {
        allKeys.add(`team-${d.department}-${t.teamId ?? "unassigned"}`);
      }
    }
    setCollapsedGroups(allKeys);
  }

  function expandAll() {
    setCollapsedGroups(new Set());
  }

  function stepDate(days: number) {
    // F67: use IST-safe addDaysIso instead of d.toISOString().slice(0, 10)
    const iso = addDaysIso(date, days);
    const today = getTodayInIst();
    if (iso <= today) {
      setDate(iso);
      setDateError(null);
    }
  }

  function changeDate(value: string) {
    // Clearing the field would make the queries run for an empty date.
    if (!value) {
      setDateError("Choose a date to see hours.");
      return;
    }
    if (value > getTodayInIst()) {
      setDateError("Choose today or an earlier date.");
      return;
    }
    setDateError(null);
    setDate(value);
  }

  async function refreshLive() {
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["work-sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["work-breaks"] }),
      ]);
      toast.success("Hours and breaks are up to date.");
    } catch (e) {
      toastError(e);
    } finally {
      setRefreshing(false);
    }
  }

  // Filtering employees
  const matchesFilter = useCallback(
    (rec: EmployeeDayRecord) => {
      if (departmentFilter !== "all" && rec.department !== departmentFilter) {
        return false;
      }
      if (teamFilter !== "all" && rec.team?.id !== teamFilter) {
        return false;
      }
      if (statusFilter !== "all" && rec.liveStatus !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = rec.employee.name.toLowerCase().includes(q);
        const matchCode =
          rec.employee.employee_code?.toLowerCase().includes(q) ?? false;
        const matchEmail = rec.employee.email.toLowerCase().includes(q);
        return matchName || matchCode || matchEmail;
      }
      return true;
    },
    [departmentFilter, teamFilter, statusFilter, searchQuery],
  );

  // Filtered department rollups
  const filteredDepartments = useMemo(() => {
    return dashboard.departments
      .map((dept) => {
        const filteredTeams = dept.teams
          .map((team) => {
            const filteredEmps = team.employees.filter(matchesFilter);
            return {
              ...team,
              employees: filteredEmps,
            };
          })
          .filter((team) => team.employees.length > 0);

        return {
          ...dept,
          teams: filteredTeams,
        };
      })
      .filter((dept) => dept.teams.length > 0);
  }, [dashboard, matchesFilter]);

  // Flat employee list for flat mode
  const filteredFlatEmployees = useMemo(() => {
    return dashboard.allEmployees.filter(matchesFilter);
  }, [dashboard, matchesFilter]);

  const allFilteredCount = filteredFlatEmployees.length;

  const roleTitle = isHr
    ? "Daily hours and breaks"
    : isManager
      ? "Your teams' hours and breaks"
      : "Team hours and breaks";

  // Headcount, sessions, breaks and leave drive every section below the date controls.
  // The breaks query stays idle (pending) when nobody has a session, so it only
  // counts toward the error state.
  const dashboardQuery = {
    data: dashboard,
    isPending: employeesQ.isPending || sessionsQ.isPending || leaveQ.isPending,
    isError:
      employeesQ.isError ||
      sessionsQ.isError ||
      breaksQ.isError ||
      leaveQ.isError,
    error: employeesQ.error ?? sessionsQ.error ?? breaksQ.error ?? leaveQ.error,
    refetch: () => {
      void employeesQ.refetch();
      void sessionsQ.refetch();
      void breaksQ.refetch();
      void leaveQ.refetch();
    },
  };

  return (
    <AppShell title={roleTitle} wide>
      {/* Time zone and standard shift */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 surface px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" aria-hidden="true" />
          <span>All times are India time</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-foreground font-medium">
            Standard shift: {shortTime(settings.start_time)} –{" "}
            {shortTime(settings.end_time)}
          </span>
        </div>
      </div>

      {/* Top Controls & Navigation Bar */}
      <div className="mb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Picker & Prev/Today/Next Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center surface p-1">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => stepDate(-1)}
                aria-label="Previous day"
                title="Previous day"
              >
                <ArrowLeft className="size-3.5" />
              </Button>
              <Input
                type="date"
                aria-label="Dashboard date"
                aria-invalid={dateError ? true : undefined}
                aria-describedby={
                  dateError ? "work-hours-date-error" : undefined
                }
                value={date}
                max={getTodayInIst()}
                onChange={(e) => changeDate(e.target.value)}
                className="h-8 w-36 border-0 bg-transparent text-xs font-semibold focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={date >= getTodayInIst()}
                onClick={() => stepDate(1)}
                aria-label="Next day"
                title="Next day"
              >
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
            {dateError && (
              <FieldError id="work-hours-date-error">{dateError}</FieldError>
            )}

            {date !== getTodayInIst() && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => {
                  setDate(getTodayInIst());
                  setDateError(null);
                }}
              >
                <Calendar className="size-3.5 text-primary" />
                Go to today
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => void refreshLive()}
              disabled={refreshing || isFetchingSessions || isFetchingBreaks}
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-3.5 ${refreshing || isFetchingSessions || isFetchingBreaks ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>

          {/* View Mode & Grouping Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              label="Group employees by"
              value={viewMode}
              onValueChange={setViewMode}
              options={[
                {
                  value: "hierarchy",
                  label: (
                    <span className="flex items-center gap-1">
                      <Layers className="size-3" aria-hidden="true" />
                      Department and team
                    </span>
                  ),
                },
                {
                  value: "teams",
                  label: (
                    <span className="flex items-center gap-1">
                      <Users className="size-3" aria-hidden="true" />
                      By team
                    </span>
                  ),
                },
                {
                  value: "flat",
                  label: (
                    <span className="flex items-center gap-1">
                      <List className="size-3" aria-hidden="true" />
                      Flat list
                    </span>
                  ),
                },
              ]}
            />

            {viewMode !== "flat" && (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={expandAll}
                  className="h-8 text-xs gap-1"
                  aria-label="Expand all groups"
                >
                  <Maximize2 className="size-3" />
                  Expand
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={collapseAll}
                  className="h-8 text-xs gap-1"
                  aria-label="Collapse all groups"
                >
                  <Minimize2 className="size-3" />
                  Collapse
                </Button>
              </div>
            )}

            {isHr && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
              >
                <Link to="/policies" search={{ tab: "shifts" }}>
                  <Sliders className="size-3.5" />
                  Shift policy
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      <QueryState query={dashboardQuery}>
        {() => (
          <>
            <div className="mb-5 space-y-3">
              <DashboardKpis dashboard={dashboard} />

              <DashboardFilters
                dashboard={dashboard}
                teams={teams}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                departmentFilter={departmentFilter}
                setDepartmentFilter={setDepartmentFilter}
                teamFilter={teamFilter}
                setTeamFilter={setTeamFilter}
                statusFilter={statusFilter}
                setStatusFilter={setStatusFilter}
                allFilteredCount={allFilteredCount}
              />
            </div>

            {allFilteredCount > 0 ? (
              <DashboardGroups
                viewMode={viewMode}
                filteredDepartments={filteredDepartments}
                filteredFlatEmployees={filteredFlatEmployees}
                collapsedGroups={collapsedGroups}
                toggleCollapse={toggleCollapse}
                isHr={isHr}
                setSelectedTimelineEmp={setSelectedTimelineEmp}
                saveShift={(input) => saveEmployeeShift.mutate(input)}
              />
            ) : (
              <div className="rounded-md border border-dashed p-10 text-center text-xs text-muted-foreground">
                {dashboard.totalEmployees === 0
                  ? "No employees to show yet."
                  : "No employees match your search or filters."}
              </div>
            )}
          </>
        )}
      </QueryState>

      <TimelineDialog
        selectedTimelineEmp={selectedTimelineEmp}
        setSelectedTimelineEmp={setSelectedTimelineEmp}
        date={date}
      />
    </AppShell>
  );
}
