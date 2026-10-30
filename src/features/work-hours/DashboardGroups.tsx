import { ChevronDown, ChevronRight } from "lucide-react";

import {
  DEPARTMENT_METADATA,
  type DepartmentRollup,
  type EmployeeDayRecord,
} from "@/lib/departments";
import { formatMinutes } from "@/lib/worktime";

import { EmployeeTable } from "./EmployeeTable";

interface DashboardGroupsProps {
  viewMode: "hierarchy" | "teams" | "flat";
  filteredDepartments: DepartmentRollup[];
  filteredFlatEmployees: EmployeeDayRecord[];
  collapsedGroups: Set<string>;
  toggleCollapse: (key: string) => void;
  isHr: boolean;
  setSelectedTimelineEmp: (emp: EmployeeDayRecord | null) => void;
  saveShift: (input: { id: string; start: string; end: string }) => void;
}

/** Main Grouped Content Area: hierarchy, team-only and flat list views. */
export function DashboardGroups({
  viewMode,
  filteredDepartments,
  filteredFlatEmployees,
  collapsedGroups,
  toggleCollapse,
  isHr,
  setSelectedTimelineEmp,
  saveShift,
}: DashboardGroupsProps) {
  return (
    <>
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
                                saveShift({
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
                        saveShift({ id: empId, start, end })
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
              saveShift({ id: empId, start, end })
            }
          />
        </div>
      )}
    </>
  );
}
