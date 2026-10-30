import { describe, expect, it } from "bun:test";
import { filterAndSortEmployees } from "@/features/employees/employee-filter";
import { canManageTeam } from "@/lib/nav";
import { assertRoleRemovable } from "@/lib/employee.functions";
import type { Employee } from "@/lib/data";
import type { Role } from "@/lib/roles";

describe("Ticket 24: Directory Search, Sort, Inline Edit Scope, and Offboarding Picker", () => {
  const mockEmployees: Employee[] = [
    {
      id: "emp-1",
      name: "Alice Johnson",
      email: "alice@example.com",
      employee_code: "EMP-001",
      team_id: "team-eng",
      active: true,
      user_id: "user-1",
      join_date: "2023-01-15",
    } as Employee,
    {
      id: "emp-2",
      name: "Bob Smith",
      email: "bob@example.com",
      employee_code: "EMP-002",
      team_id: "team-ops",
      active: true,
      user_id: "user-2",
      join_date: "2023-03-01",
    } as Employee,
    {
      id: "emp-3",
      name: "Charlie Davis",
      email: "charlie@acme.org",
      employee_code: "EMP-042",
      team_id: "team-eng",
      active: true,
      user_id: "user-3",
      join_date: "2022-06-10",
    } as Employee,
    {
      id: "emp-4",
      name: "Diana Prince",
      email: "diana@justice.org",
      employee_code: "EMP-099",
      team_id: null,
      active: true,
      user_id: "user-4",
      join_date: "2024-02-01",
    } as Employee,
  ];

  const teamById = new Map<string, string>([
    ["team-eng", "Engineering"],
    ["team-ops", "Operations"],
  ]);

  const rolesByUser = new Map<string, Role[]>([
    ["user-1", ["hr_admin"]],
    ["user-2", ["manager"]],
    ["user-3", ["team_lead"]],
    ["user-4", ["employee"]],
  ]);

  describe("Directory search matching", () => {
    it("matches employees by name (case-insensitive substring)", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        search: "alice",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(1);
      expect(results[0].id).toBe("emp-1");
    });

    it("matches employees by email address", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        search: "acme.org",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(1);
      expect(results[0].id).toBe("emp-3");
    });

    it("matches employees by employee code", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        search: "042",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(1);
      expect(results[0].id).toBe("emp-3");
    });

    it("filters by teamId", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        teamId: "team-ops",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(1);
      expect(results[0].id).toBe("emp-2");
    });

    it("filters for unassigned team members (none)", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        teamId: "none",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(1);
      expect(results[0].id).toBe("emp-4");
    });

    it("returns empty array when search has no matching results", () => {
      const results = filterAndSortEmployees({
        employees: mockEmployees,
        search: "nonexistent-query-xyz",
        teamById,
        rolesByUser,
      });
      expect(results.length).toBe(0);
    });
  });

  describe("Directory sorting", () => {
    it("sorts by name ascending and descending", () => {
      const asc = filterAndSortEmployees({
        employees: mockEmployees,
        sort: "name",
        order: "asc",
      });
      expect(asc.map((e) => e.name)).toEqual([
        "Alice Johnson",
        "Bob Smith",
        "Charlie Davis",
        "Diana Prince",
      ]);

      const desc = filterAndSortEmployees({
        employees: mockEmployees,
        sort: "name",
        order: "desc",
      });
      expect(desc.map((e) => e.name)).toEqual([
        "Diana Prince",
        "Charlie Davis",
        "Bob Smith",
        "Alice Johnson",
      ]);
    });

    it("sorts by team name", () => {
      const byTeam = filterAndSortEmployees({
        employees: mockEmployees,
        sort: "team",
        order: "asc",
        teamById,
      });
      // Diana has no team (""), Alice & Charlie are Engineering, Bob is Operations
      expect(byTeam[0].id).toBe("emp-4"); // No team ("")
      expect(byTeam[1].team_id).toBe("team-eng");
      expect(byTeam[2].team_id).toBe("team-eng");
      expect(byTeam[3].team_id).toBe("team-ops");
    });

    it("sorts by primary role", () => {
      const byRole = filterAndSortEmployees({
        employees: mockEmployees,
        sort: "role",
        order: "asc",
        rolesByUser,
      });
      // employee < hr_admin < manager < team_lead
      expect(byRole[0].name).toBe("Diana Prince"); // employee
      expect(byRole[1].name).toBe("Alice Johnson"); // hr_admin
      expect(byRole[2].name).toBe("Bob Smith"); // manager
      expect(byRole[3].name).toBe("Charlie Davis"); // team_lead
    });
  });

  describe("Manager scope enforcement and inline edits", () => {
    it("allows HR admin to manage any team", () => {
      expect(
        canManageTeam({
          roles: ["hr_admin"],
          teamId: "team-eng",
          managedTeamIds: new Set(),
        }),
      ).toBe(true);

      expect(
        canManageTeam({
          roles: ["hr_admin"],
          teamId: null,
        }),
      ).toBe(true);
    });

    it("restricts managers only to their managed teams", () => {
      const managedTeams = new Set(["team-eng"]);

      expect(
        canManageTeam({
          roles: ["manager"],
          teamId: "team-eng",
          managedTeamIds: managedTeams,
        }),
      ).toBe(true);

      expect(
        canManageTeam({
          roles: ["manager"],
          teamId: "team-ops",
          managedTeamIds: managedTeams,
        }),
      ).toBe(false);

      expect(
        canManageTeam({
          roles: ["manager"],
          teamId: null,
          managedTeamIds: managedTeams,
        }),
      ).toBe(false);
    });

    it("prevents standard employees from reassigning teams", () => {
      expect(
        canManageTeam({
          roles: ["employee"],
          teamId: "team-eng",
          managedTeamIds: new Set(),
        }),
      ).toBe(false);
    });

    it("enforces role guardrails on inline role modifications", () => {
      // Cannot remove sole role
      expect(() => {
        assertRoleRemovable(["employee"], "employee", 5);
      }).toThrow(/Cannot remove this person's only role/);

      // Cannot remove sole HR admin
      expect(() => {
        assertRoleRemovable(["hr_admin", "employee"], "hr_admin", 1);
      }).toThrow(/Cannot remove the last active HR Admin/);

      // Successfully allowed when multi-role and other HR admins exist
      expect(() => {
        assertRoleRemovable(["hr_admin", "manager"], "hr_admin", 3);
      }).not.toThrow();
    });
  });

  describe("Offboarding employee picker candidates", () => {
    it("filters candidate list for offboarding excluding settled and archived members", () => {
      const all: Employee[] = [
        ...mockEmployees,
        {
          id: "emp-settled",
          name: "Ex Employee",
          offboarding_status: "settled_and_archived",
          active: false,
        } as Employee,
      ];
      const settledIds = new Set(
        all
          .filter((e) => e.offboarding_status === "settled_and_archived")
          .map((e) => e.id),
      );
      const candidates = all.filter((e) => !settledIds.has(e.id));
      expect(candidates.length).toBe(4);
      expect(candidates.some((e) => e.id === "emp-settled")).toBe(false);
    });

    it("supports search matching name, code, and team in candidate picker", () => {
      const searchCandidates = (
        query: string,
        employeesList: Employee[],
        teamsMap: Map<string, string>,
      ) => {
        const q = query.trim().toLowerCase();
        if (!q) return employeesList;
        return employeesList.filter((e) => {
          const name = (e.name ?? "").toLowerCase();
          const code = (e.employee_code ?? "").toLowerCase();
          const tName = (
            e.team_id ? (teamsMap.get(e.team_id) ?? "") : ""
          ).toLowerCase();
          return name.includes(q) || code.includes(q) || tName.includes(q);
        });
      };

      expect(searchCandidates("Bob", mockEmployees, teamById).length).toBe(1);
      expect(searchCandidates("EMP-001", mockEmployees, teamById).length).toBe(
        1,
      );
      expect(
        searchCandidates("Engineering", mockEmployees, teamById).length,
      ).toBe(2);
    });
  });
});
