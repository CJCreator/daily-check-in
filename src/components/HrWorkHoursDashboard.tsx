import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coffee,
  Eye,
  Filter,
  Layers,
  List,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  Sliders,
  Sparkles,
  User,
  Users,
  Utensils,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusChip } from "@/components/StatusChip";
import { supabase } from "@/integrations/supabase/client";
import {
  DEPARTMENT_METADATA,
  buildDailyHoursDashboard,
  type DepartmentRollup,
  type EmployeeDayRecord,
  type LiveAttendanceStatus,
  type TeamRollup,
} from "@/lib/departments";
import {
  employeesQuery,
  holidaysQuery,
  meQuery,
  salaryRulesQuery,
  scopedRequestsQuery,
  teamsQuery,
  type Employee,
} from "@/lib/data";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  DEFAULT_SHIFT,
  formatMinutes,
  istClock,
  shiftSettingsQuery,
  shortTime,
  workBreaksQuery,
  workSessionsQuery,
} from "@/lib/worktime";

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
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);
  const { data: sessions = [], isFetching: isFetchingSessions } = useQuery(
    workSessionsQuery(date),
  );
  const { data: breaks = [], isFetching: isFetchingBreaks } = useQuery(
    workBreaksQuery(
      date,
      sessions.map((s) => s.id),
    ),
  );
  const { data: holidays = [] } = useQuery(holidaysQuery);
  const { data: salaryRules = [] } = useQuery(salaryRulesQuery);
  const { data: leaveRequests = [] } = useQuery(scopedRequestsQuery);

  const isHr = me?.roles.includes("hr_admin") ?? false;
  const isManager = me?.roles.includes("manager") ?? false;

  // Settings editing states
  const [orgStart, setOrgStart] = useState<string | null>(null);
  const [orgEnd, setOrgEnd] = useState<string | null>(null);
  const [maxHours, setMaxHours] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  const saveSettings = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("work_shift_settings")
        .update({
          start_time: shortTime(orgStart ?? settings.start_time),
          end_time: shortTime(orgEnd ?? settings.end_time),
          max_daily_hours: Number(maxHours ?? settings.max_daily_hours),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["work-shift-settings"] });
      toast.success("Standard shift timings updated.");
      setSettingsOpen(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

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
            Standard Shift: 8h 30m
          </span>
          {/* allowed exception: status dot */}
          <span className="inline-block size-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
          <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
            Live Telemetry
          </span>
        </div>
      </div>

      {/* Top Controls & Navigation Bar */}
      <div className="mb-5 space-y-3">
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
                variant={settingsOpen ? "secondary" : "outline"}
                size="sm"
                onClick={() => setSettingsOpen(!settingsOpen)}
                className="h-8 text-xs gap-1.5"
              >
                <Sliders className="size-3.5" />
                Shift Policy
              </Button>
            )}
          </div>
        </div>

        {/* Executive KPI Metric Banners */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Headcount</span>
              <Users className="size-4 text-primary" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {dashboard.totalEmployees}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Active in system
            </p>
          </div>

          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Checked In</span>
              <CheckCircle2 className="size-4 text-emerald-800 dark:text-emerald-400" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {dashboard.checkedInCount}
              <span className="text-xs font-normal text-muted-foreground ml-1.5">
                (
                {dashboard.totalEmployees > 0
                  ? Math.round(
                      (dashboard.checkedInCount / dashboard.totalEmployees) *
                        100,
                    )
                  : 0}
                %)
              </span>
            </div>
            <p className="text-[11px] text-emerald-800 dark:text-emerald-400">
              {dashboard.workingCount} currently working
            </p>
          </div>

          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Productive Hours</span>
              <Clock className="size-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {formatMinutes(dashboard.totalWorkedMinutes)}
            </div>
            <p className="text-[11px] text-muted-foreground">Net worked time</p>
          </div>

          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Total Breaks</span>
              <Coffee className="size-4 text-amber-800 dark:text-amber-400" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {formatMinutes(dashboard.totalBreakMinutes)}
            </div>
            <p className="text-[11px] text-amber-800 dark:text-amber-400">
              {dashboard.onBreakCount} on break now
            </p>
          </div>

          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Total Lunch</span>
              <Utensils className="size-4 text-purple-600 dark:text-purple-400" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {formatMinutes(dashboard.totalLunchMinutes)}
            </div>
            <p className="text-[11px] text-purple-600 dark:text-purple-400">
              {dashboard.onLunchCount} at lunch now
            </p>
          </div>

          <div className="rounded-md border bg-card p-3 shadow-none">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Attendance Gap</span>
              <Building2 className="size-4 text-slate-500" />
            </div>
            <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
              {dashboard.notCheckedInCount}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Not yet logged in
            </p>
          </div>
        </div>

        {/* Shift Policy Panel (Collapsible for HR Admin) */}
        {isHr && settingsOpen && (
          <div className="rounded-md border border-primary/30 bg-card p-4 duration-200 animate-in fade-in-0">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Organization Shift Standards &amp; Overtime Rules
                </h3>
                <p className="text-xs text-muted-foreground">
                  Applies organization-wide to all employees who do not have
                  custom personal shift overrides.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setSettingsOpen(false)}
              >
                Close
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-3 pt-1">
              <div>
                <Label className="text-xs" htmlFor="org-shift-start">
                  Standard Start
                </Label>
                <Input
                  id="org-shift-start"
                  type="time"
                  className="h-8 w-32 text-xs"
                  aria-label="Organisation standard shift start time"
                  value={shortTime(orgStart ?? settings.start_time)}
                  onChange={(e) => setOrgStart(e.target.value)}
                />
              </div>
              <div>
                <Label className="text-xs" htmlFor="org-shift-end">
                  Standard End
                </Label>
                <Input
                  id="org-shift-end"
                  type="time"
                  className="h-8 w-32 text-xs"
                  aria-label="Organisation standard shift end time"
                  value={shortTime(orgEnd ?? settings.end_time)}
                  onChange={(e) => setOrgEnd(e.target.value)}
                />
              </div>
              <div>
                <Label className="text-xs" htmlFor="org-shift-cap">
                  Daily Cap (Hours)
                </Label>
                <Input
                  id="org-shift-cap"
                  type="number"
                  step="0.5"
                  min="1"
                  max="24"
                  className="h-8 w-32 text-xs"
                  aria-label="Organisation daily hours cap"
                  value={maxHours ?? String(settings.max_daily_hours)}
                  onChange={(e) => setMaxHours(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                disabled={saveSettings.isPending}
                onClick={() => saveSettings.mutate()}
                className="h-8 text-xs"
              >
                Save Shift Standards
              </Button>
            </div>
          </div>
        )}

        {/* Filter and Search Bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search employees by name, employee code, or email"
              placeholder="Search by name, employee code, or email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="w-48">
            <Select
              value={departmentFilter}
              onValueChange={setDepartmentFilter}
            >
              <SelectTrigger
                aria-label="Filter by department"
                className="h-8 text-xs"
              >
                <SelectValue placeholder="Department" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All Departments ({dashboard.departments.length})
                </SelectItem>
                {dashboard.departments.map((d) => (
                  <SelectItem
                    key={d.department}
                    value={d.department}
                    className="text-xs"
                  >
                    {d.department} ({d.totalEmployees})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-44">
            <Select value={teamFilter} onValueChange={setTeamFilter}>
              <SelectTrigger
                aria-label="Filter by team"
                className="h-8 text-xs"
              >
                <SelectValue placeholder="Team" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All Teams ({teams.length})
                </SelectItem>
                {teams.map((t) => (
                  <SelectItem key={t.id} value={t.id} className="text-xs">
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-40">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger
                aria-label="Filter by live status"
                className="h-8 text-xs"
              >
                <SelectValue placeholder="Live Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All Statuses
                </SelectItem>
                <SelectItem value="working" className="text-xs">
                  Working ({dashboard.workingCount})
                </SelectItem>
                <SelectItem value="on_break" className="text-xs">
                  On Break ({dashboard.onBreakCount})
                </SelectItem>
                <SelectItem value="on_lunch" className="text-xs">
                  On Lunch ({dashboard.onLunchCount})
                </SelectItem>
                <SelectItem value="checked_out" className="text-xs">
                  Checked Out ({dashboard.checkedOutCount})
                </SelectItem>
                <SelectItem value="not_checked_in" className="text-xs">
                  Not In ({dashboard.notCheckedInCount})
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {(departmentFilter !== "all" ||
            teamFilter !== "all" ||
            statusFilter !== "all" ||
            searchQuery.trim() !== "") && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDepartmentFilter("all");
                setTeamFilter("all");
                setStatusFilter("all");
                setSearchQuery("");
              }}
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
            >
              Clear filters
            </Button>
          )}

          <div className="ml-auto text-xs text-muted-foreground font-medium">
            Showing {allFilteredCount} of {dashboard.totalEmployees} employees
          </div>
        </div>
      </div>

      {/* Main Grouped Content Area */}
      {viewMode === "hierarchy" && (
        <div className="space-y-4">
          {filteredDepartments.map((dept) => {
            const isDeptCollapsed = collapsedGroups.has(
              `dept-${dept.department}`,
            );
            const meta = DEPARTMENT_METADATA[dept.department] ??
              DEPARTMENT_METADATA["General"] ?? {
                badgeColor: "",
                description: "",
              };

            return (
              <div
                key={dept.department}
                className="overflow-hidden rounded-md border border-border bg-card shadow-xs"
              >
                {/* Department Header */}
                <div
                  onClick={() => toggleCollapse(`dept-${dept.department}`)}
                  className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3 cursor-pointer select-none hover:bg-muted/60 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    {isDeptCollapsed ? (
                      <ChevronRight className="size-4 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="size-4 text-muted-foreground" />
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-foreground">
                          {dept.department}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeColor}`}
                        >
                          {dept.totalEmployees} Members
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {meta.description}
                      </p>
                    </div>
                  </div>

                  {/* Department Level Rollup Metrics */}
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div className="text-right">
                      <div className="font-semibold text-foreground">
                        {dept.checkedInCount} / {dept.totalEmployees} Logged in
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {dept.workingCount} active now
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-foreground">
                        {formatMinutes(dept.totalWorkedMinutes)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Daily hours worked
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-amber-800 dark:text-amber-400">
                        {formatMinutes(dept.totalBreakMinutes)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Breaks
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-purple-700 dark:text-purple-400">
                        {formatMinutes(dept.totalLunchMinutes)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Lunch
                      </div>
                    </div>
                  </div>
                </div>

                {/* Teams within Department */}
                {!isDeptCollapsed && (
                  <div className="divide-y divide-border/60 p-2 sm:p-3 space-y-3">
                    {dept.teams.map((team) => {
                      const teamKey = `team-${dept.department}-${team.teamId ?? "unassigned"}`;
                      const isTeamCollapsed = collapsedGroups.has(teamKey);

                      return (
                        <div
                          key={team.teamId ?? "unassigned"}
                          className="rounded-md border border-border/80 bg-background/50 overflow-hidden"
                        >
                          {/* Team Subheader */}
                          <div
                            onClick={() => toggleCollapse(teamKey)}
                            className="flex flex-wrap items-center justify-between gap-2 bg-muted/20 px-3 py-2 cursor-pointer select-none hover:bg-muted/40 transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              {isTeamCollapsed ? (
                                <ChevronRight className="size-3.5 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="size-3.5 text-muted-foreground" />
                              )}
                              <span className="text-xs font-semibold text-foreground">
                                {team.teamName}
                              </span>
                              {team.leadEmployee && (
                                <span className="text-[11px] text-muted-foreground">
                                  (Lead: {team.leadEmployee.name})
                                </span>
                              )}
                              <span className="rounded-sm bg-muted px-1.5 py-0.2 text-[11px] text-muted-foreground">
                                {team.employees.length}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                              <span>
                                {team.checkedInCount} in ·{" "}
                                {formatMinutes(team.totalWorkedMinutes)} worked
                              </span>
                              <span>·</span>
                              <span className="text-amber-800 dark:text-amber-400">
                                {formatMinutes(team.totalBreakMinutes)} break
                              </span>
                              <span>·</span>
                              <span className="text-purple-700 dark:text-purple-400">
                                {formatMinutes(team.totalLunchMinutes)} lunch
                              </span>
                            </div>
                          </div>

                          {/* Employee Table */}
                          {!isTeamCollapsed && (
                            <EmployeeTable
                              employees={team.employees}
                              isHr={isHr}
                              onViewTimeline={(emp) =>
                                setSelectedTimelineEmp(emp)
                              }
                              onSaveShift={(empId, start, end) =>
                                saveEmployeeShift.mutate({
                                  id: empId,
                                  start,
                                  end,
                                })
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* View by Teams Only */}
      {viewMode === "teams" && (
        <div className="space-y-4">
          {filteredDepartments
            .flatMap((dept) => dept.teams)
            .map((team) => {
              const teamKey = `team-only-${team.teamId ?? "unassigned"}`;
              const isTeamCollapsed = collapsedGroups.has(teamKey);

              return (
                <div
                  key={team.teamId ?? "unassigned"}
                  className="overflow-hidden rounded-md border border-border bg-card shadow-xs"
                >
                  <div
                    onClick={() => toggleCollapse(teamKey)}
                    className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-4 py-3 cursor-pointer select-none hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      {isTeamCollapsed ? (
                        <ChevronRight className="size-4 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="size-4 text-muted-foreground" />
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {team.teamName}
                          </span>
                          <span className="rounded border border-border/80 px-1.5 py-0.2 text-[11px] text-muted-foreground">
                            {team.department}
                          </span>
                        </div>
                        {team.leadEmployee && (
                          <p className="text-[11px] text-muted-foreground">
                            Team Lead: {team.leadEmployee.name}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {team.checkedInCount} / {team.totalEmployees} in
                      </span>
                      <span>·</span>
                      <span>
                        {formatMinutes(team.totalWorkedMinutes)} worked
                      </span>
                      <span>·</span>
                      <span className="text-amber-800 dark:text-amber-400">
                        {formatMinutes(team.totalBreakMinutes)} break
                      </span>
                      <span>·</span>
                      <span className="text-purple-700 dark:text-purple-400">
                        {formatMinutes(team.totalLunchMinutes)} lunch
                      </span>
                    </div>
                  </div>

                  {!isTeamCollapsed && (
                    <EmployeeTable
                      employees={team.employees}
                      isHr={isHr}
                      onViewTimeline={(emp) => setSelectedTimelineEmp(emp)}
                      onSaveShift={(empId, start, end) =>
                        saveEmployeeShift.mutate({ id: empId, start, end })
                      }
                    />
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* Flat List Mode */}
      {viewMode === "flat" && (
        <div className="overflow-hidden rounded-md border border-border bg-card shadow-xs">
          <EmployeeTable
            employees={filteredFlatEmployees}
            isHr={isHr}
            showTeamCol
            onViewTimeline={(emp) => setSelectedTimelineEmp(emp)}
            onSaveShift={(empId, start, end) =>
              saveEmployeeShift.mutate({ id: empId, start, end })
            }
          />
        </div>
      )}

      {allFilteredCount === 0 && (
        <div className="rounded-md border border-dashed p-10 text-center text-xs text-muted-foreground">
          No employees match your search or filter criteria.
        </div>
      )}

      {/* Detailed Employee Activity & Break Timeline Dialog */}
      <Dialog
        open={!!selectedTimelineEmp}
        onOpenChange={(open) => !open && setSelectedTimelineEmp(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="size-4 text-primary" />
              <span>
                {selectedTimelineEmp?.employee.name} — Activity &amp; Break Log
              </span>
            </DialogTitle>
            <DialogDescription>
              {selectedTimelineEmp?.department} ·{" "}
              {selectedTimelineEmp?.team?.name ?? "Direct"} · {date}
            </DialogDescription>
          </DialogHeader>

          {selectedTimelineEmp && (
            <div className="space-y-4 py-2 text-xs">
              {/* Daily Summary Cards */}
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded border bg-muted/20 p-2">
                  <div className="text-[11px] text-muted-foreground uppercase font-medium">
                    Gross Time
                  </div>
                  <div className="text-xs font-bold mt-0.5">
                    {formatMinutes(selectedTimelineEmp.grossMinutes)}
                  </div>
                </div>
                <div className="rounded border bg-muted/20 p-2">
                  <div className="text-[11px] text-muted-foreground uppercase font-medium">
                    Net Worked
                  </div>
                  <div className="text-xs font-bold text-primary mt-0.5">
                    {formatMinutes(selectedTimelineEmp.workedMinutes)}
                  </div>
                </div>
                <div className="rounded border bg-amber-500/10 border-amber-500/30 p-2">
                  <div className="text-[11px] text-amber-800 dark:text-amber-400 uppercase font-medium">
                    Breaks
                  </div>
                  <div className="text-xs font-bold text-amber-800 dark:text-amber-300 mt-0.5">
                    {formatMinutes(selectedTimelineEmp.breakMinutes)}
                  </div>
                </div>
                <div className="rounded border bg-purple-500/10 border-purple-500/30 p-2">
                  <div className="text-[11px] text-purple-800 dark:text-purple-400 uppercase font-medium">
                    Lunch
                  </div>
                  <div className="text-xs font-bold text-purple-700 dark:text-purple-300 mt-0.5">
                    {formatMinutes(selectedTimelineEmp.lunchMinutes)}
                  </div>
                </div>
              </div>

              {/* Shift and Clock Times */}
              <div className="rounded border p-3 bg-muted/10 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">
                    Scheduled Shift:
                  </span>
                  <span className="font-semibold tabular-nums">
                    {shortTime(selectedTimelineEmp.shiftStart)} –{" "}
                    {shortTime(selectedTimelineEmp.shiftEnd)}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">
                    Logged In At:
                  </span>
                  <span className="font-semibold tabular-nums">
                    {selectedTimelineEmp.session
                      ? istClock(selectedTimelineEmp.session.check_in_at)
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">
                    Logged Out At:
                  </span>
                  <span className="font-semibold tabular-nums">
                    {selectedTimelineEmp.session?.check_out_at
                      ? istClock(selectedTimelineEmp.session.check_out_at)
                      : selectedTimelineEmp.session
                        ? "Currently active"
                        : "—"}
                  </span>
                </div>
              </div>

              {/* Detailed Breaks & Lunch Breakdown */}
              <div>
                <h4 className="font-semibold text-foreground mb-2 flex items-center justify-between">
                  <span>Breaks &amp; Lunch Timeline</span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {selectedTimelineEmp.allBreaks.length} recorded session(s)
                  </span>
                </h4>

                {selectedTimelineEmp.allBreaks.length > 0 ? (
                  <div className="max-h-56 overflow-y-auto divide-y rounded border">
                    {selectedTimelineEmp.allBreaks.map((b, idx) => {
                      const isLunch = b.kind === "lunch";
                      const isOngoing = !b.ended_at;
                      return (
                        <div
                          key={b.id || idx}
                          className="flex items-center justify-between p-2.5 hover:bg-muted/30 transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`p-1 rounded ${
                                isLunch
                                  ? "bg-purple-500/10 text-purple-700 dark:text-purple-400"
                                  : "bg-amber-500/10 text-amber-800 dark:text-amber-400"
                              }`}
                            >
                              {isLunch ? (
                                <Utensils className="size-3.5" />
                              ) : (
                                <Coffee className="size-3.5" />
                              )}
                            </span>
                            <div>
                              <div className="font-medium text-foreground flex items-center gap-1.5">
                                <span>
                                  {isLunch ? "Lunch Break" : "Rest Break"}
                                </span>
                                {isOngoing && (
                                  <span className="rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 px-1 py-0.2 text-[11px] font-semibold motion-safe:animate-pulse">
                                    IN PROGRESS
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-muted-foreground tabular-nums">
                                {istClock(b.started_at)} –{" "}
                                {b.ended_at ? istClock(b.ended_at) : "now"}
                                {b.note && (
                                  <span className="ml-1 italic">
                                    ({b.note})
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="text-right font-semibold tabular-nums">
                            {formatMinutes(
                              b.minutes ?? (b.ended_at ? undefined : 0),
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded border border-dashed p-4 text-center text-muted-foreground">
                    No breaks or lunch recorded for this date.
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

// -----------------------------------------------------------------------------
// Helper Table Component for Employees
// -----------------------------------------------------------------------------

function EmployeeTable({
  employees,
  isHr,
  showTeamCol = false,
  onViewTimeline,
  onSaveShift,
}: {
  employees: EmployeeDayRecord[];
  isHr: boolean;
  showTeamCol?: boolean;
  onViewTimeline: (emp: EmployeeDayRecord) => void;
  onSaveShift: (empId: string, start: string, end: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr className="text-left border-b">
            <th className="px-3 py-2 font-medium">Employee</th>
            {showTeamCol && (
              <th className="px-3 py-2 font-medium">Team &amp; Dept</th>
            )}
            <th className="px-3 py-2 font-medium">Live Status</th>
            <th className="px-3 py-2 font-medium">Shift</th>
            <th className="px-3 py-2 font-medium">Check In</th>
            <th className="px-3 py-2 font-medium">Check Out</th>
            <th className="px-3 py-2 text-right font-medium">Daily Hours</th>
            <th className="px-3 py-2 text-right font-medium">Breaks</th>
            <th className="px-3 py-2 text-right font-medium">Lunch</th>
            <th className="px-3 py-2 text-center font-medium">Log</th>
            {isHr && <th className="px-3 py-2 font-medium">Custom Shift</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {employees.map((rec) => {
            const s = rec.session;
            return (
              <tr
                key={rec.employee.id}
                className="hover:bg-muted/20 transition-colors"
              >
                <td className="px-3 py-2 font-medium text-foreground">
                  <div className="flex items-center gap-1.5">
                    <span>{rec.employee.name}</span>
                    {rec.employee.employee_code && (
                      <span className="text-[11px] text-muted-foreground font-mono">
                        [{rec.employee.employee_code}]
                      </span>
                    )}
                  </div>
                </td>

                {showTeamCol && (
                  <td className="px-3 py-2 text-muted-foreground">
                    <div>{rec.team?.name ?? "Direct / Unassigned"}</div>
                    <div className="text-[11px]">{rec.department}</div>
                  </td>
                )}

                <td className="px-3 py-2">
                  <StatusPill status={rec.liveStatus} />
                </td>

                <td className="px-3 py-2 tabular-nums text-muted-foreground whitespace-nowrap">
                  {shortTime(rec.shiftStart)}–{shortTime(rec.shiftEnd)}
                </td>

                <td className="px-3 py-2 tabular-nums">
                  {s ? (
                    <span className="font-medium text-foreground">
                      {istClock(s.check_in_at)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                  {s?.check_out_at ? (
                    <div className="flex items-center gap-1">
                      <span>{istClock(s.check_out_at)}</span>
                      {s.auto_checked_out && (
                        <span className="rounded border px-1 text-[11px] text-muted-foreground">
                          auto
                        </span>
                      )}
                    </div>
                  ) : s ? (
                    <span className="text-emerald-800 dark:text-emerald-400 font-medium">
                      active
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Daily Worked Hours with Visual Bar */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  <div className="font-semibold text-foreground">
                    {formatMinutes(rec.workedMinutes)}
                  </div>
                  {rec.grossMinutes > 0 &&
                    rec.grossMinutes !== rec.workedMinutes && (
                      <div className="text-[11px] text-muted-foreground">
                        {formatMinutes(rec.grossMinutes)} gross
                      </div>
                    )}
                </td>

                {/* Breaks */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {rec.breakMinutes > 0 ? (
                    <div>
                      <span className="font-medium text-amber-800 dark:text-amber-400">
                        {formatMinutes(rec.breakMinutes)}
                      </span>
                      <span className="ml-1 text-[11px] text-muted-foreground">
                        ({rec.regularBreaks.length})
                      </span>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Lunch */}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {rec.lunchMinutes > 0 ? (
                    <span className="font-medium text-purple-700 dark:text-purple-400">
                      {formatMinutes(rec.lunchMinutes)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                {/* Log button */}
                <td className="px-3 py-2 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                    onClick={() => onViewTimeline(rec)}
                    title="View detailed daily timeline"
                  >
                    <Eye className="size-3.5" />
                  </Button>
                </td>

                {/* Custom Shift Editor for HR */}
                {isHr && (
                  <td className="px-3 py-2">
                    <EmployeeShiftEditor
                      employeeName={rec.employee.name}
                      start={rec.employee.shift_start_time ?? ""}
                      end={rec.employee.shift_end_time ?? ""}
                      onSave={(start, end) =>
                        onSaveShift(rec.employee.id, start, end)
                      }
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const LIVE_STATUS_CHIP_MAP: Record<
  LiveAttendanceStatus,
  {
    intent: "success" | "warning" | "info" | "neutral" | "danger";
    label: string;
  }
> = {
  working: { intent: "success", label: "Working" },
  on_break: { intent: "warning", label: "On Break" },
  on_lunch: { intent: "info", label: "On Lunch" },
  checked_out: { intent: "neutral", label: "Checked Out" },
  not_checked_in: { intent: "danger", label: "Not In" },
  week_off: { intent: "neutral", label: "Week Off" },
  holiday: { intent: "info", label: "Holiday" },
  on_leave: { intent: "warning", label: "On Leave" },
};

function StatusPill({ status }: { status: LiveAttendanceStatus }) {
  const { intent, label } = LIVE_STATUS_CHIP_MAP[status] ?? {
    intent: "neutral" as const,
    label: status,
  };
  return <StatusChip variant={intent} label={label} />;
}

function EmployeeShiftEditor({
  employeeName,
  start,
  end,
  onSave,
}: {
  employeeName: string;
  start: string;
  end: string;
  onSave: (start: string, end: string) => void;
}) {
  const [s, setS] = useState(shortTime(start) === "—" ? "" : shortTime(start));
  const [e, setE] = useState(shortTime(end) === "—" ? "" : shortTime(end));
  const dirty =
    s !== (shortTime(start) === "—" ? "" : shortTime(start)) ||
    e !== (shortTime(end) === "—" ? "" : shortTime(end));

  return (
    <div className="flex items-center gap-1">
      <Input
        type="time"
        className="h-6 w-24 text-[11px] p-1"
        aria-label={`Custom shift start time for ${employeeName}`}
        value={s}
        onChange={(ev) => setS(ev.target.value)}
      />
      <Input
        type="time"
        className="h-6 w-24 text-[11px] p-1"
        aria-label={`Custom shift end time for ${employeeName}`}
        value={e}
        onChange={(ev) => setE(ev.target.value)}
      />
      <Button
        size="sm"
        variant="ghost"
        disabled={!dirty}
        className="h-6 px-1.5 text-[11px]"
        aria-label={`Save custom shift times for ${employeeName}`}
        onClick={() => onSave(s, e)}
      >
        Save
      </Button>
    </div>
  );
}
