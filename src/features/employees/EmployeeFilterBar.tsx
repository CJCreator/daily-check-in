import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Employee, Team } from "@/lib/data";

import type { EmployeesSearchParams } from "./employee-filter";

export function EmployeeFilterBar({
  employees,
  filteredEmployees,
  teams,
  searchQuery,
  teamFilter,
  sortBy,
  sortOrder,
  updateSearch,
}: {
  employees: Employee[];
  filteredEmployees: Employee[];
  teams: Team[];
  searchQuery: string;
  teamFilter: string;
  sortBy: "name" | "team" | "role";
  sortOrder: "asc" | "desc";
  updateSearch: (updates: Partial<EmployeesSearchParams>) => void;
}) {
  return (
    <>
      {/* Directory Search & Filter Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/70 bg-card p-3 shadow-xs">
        <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search by name, email or employee ID"
              aria-label="Search people"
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
              className="h-8 rounded-md border bg-background px-2 text-xs max-md:h-11"
            >
              <option value="all">All teams</option>
              <option value="none">No team</option>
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
              className="h-8 rounded-md border bg-background px-2 text-xs max-md:h-11"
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
          Showing {filteredEmployees.length} of {employees.length}{" "}
          {employees.length === 1 ? "person" : "people"}
        </div>
      </div>
    </>
  );
}
