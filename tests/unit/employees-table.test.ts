/**
 * UIS-11 (FE-004): People & Teams table rows. The count/format rules live in
 * employee-table-format.ts as pure functions; the last block pins the row
 * shape (no inline role/team editors, Offboard behind the overflow menu).
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  diffRoles,
  formatDirectorySummary,
  formatJoinDate,
  formatRoles,
  formatTeamName,
  notifyDisabledReason,
  pendingTeamChange,
  roleShownChecked,
  roleToggleDisabledReason,
  summarizeDirectory,
} from "@/features/employees/employee-table-format";
import type { Role } from "@/lib/roles";

const teams = [{ id: "t-eng" }, { id: "t-ops" }, { id: "t-empty" }];

describe("summarizeDirectory", () => {
  it("counts only the teams people sit in, not every team on record", () => {
    const summary = summarizeDirectory(
      [
        { team_id: "t-eng", active: true },
        { team_id: "t-eng", active: true },
        { team_id: "t-ops", active: true },
      ],
      teams,
    );
    expect(summary).toEqual({ members: 3, teams: 2, noTeam: 0 });
  });

  it("counts people without a team separately from the team count", () => {
    const summary = summarizeDirectory(
      [
        { team_id: "t-eng", active: true },
        { team_id: null, active: true },
        { team_id: null, active: true },
      ],
      teams,
    );
    expect(summary).toEqual({ members: 3, teams: 1, noTeam: 2 });
  });

  it("treats a team id that no longer exists as no team", () => {
    const summary = summarizeDirectory(
      [{ team_id: "t-deleted", active: true }],
      teams,
    );
    expect(summary).toEqual({ members: 1, teams: 0, noTeam: 1 });
  });

  it("leaves offboarded people out of every count", () => {
    const summary = summarizeDirectory(
      [
        { team_id: "t-eng", active: true },
        { team_id: "t-ops", active: false },
        { team_id: null, active: false },
      ],
      teams,
    );
    expect(summary).toEqual({ members: 1, teams: 1, noTeam: 0 });
  });

  it("is all zero for an empty directory", () => {
    expect(summarizeDirectory([], teams)).toEqual({
      members: 0,
      teams: 0,
      noTeam: 0,
    });
    expect(summarizeDirectory([], [])).toEqual({
      members: 0,
      teams: 0,
      noTeam: 0,
    });
  });
});

describe("formatDirectorySummary", () => {
  it("omits the no-team tail when everyone has a team", () => {
    expect(formatDirectorySummary({ members: 26, teams: 5, noTeam: 0 })).toBe(
      "26 Active Members across 5 Teams",
    );
  });

  it("appends the no-team count when there is one", () => {
    expect(formatDirectorySummary({ members: 26, teams: 5, noTeam: 3 })).toBe(
      "26 Active Members across 5 Teams · 3 with no team",
    );
  });

  it("uses the singular for one member and one team", () => {
    expect(formatDirectorySummary({ members: 1, teams: 1, noTeam: 0 })).toBe(
      "1 Active Member across 1 Team",
    );
    expect(formatDirectorySummary({ members: 1, teams: 0, noTeam: 1 })).toBe(
      "1 Active Member across 0 Teams · 1 with no team",
    );
  });
});

describe("formatTeamName", () => {
  const teamById = new Map([["t-eng", "Backend Infrastructure"]]);

  it("returns the team's name", () => {
    expect(formatTeamName("t-eng", teamById)).toBe("Backend Infrastructure");
  });

  it("returns 'No team' for an unset or unknown team", () => {
    expect(formatTeamName(null, teamById)).toBe("No team");
    expect(formatTeamName(undefined, teamById)).toBe("No team");
    expect(formatTeamName("", teamById)).toBe("No team");
    expect(formatTeamName("t-deleted", teamById)).toBe("No team");
  });
});

describe("formatRoles", () => {
  it("shows the base Employee role for a team lead whether or not it is stored", () => {
    expect(formatRoles(["team_lead"])).toBe("Employee · Team Lead");
    expect(formatRoles(["employee", "team_lead"])).toBe("Employee · Team Lead");
    expect(formatRoles(["team_lead", "employee"])).toBe("Employee · Team Lead");
  });

  it("shows Employee for someone with no stored roles (not signed in yet)", () => {
    expect(formatRoles([])).toBe("Employee");
    expect(formatRoles(null)).toBe("Employee");
    expect(formatRoles(undefined)).toBe("Employee");
  });

  it("lists elevated roles in a fixed order regardless of storage order", () => {
    expect(formatRoles(["hr_admin", "manager", "employee"])).toBe(
      "Employee · Manager · HR",
    );
    expect(formatRoles(["manager", "team_lead"])).toBe(
      "Employee · Team Lead · Manager",
    );
  });

  it("does not repeat a role stored twice", () => {
    expect(formatRoles(["employee", "employee", "manager"])).toBe(
      "Employee · Manager",
    );
  });

  it("shows Admin last when held", () => {
    expect(formatRoles(["admin", "hr_admin"])).toBe("Employee · HR · Admin");
  });
});

describe("formatJoinDate", () => {
  it("formats an ISO date as a short, single-token-per-part date", () => {
    expect(formatJoinDate("2024-02-10")).toBe("10 Feb 2024");
    expect(formatJoinDate("2023-08-01")).toBe("1 Aug 2023");
    expect(formatJoinDate("2024-12-31")).toBe("31 Dec 2024");
    expect(formatJoinDate("2025-01-05")).toBe("5 Jan 2025");
  });

  it("does not shift the day with the timezone (reads the string, not a Date)", () => {
    expect(formatJoinDate("2024-01-01")).toBe("1 Jan 2024");
    expect(formatJoinDate("2024-03-01T00:00:00Z")).toBe("1 Mar 2024");
  });

  it("returns a dash for a missing date", () => {
    expect(formatJoinDate("")).toBe("—");
    expect(formatJoinDate(null)).toBe("—");
    expect(formatJoinDate(undefined)).toBe("—");
  });

  it("returns anything unparseable unchanged", () => {
    expect(formatJoinDate("not a date")).toBe("not a date");
    expect(formatJoinDate("2024-13-01")).toBe("2024-13-01");
    expect(formatJoinDate("2024-00-10")).toBe("2024-00-10");
    expect(formatJoinDate("2024-02-00")).toBe("2024-02-00");
  });

  it("never contains a hyphen that a narrow column could break on", () => {
    expect(formatJoinDate("2024-02-10")).not.toContain("-");
  });
});

describe("notifyDisabledReason", () => {
  it("explains why Notify is disabled when nobody is selected", () => {
    expect(notifyDisabledReason(0)).toBe(
      "Select people in the table to notify them.",
    );
  });

  it("is null once at least one person is selected", () => {
    expect(notifyDisabledReason(1)).toBeNull();
    expect(notifyDisabledReason(12)).toBeNull();
  });
});

describe("roleShownChecked", () => {
  it("always shows the base Employee role as held", () => {
    expect(roleShownChecked("employee", ["team_lead"])).toBe(true);
    expect(roleShownChecked("employee", [])).toBe(true);
    expect(roleShownChecked("employee", null)).toBe(true);
  });

  it("shows other roles only when held", () => {
    expect(roleShownChecked("team_lead", ["team_lead"])).toBe(true);
    expect(roleShownChecked("manager", ["team_lead"])).toBe(false);
  });
});

describe("diffRoles", () => {
  it("is empty when nothing changed", () => {
    expect(diffRoles(["employee", "manager"], ["employee", "manager"])).toEqual(
      { add: [], remove: [] },
    );
  });

  it("adds and removes elevated roles in the fixed order", () => {
    expect(
      diffRoles(["employee", "team_lead"], ["employee", "hr_admin", "manager"]),
    ).toEqual({ add: ["manager", "hr_admin"], remove: ["team_lead"] });
  });

  it("never touches Admin, which Roles & access owns", () => {
    expect(diffRoles(["employee", "admin"], ["employee"])).toEqual({
      add: [],
      remove: [],
    });
    expect(diffRoles(["employee"], ["employee", "admin"])).toEqual({
      add: [],
      remove: [],
    });
  });

  it("never revokes the base Employee role", () => {
    expect(diffRoles(["employee", "manager"], ["manager"])).toEqual({
      add: [],
      remove: [],
    });
  });

  it("grants Employee first when the edit would leave no stored role", () => {
    // A team lead stored without the base row: removing Team Lead alone would
    // hit the server's "only role" guard.
    expect(diffRoles(["team_lead"], [])).toEqual({
      add: ["employee"],
      remove: ["team_lead"],
    });
  });

  it("does not grant Employee when another role remains", () => {
    expect(diffRoles(["team_lead"], ["manager"])).toEqual({
      add: ["manager"],
      remove: ["team_lead"],
    });
    expect(diffRoles(["admin", "team_lead"], ["admin"])).toEqual({
      add: [],
      remove: ["team_lead"],
    });
  });
});

describe("roleToggleDisabledReason", () => {
  const base = { checked: false, hasUser: true, soleHrAdmin: false };

  it("keeps Admin out of this dialog", () => {
    expect(roleToggleDisabledReason({ ...base, role: "admin" })).toBe(
      "Only an Admin can give or remove the Admin role, from Roles & access.",
    );
  });

  it("locks the base Employee role", () => {
    expect(
      roleToggleDisabledReason({ ...base, role: "employee", checked: true }),
    ).toBe("Everyone holds the base Employee role.");
  });

  it("blocks every role for someone who has not signed in", () => {
    for (const role of ["team_lead", "manager", "hr_admin"] as Role[]) {
      expect(roleToggleDisabledReason({ ...base, role, hasUser: false })).toBe(
        "This person hasn't signed in yet, so no role can be set.",
      );
    }
  });

  it("stops the sole HR Admin from losing HR, but lets them gain other roles", () => {
    expect(
      roleToggleDisabledReason({
        ...base,
        role: "hr_admin",
        checked: true,
        soleHrAdmin: true,
      }),
    ).toBe("Sole HR Admin — assign another HR Admin first.");
    expect(
      roleToggleDisabledReason({
        ...base,
        role: "manager",
        checked: false,
        soleHrAdmin: true,
      }),
    ).toBeNull();
  });

  it("allows Team Lead, Manager and HR changes otherwise", () => {
    for (const role of ["team_lead", "manager", "hr_admin"] as Role[]) {
      expect(roleToggleDisabledReason({ ...base, role })).toBeNull();
      expect(
        roleToggleDisabledReason({ ...base, role, checked: true }),
      ).toBeNull();
    }
  });
});

describe("pendingTeamChange", () => {
  it("is null when the team is unchanged", () => {
    expect(
      pendingTeamChange({
        id: "e1",
        team_id: "t-eng",
        initial_team_id: "t-eng",
      }),
    ).toBeNull();
    expect(
      pendingTeamChange({ id: "e1", team_id: "", initial_team_id: "" }),
    ).toBeNull();
  });

  it("is null for a draft with no saved person", () => {
    expect(
      pendingTeamChange({ team_id: "t-eng", initial_team_id: "" }),
    ).toBeNull();
  });

  it("returns the move, with an empty selection meaning no team", () => {
    expect(
      pendingTeamChange({
        id: "e1",
        team_id: "t-ops",
        initial_team_id: "t-eng",
      }),
    ).toEqual({ employeeId: "e1", teamId: "t-ops" });
    expect(
      pendingTeamChange({ id: "e1", team_id: "", initial_team_id: "t-eng" }),
    ).toEqual({ employeeId: "e1", teamId: null });
  });
});

describe("People table rows (UIS-11 shape)", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../src/features/employees/EmployeesTable.tsx"),
    "utf8",
  );

  it("has no inline team select or role editors in the rows", () => {
    expect(source).not.toContain("<select");
    expect(source).not.toMatch(/\btoggleRole\b|\bassignTeam\b/);
    // The only checkboxes are row selection: "Select everyone" and one per row.
    expect(source.match(/type="checkbox"/g)?.length).toBe(2);
  });

  it("keeps cells on one line", () => {
    expect(source).toMatch(/<table className="[^"]*\bwhitespace-nowrap\b/);
  });

  it("puts Offboard inside the overflow menu, not directly in the row", () => {
    const menuStart = source.indexOf("<DropdownMenuContent");
    const menuEnd = source.indexOf("</DropdownMenuContent>");
    const link = source.indexOf('to="/employees/offboarding"');
    expect(menuStart).toBeGreaterThan(-1);
    expect(link).toBeGreaterThan(menuStart);
    expect(link).toBeLessThan(menuEnd);
    expect(source.split('to="/employees/offboarding"').length - 1).toBe(1);
  });
});
