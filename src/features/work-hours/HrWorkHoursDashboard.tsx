import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import {
  buildDailyHoursDashboard,
  type EmployeeDayRecord,
} from "@/lib/departments";
import {
  employeesQuery,
  holidaysQuery,
  meQuery,
  salaryRulesQuery,
  scopedRequestsQuery,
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
  const { data: leaveRequests = [] } = useQuery(scopedRequestsQuery);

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
      leaveRequests: (leaveRequests as any[]).map((r) => ({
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

  const saveEmployeeShift = useMutation({
    mutationFn: async (input: { id: string; start: string; end: string }) => {
      const { error } = await supabase
        .from("employees")
        .update({
          shift_start_time: input.start ? input.start : null,
          shift_end_time: input.end ? input.end : null,
        })
        .eq("id", input.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast.success("Personal timings updated.");
    },
    onError: (e: Error) => toast.error(e.message),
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
    ? "Daily Hours & Breaks Dashboard"
    : isManager
      ? "Management: Shift Hours & Breaks"
      : "Team Shift Hours & Ergonomics";

  // Headcount, sessions and breaks drive every section below the date controls.
  // The breaks query stays idle (pending) when nobody has a session, so it only
  // counts toward the error state.
  const dashboardQuery = {
    data: dashboard,
    isPending: employeesQ.isPending || sessionsQ.isPending,
    isError: employeesQ.isError || sessionsQ.isError || breaksQ.isError,
    error: employeesQ.error ?? sessionsQ.error ?? breaksQ.error,
    refetch: () => {
      void employeesQ.refetch();
      void sessionsQ.refetch();
      void breaksQ.refetch();
    },
  };

  return (
    <AppShell title={roleTitle} wide>
      {/* Cockpit Operational Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            {isHr
              ? "Organization Shift Hours & Telemetry"
              : isManager
                ? "Departmental Shift Hours Cockpit"
                : "Team Shift Hours & Ergonomics"}
          </span>
          <span>• Asia/Kolkata (IST)</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-foreground font-medium">
            Standard Shift: {shortTime(settings.start_time)} –{" "}
            {shortTime(settings.end_time)}
          </span>
        </div>
      </div>

      {/* Top Controls & Navigation Bar */}
      <div className="mb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Picker & Prev/Today/Next Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-md border bg-card p-1 shadow-xs">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => stepDate(-1)}
                title="Previous Day"
              >
                <ArrowLeft className="size-3.5" />
              </Button>
              <Input
                type="date"
                aria-label="Dashboard date"
                value={date}
                max={getTodayInIst()}
                onChange={(e) => setDate(e.target.value)}
                className="h-7 w-36 border-0 bg-transparent text-xs font-semibold focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                disabled={date >= getTodayInIst()}
                onClick={() => stepDate(1)}
                title="Next Day"
              >
                <ArrowRight className="size-3.5" />
              </Button>
            </div>

            {date !== getTodayInIst() && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => setDate(getTodayInIst())}
              >
                <Calendar className="size-3.5 text-primary" />
                Go to Today
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => {
                queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
                queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
                toast.success("Live attendance data refreshed");
              }}
              disabled={isFetchingSessions || isFetchingBreaks}
            >
              <RefreshCw
                className={`size-3.5 ${isFetchingSessions || isFetchingBreaks ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>

          {/* View Mode & Grouping Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-md border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("hierarchy")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  viewMode === "hierarchy"
                    ? "bg-card text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Layers className="size-3" />
                Dept &amp; Team
              </button>
              <button
                type="button"
                onClick={() => setViewMode("teams")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  viewMode === "teams"
                    ? "bg-card text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Users className="size-3" />
                By Team
              </button>
              <button
                type="button"
                onClick={() => setViewMode("flat")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  viewMode === "flat"
                    ? "bg-card text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <List className="size-3" />
                Flat List
              </button>
            </div>

            {viewMode !== "flat" && (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={expandAll}
                  className="h-8 text-xs gap-1"
                  title="Expand all groups"
                >
                  <Maximize2 className="size-3" />
                  Expand
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={collapseAll}
                  className="h-8 text-xs gap-1"
                  title="Collapse all groups"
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
                  Shift Policy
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

            {allFilteredCount === 0 && (
              <div className="rounded-md border border-dashed p-10 text-center text-xs text-muted-foreground">
                No employees match your search or filter criteria.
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
