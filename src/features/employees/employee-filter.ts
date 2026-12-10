import type { Employee } from "@/lib/data";
import type { Role } from "@/lib/roles";

export type EmployeesSearchParams = {
  search?: string | undefined;
  teamId?: string | undefined;
  sort?: "name" | "team" | "role" | undefined;
  order?: "asc" | "desc" | undefined;
  /** Opens this person's profile dialog, so a person can be linked to. */
  employee?: string | undefined;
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
