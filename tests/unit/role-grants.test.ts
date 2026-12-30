import { describe, expect, test } from "bun:test";

import {
  ROLE_PERMISSIONS,
  type PermissionKey,
} from "../../src/lib/permissions";
import {
  canAssignManagerTeam,
  canChangeRole,
  canGrantRole,
  cleanReason,
  isEmployeeActive,
} from "../../src/lib/role-grants";
import { ALL_ROLES, type Role } from "../../src/lib/roles";
import { buildMatrix } from "../../src/features/access/matrix";
import { canOpenAccess, canReachPath, getNavForRole } from "../../src/lib/nav";

const ACTIVE = { active: true };

/** The access-related permissions a role holds at org scope today. */
function orgPermissionsOf(role: Role): PermissionKey[] {
  const grants = ROLE_PERMISSIONS[role];
  return (["roles.assign", "teams.manage"] as const).filter(
    (k) => grants[k] === "org",
  );
}

const ACTORS: Record<string, PermissionKey[]> = {
  employee: orgPermissionsOf("employee"),
  team_lead: orgPermissionsOf("team_lead"),
  manager: orgPermissionsOf("manager"),
  hr_admin: orgPermissionsOf("hr_admin"),
  admin: orgPermissionsOf("admin"),
  // HR once roles.assign moves to Admin only (the target model)
  hr_without_roles_assign: ["teams.manage"],
  admin_only: ["roles.assign"],
};

// Whether the actor also holds the Admin role. Admin is given only by an Admin.
const HOLDS_ADMIN = new Set(["admin", "admin_only"]);

function expectedAllowed(
  actor: PermissionKey[],
  role: Role,
  actorName: string,
): boolean {
  if (role === "admin" && !HOLDS_ADMIN.has(actorName)) return false;
  if (role === "hr_admin" || role === "admin") {
    return actor.includes("roles.assign");
  }
  return actor.includes("roles.assign") || actor.includes("teams.manage");
}

describe("canChangeRole: every actor against every target role", () => {
  for (const [actorName, permissions] of Object.entries(ACTORS)) {
    for (const role of ALL_ROLES) {
      test(`${actorName} -> ${role}`, () => {
        expect(
          canChangeRole({
            actorPermissions: permissions,
            actorIsAdmin: HOLDS_ADMIN.has(actorName),
            targetRole: role,
          }),
        ).toBe(expectedAllowed(permissions, role, actorName));
      });
    }
  }
});

describe("canGrantRole: grants", () => {
  const base = {
    actorUserId: "actor",
    targetUserId: "target",
    targetEmployee: ACTIVE,
    reason: "Quarterly access review",
  } as const;

  for (const [actorName, permissions] of Object.entries(ACTORS)) {
    for (const role of ALL_ROLES) {
      test(`${actorName} grants ${role}`, () => {
        const verdict = canGrantRole({
          ...base,
          action: "grant",
          actorPermissions: permissions,
          actorIsAdmin: HOLDS_ADMIN.has(actorName),
          targetRole: role,
        });
        expect(verdict.ok).toBe(expectedAllowed(permissions, role, actorName));
        if (!verdict.ok) expect(verdict.code).toBe("forbidden");
      });
    }
  }

  test("a deactivated, archived, alumni, settled or deleted employee cannot be granted a role", () => {
    for (const standing of [
      { active: false },
      { active: true, is_archived: true },
      { active: true, deleted_at: "2030-01-01T00:00:00Z" },
      { active: true, offboarding_status: "settled_and_archived" },
      { active: true, offboarding_status: "alumni" },
    ]) {
      const verdict = canGrantRole({
        ...base,
        action: "grant",
        actorPermissions: ["roles.assign"],
        targetRole: "manager",
        targetEmployee: standing,
      });
      expect(verdict).toMatchObject({ ok: false, code: "target_inactive" });
    }
    expect(
      canGrantRole({
        ...base,
        action: "grant",
        actorPermissions: ["roles.assign"],
        targetRole: "manager",
        targetEmployee: null,
      }),
    ).toMatchObject({ ok: false, code: "target_inactive" });
  });

  test("HR and Admin grants need a reason; others do not", () => {
    for (const role of ["hr_admin", "admin"] as const) {
      for (const reason of [undefined, null, "", "   "]) {
        expect(
          canGrantRole({
            ...base,
            action: "grant",
            actorPermissions: ["roles.assign"],
            actorIsAdmin: true,
            targetRole: role,
            reason,
          }),
        ).toMatchObject({ ok: false, code: "reason_required" });
      }
    }
    for (const role of ["employee", "team_lead", "manager"] as const) {
      expect(
        canGrantRole({
          ...base,
          action: "grant",
          actorPermissions: ["teams.manage"],
          targetRole: role,
          reason: undefined,
        }).ok,
      ).toBe(true);
    }
  });
});

