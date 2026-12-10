import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { OrgDailyDashboard } from "@/lib/departments";
import { plural } from "@/lib/format";

interface DashboardFiltersProps {
  dashboard: OrgDailyDashboard;
  teams: { id: string; name: string }[];
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  departmentFilter: string;
  setDepartmentFilter: (value: string) => void;
  teamFilter: string;
  setTeamFilter: (value: string) => void;
  statusFilter: string;
  setStatusFilter: (value: string) => void;
  allFilteredCount: number;
}

/** Filter and Search Bar */
export function DashboardFilters({
  dashboard,
  teams,
  searchQuery,
  setSearchQuery,
  departmentFilter,
  setDepartmentFilter,
  teamFilter,
  setTeamFilter,
  statusFilter,
  setStatusFilter,
  allFilteredCount,
}: DashboardFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-2.5">
      <div className="relative min-w-[220px] flex-1">
        <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search employees by name, employee code, or email"
          placeholder="Search by name, employee code or email"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="h-8 pl-8 text-xs"
        />
      </div>

      <div className="w-48">
        <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
          <SelectTrigger
            aria-label="Filter by department"
            className="h-8 text-xs"
          >
            <SelectValue placeholder="Department" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All departments ({dashboard.departments.length})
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
          <SelectTrigger aria-label="Filter by team" className="h-8 text-xs">
            <SelectValue placeholder="Team" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All teams ({teams.length})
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
            <SelectValue placeholder="Live status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All statuses
            </SelectItem>
            <SelectItem value="working" className="text-xs">
              Working ({dashboard.workingCount})
            </SelectItem>
            <SelectItem value="on_break" className="text-xs">
              On break ({dashboard.onBreakCount})
            </SelectItem>
            <SelectItem value="on_lunch" className="text-xs">
              On lunch ({dashboard.onLunchCount})
            </SelectItem>
            <SelectItem value="checked_out" className="text-xs">
              Checked out ({dashboard.checkedOutCount})
            </SelectItem>
            <SelectItem value="not_checked_in" className="text-xs">
              Not checked in ({dashboard.notCheckedInCount})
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
        Showing {allFilteredCount} of{" "}
        {plural(dashboard.totalEmployees, "employee")}
      </div>
    </div>
  );
}
