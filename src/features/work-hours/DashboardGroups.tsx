import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import {
  DEPARTMENT_METADATA,
  type DepartmentRollup,
  type EmployeeDayRecord,
} from "@/lib/departments";
import { plural } from "@/lib/format";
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

/**
 * Real button for a collapsible group header. The ::after layer stretches the
 * click area over the whole header row (the row must be `relative`).
 */
function GroupToggle({
  collapsed,
  label,
  onToggle,
  children,
}: {
  collapsed: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={label}
      onClick={onToggle}
      className="flex min-h-11 items-center gap-2.5 text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring sm:min-h-0"
    >
      {children}
    </button>
  );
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
                <div className="relative flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3 transition-colors hover:bg-muted/60">
                  <GroupToggle
                    collapsed={isDeptCollapsed}
                    label={`${dept.department} department`}
                    onToggle={() => toggleCollapse(`dept-${dept.department}`)}
                  >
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
                        <span className="rounded border border-border bg-background px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                          {plural(dept.totalEmployees, "member")}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {meta.description}
                      </p>
                    </div>
                  </GroupToggle>

                  {/* Department Level Rollup Metrics */}
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div className="text-right">
                      <div className="font-semibold text-foreground">
                        {dept.checkedInCount} / {dept.totalEmployees} checked in
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {dept.workingCount} active now
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-foreground">
                        {formatMinutes(dept.totalWorkedMinutes)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Hours worked
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-warning-text">
                        {formatMinutes(dept.totalBreakMinutes)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Breaks
                      </div>
                    </div>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="text-right">
                      <div className="font-semibold text-info-text">
                        {formatMinutes(dept.totalLunchMinutes)}
                      </div>
                      <div className="text-xs text-muted-foreground">Lunch</div>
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
                          <div className="relative flex flex-wrap items-center justify-between gap-2 bg-muted/20 px-3 py-2 transition-colors hover:bg-muted/40">
                            <GroupToggle
                              collapsed={isTeamCollapsed}
                              label={`${team.teamName} team`}
                              onToggle={() => toggleCollapse(teamKey)}
                            >
                              {isTeamCollapsed ? (
                                <ChevronRight className="size-3.5 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="size-3.5 text-muted-foreground" />
                              )}
                              <span className="text-xs font-semibold text-foreground">
                                {team.teamName}
                              </span>
                              {team.leadEmployee && (
                                <span className="text-xs text-muted-foreground">
                                  (Lead: {team.leadEmployee.name})
                                </span>
                              )}
                              <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                {team.employees.length}
                              </span>
                            </GroupToggle>

                            <div className="flex items-center gap-3 text-xs text-muted-foreground">
                              <span>
                                {team.checkedInCount} in ·{" "}
                                {formatMinutes(team.totalWorkedMinutes)} worked
                              </span>
                              <span>·</span>
                              <span className="text-warning-text">
                                {formatMinutes(team.totalBreakMinutes)} break
                              </span>
                              <span>·</span>
                              <span className="text-info-text">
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
                  <div className="relative flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-4 py-3 transition-colors hover:bg-muted/50">
                    <GroupToggle
                      collapsed={isTeamCollapsed}
                      label={`${team.teamName} team`}
                      onToggle={() => toggleCollapse(teamKey)}
                    >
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
                          <span className="rounded border border-border/80 px-1.5 py-0.5 text-xs text-muted-foreground">
                            {team.department}
                          </span>
                        </div>
                        {team.leadEmployee && (
                          <p className="text-xs text-muted-foreground">
                            Team lead: {team.leadEmployee.name}
                          </p>
                        )}
                      </div>
                    </GroupToggle>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {team.checkedInCount} / {team.totalEmployees} in
                      </span>
                      <span>·</span>
                      <span>
                        {formatMinutes(team.totalWorkedMinutes)} worked
                      </span>
                      <span>·</span>
                      <span className="text-warning-text">
                        {formatMinutes(team.totalBreakMinutes)} break
                      </span>
                      <span>·</span>
                      <span className="text-info-text">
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