describe("canGrantRole: revokes", () => {
  const base = {
    actorUserId: "actor",
    targetUserId: "target",
    targetEmployee: ACTIVE,
    reason: "Left the access group",
    targetHoldsRole: true,
    activeHolderCount: 3,
  } as const;

  for (const [actorName, permissions] of Object.entries(ACTORS)) {
    for (const role of ALL_ROLES) {
      test(`${actorName} revokes ${role}`, () => {
        const verdict = canGrantRole({
          ...base,
          action: "revoke",
          actorPermissions: permissions,
          actorIsAdmin: HOLDS_ADMIN.has(actorName),
          targetRole: role,
        });
        if (!expectedAllowed(permissions, role, actorName)) {
          expect(verdict).toMatchObject({ ok: false, code: "forbidden" });
        } else if (role === "employee") {
          expect(verdict).toMatchObject({
            ok: false,
            code: "employee_not_revocable",
          });
        } else {
          expect(verdict.ok).toBe(true);
        }
      });
    }
  }

  test("nobody revokes their own Admin role, even with others around", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        actorIsAdmin: true,
        actorUserId: "same",
        targetUserId: "same",
        targetRole: "admin",
      }),
    ).toMatchObject({ ok: false, code: "self_revoke_admin" });
  });

  test("HR without the Admin role cannot grant or revoke it", () => {
    for (const action of ["grant", "revoke"] as const) {
      expect(
        canGrantRole({
          ...base,
          action,
          actorPermissions: ["roles.assign", "teams.manage"],
          targetRole: "admin",
        }),
      ).toMatchObject({
        ok: false,
        error: "Only an Admin can give or remove the Admin role.",
      });
    }
  });

  test("a person may revoke their own HR role (with a reason)", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        actorIsAdmin: true,
        actorUserId: "same",
        targetUserId: "same",
        targetRole: "hr_admin",
      }).ok,
    ).toBe(true);
  });

  test("the last active Admin cannot be revoked", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        actorIsAdmin: true,
        targetRole: "admin",
        activeHolderCount: 1,
      }),
    ).toMatchObject({ ok: false, code: "last_admin" });
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        actorIsAdmin: true,
        targetRole: "admin",
        activeHolderCount: 2,
      }).ok,
    ).toBe(true);
  });

  test("a deactivated Admin can be revoked even when no active Admin remains", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        actorIsAdmin: true,
        targetRole: "admin",
        targetEmployee: { active: false },
        activeHolderCount: 0,
      }).ok,
    ).toBe(true);
  });

  test("the last active HR holder cannot be revoked, as the database refuses it (REM-016)", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        targetRole: "hr_admin",
        activeHolderCount: 1,
      }),
    ).toMatchObject({ ok: false, code: "last_hr_admin" });
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["roles.assign"],
        targetRole: "hr_admin",
        activeHolderCount: 2,
      }),
    ).toEqual({ ok: true, warnings: [] });
  });

  test("the last HR holder may be revoked when they are not an active employee (alumni do not count)", () => {
    for (const standing of [
      { active: true, offboarding_status: "alumni" },
      { active: false },
    ]) {
      expect(
        canGrantRole({
          ...base,
          action: "revoke",
          actorPermissions: ["roles.assign"],
          targetRole: "hr_admin",
          targetEmployee: standing,
          activeHolderCount: 0,
        }),
      ).toEqual({ ok: true, warnings: [] });
    }
  });

  test("a reason is required to revoke HR or Admin", () => {
    for (const role of ["hr_admin", "admin"] as const) {
      expect(
        canGrantRole({
          ...base,
          action: "revoke",
          actorPermissions: ["roles.assign"],
          actorIsAdmin: true,
          targetRole: role,
          reason: "  ",
        }),
      ).toMatchObject({ ok: false, code: "reason_required" });
    }
  });

  test("permission is checked before any other rule", () => {
    expect(
      canGrantRole({
        ...base,
        action: "revoke",
        actorPermissions: ["teams.manage"],
        actorUserId: "same",
        targetUserId: "same",
        targetRole: "admin",
        reason: "",
      }),
    ).toMatchObject({ ok: false, code: "forbidden" });
  });
});

describe("manager teams", () => {
  const ok = {
    actorPermissions: ["teams.manage"] as PermissionKey[],
    targetRoles: ["manager"] as Role[],
    targetEmployee: ACTIVE,
  };
  test("needs teams.manage", () => {
    expect(
      canAssignManagerTeam({
        ...ok,
        actorPermissions: ["roles.assign"],
        action: "assign",
      }).ok,
    ).toBe(false);
    expect(canAssignManagerTeam({ ...ok, action: "assign" }).ok).toBe(true);
  });
  test("only people holding the manager role, who are active, can be given teams", () => {
    expect(
      canAssignManagerTeam({
        ...ok,
        targetRoles: ["team_lead"],
        action: "assign",
      }).ok,
    ).toBe(false);
    expect(
      canAssignManagerTeam({
        ...ok,
        targetEmployee: { active: false },
        action: "assign",
      }).ok,
    ).toBe(false);
  });
  test("removing a team does not need the manager role or an active employee", () => {
    expect(
      canAssignManagerTeam({
        ...ok,
        targetRoles: [],
        targetEmployee: { active: false },
        action: "remove",
      }).ok,
    ).toBe(true);
  });
});

describe("helpers", () => {
  test("cleanReason trims, caps and empties", () => {
    expect(cleanReason("  ok ")).toBe("ok");
    expect(cleanReason("   ")).toBeNull();
    expect(cleanReason(undefined)).toBeNull();
    expect(cleanReason("x".repeat(900))?.length).toBe(500);
  });
  test("isEmployeeActive", () => {
    expect(isEmployeeActive(ACTIVE)).toBe(true);
    expect(isEmployeeActive({ active: true, offboarding_status: "none" })).toBe(
      true,
    );
    expect(isEmployeeActive(null)).toBe(false);
    expect(isEmployeeActive({ active: null })).toBe(false);
  });
  test("isEmployeeActive leaves out alumni, so it matches the database guard (REM-016)", () => {
    expect(
      isEmployeeActive({ active: true, offboarding_status: "alumni" }),
    ).toBe(false);
    expect(
      isEmployeeActive({
        active: true,
        offboarding_status: "settled_and_archived",
      }),
    ).toBe(false);
    expect(isEmployeeActive({ active: true, is_archived: true })).toBe(false);
    expect(
      isEmployeeActive({ active: true, deleted_at: "2030-01-01T00:00:00Z" }),
    ).toBe(false);
  });
});

describe("matrix join", () => {
  test("rows carry scopes per role and flag org grants held by Admin alone", () => {
    const rows = buildMatrix(
      [
        { key: "b.perm", description: "B" },
        { key: "a.perm", description: "A" },
      ],
      [
        { role_key: "admin", permission_key: "a.perm", scope: "org" },
        { role_key: "manager", permission_key: "b.perm", scope: "managed" },
        { role_key: "admin", permission_key: "b.perm", scope: "org" },
        { role_key: "hr_admin", permission_key: "b.perm", scope: "org" },
        { role_key: "ghost", permission_key: "b.perm", scope: "org" },
      ],
    );
    expect(rows.map((r) => r.key)).toEqual(["a.perm", "b.perm"]);
    expect(rows[0]!.orgAdminOnly).toBe(true);
    expect(rows[1]!.orgAdminOnly).toBe(false);
    expect(rows[1]!.cells.manager).toBe("managed");
    expect(rows[1]!.cells.employee).toBeNull();
  });

  test("the live catalogue shape covers all five roles", () => {
    const rows = buildMatrix(
      [{ key: "roles.assign", description: "Assign roles" }],
      [{ role_key: "admin", permission_key: "roles.assign", scope: "org" }],
    );
    expect(Object.keys(rows[0]!.cells).sort()).toEqual([...ALL_ROLES].sort());
  });
});

describe("navigation for Roles & access", () => {
  test("opens for roles.assign or teams.manage at org scope", () => {
    expect(canOpenAccess(["admin"])).toBe(true);
    expect(canOpenAccess(["hr_admin"])).toBe(true);
    expect(canOpenAccess(["manager"])).toBe(false);
    expect(canOpenAccess(["team_lead"])).toBe(false);
    expect(canOpenAccess(["employee"])).toBe(false);
  });
  test("nav and canReachPath agree", () => {
    for (const roles of [
      ["admin"],
      ["hr_admin"],
      ["manager"],
      ["employee"],
    ] as Role[][]) {
      const listed = getNavForRole(roles).some((i) => i.to === "/access");
      expect(listed).toBe(canOpenAccess(roles));
      expect(canReachPath(roles, "/access")).toBe(canOpenAccess(roles));
      expect(canReachPath(roles, "/access?tab=managers")).toBe(
        canOpenAccess(roles),
      );
    }
  });
});
