/**
 * The write side of role grants, against an in-memory stand-in for the service-role client:
 * the audit row is written with critical semantics, a failed audit write fails the call and undoes
 * the change, and the last-Admin guard (a database function, faked here) refuses instead of leaving no Admin.
 */
import { describe, expect, test } from "bun:test";

import {
  assignManagerTeam,
  supabaseRoleStore,
  grantRole,
  removeManagerTeam,
  revokeRole,
  RoleChangeError,
  type RoleRowStore,
} from "../../src/lib/role-grants.server";

type Row = Record<string, unknown>;

/** The chainable query double the role-grant code drives; builder methods return it. */
type FakeBuilder = {
  select: () => FakeBuilder;
  insert: (row: Row) => FakeBuilder;
  update: (row: Row) => FakeBuilder;
  delete: () => FakeBuilder;
  eq: (col: string, val: unknown) => FakeBuilder;
  in: (col: string, vals: unknown[]) => FakeBuilder;
  order: () => FakeBuilder;
  maybeSingle: () => Promise<unknown>;
  then: (
    resolve: (v: unknown) => unknown,
    reject: (r: unknown) => unknown,
  ) => Promise<unknown>;
};

/** A tiny PostgREST-shaped fake: select, insert, update, delete with eq / in filters. */
function fakeDb(
  seed: Record<string, Row[]>,
  opts: {
    failAudit?: boolean;
    /** Only the first audit write fails, so later ones can be read back. */
    failAuditOnce?: boolean;
    /** Once an audit write has failed, this write fails too. */
    breakAfterAudit?: { table: string; op: string };
  } = {},
) {
  let auditFailed = false;
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map((r) => ({ ...r }));
  }
  let nextId = 1;
  const auditInserts: Row[] = [];

  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row | null = null;
    const api: FakeBuilder = {
      select: () => api,
      insert: (row: Row) => {
        op = "insert";
        payload = row;
        return api;
      },
      update: (row: Row) => {
        op = "update";
        payload = row;
        return api;
      },
      delete: () => {
        op = "delete";
        return api;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return api;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return api;
      },
      order: () => api,
      maybeSingle: () => run(true),
      then: (resolve, reject) => run(false).then(resolve, reject),
    };
    async function run(single: boolean) {
      const rows = (tables[table] ??= []);
      if (table === "audit_logs" && op === "insert") {
        if (opts.failAudit || (opts.failAuditOnce && !auditFailed)) {
          auditFailed = true;
          return {
            data: null,
            error: { message: "audit refused", code: "42501" },
          };
        }
        auditInserts.push(payload!);
        rows.push({ id: String(nextId++), ...payload });
        return { data: null, error: null };
      }
      if (
        auditFailed &&
        opts.breakAfterAudit?.table === table &&
        opts.breakAfterAudit.op === op
      ) {
        return { data: null, error: { message: "db down", code: "08006" } };
      }
      const matching = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const dup =
          (table === "user_roles" &&
            rows.some(
              (r) => r.user_id === payload!.user_id && r.role === payload!.role,
            )) ||
          (table === "manager_teams" &&
            rows.some(
              (r) =>
                r.manager_employee_id === payload!.manager_employee_id &&
                r.team_id === payload!.team_id,
            ));
        if (dup)
          return { data: null, error: { message: "dup", code: "23505" } };
        const row = { id: String(nextId++), ...payload };
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      if (op === "update") {
        for (const r of matching) Object.assign(r, payload);
        return { data: matching.map((r) => ({ id: r.id })), error: null };
      }
      if (op === "delete") {
        tables[table] = rows.filter((r) => !matching.includes(r));
        return { data: matching.map((r) => ({ id: r.id })), error: null };
      }
      return single
        ? { data: matching[0] ?? null, error: null }
        : { data: matching, error: null };
    }
    return api;
  }
  /** Stand-in for public.revoke_role_guarded: same rules as the SQL (migration 0098). */
  async function rpc(name: string, args: { _user_id: string; _role: string }) {
    if (name !== "revoke_role_guarded") {
      return { data: null, error: { message: "unknown function" } };
    }
    const roles = (tables["user_roles"] ??= []);
    const held = roles.some(
      (r) => r.user_id === args._user_id && r.role === args._role,
    );
    if (!held) return { data: false, error: null };
    const active = (userId: unknown) =>
      (tables["employees"] ?? []).some(
        (e) =>
          e.user_id === userId &&
          e.active === true &&
          !e.is_archived &&
          !e.deleted_at &&
          e.offboarding_status !== "settled_and_archived",
      );
    if (
      (args._role === "admin" || args._role === "hr_admin") &&
      active(args._user_id)
    ) {
      const others = roles.filter(
        (r) =>
          r.role === args._role &&
          r.user_id !== args._user_id &&
          active(r.user_id),
      );
      if (others.length === 0) {
        return {
          data: null,
          error: {
            message:
              args._role === "admin"
                ? "last_active_admin"
                : "last_active_hr_admin",
            code: "23514",
          },
        };
      }
    }
    tables["user_roles"] = roles.filter(
      (r) => !(r.user_id === args._user_id && r.role === args._role),
    );
    return { data: true, error: null };
  }
  return {
    client: { from: (t: string) => builder(t), rpc } as never,
    tables,
    auditInserts,
  };
}

const ACTOR = {
  userId: "u-actor",
  permissions: ["roles.assign", "teams.manage"],
} as const;
const person = (n: string, extra: Row = {}) => ({
  id: `e-${n}`,
  user_id: `u-${n}`,
  name: n,
  active: true,
  is_archived: false,
  deleted_at: null,
  offboarding_status: "none",
  ...extra,
});
const target = (n: string) => ({ userId: `u-${n}`, employeeId: `e-${n}` });

describe("grantRole", () => {
  test("inserts the role and writes one audit row with the reason and previous roles", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      user_roles: [{ id: "r1", user_id: "u-ana", role: "employee" }],
    });
    const result = await grantRole(
      db.client,
      { ...ACTOR, permissions: [...ACTOR.permissions] },
      target("ana"),
      "hr_admin",
      "  Covering payroll  ",
    );
    expect(result.changed).toBe(true);
    expect(db.tables["user_roles"]!.map((r) => r.role).sort()).toEqual([
      "employee",
      "hr_admin",
    ]);
    expect(db.auditInserts).toHaveLength(1);
    expect(db.auditInserts[0]).toMatchObject({
      actor_user_id: "u-actor",
      action: "role_granted",
      entity_type: "user_roles",
      entity_id: "u-ana",
      metadata: {
        targetUserId: "u-ana",
        targetEmployeeId: "e-ana",
        role: "hr_admin",
        previousRoles: ["employee"],
        reason: "Covering payroll",
      },
    });
  });

  test("a failed audit write fails the call and removes the role again", async () => {
    const db = fakeDb(
      { employees: [person("ana")], user_roles: [] },
      { failAudit: true },
    );
    await expect(
      grantRole(
        db.client,
        { ...ACTOR, permissions: [...ACTOR.permissions] },
        target("ana"),
        "manager",
      ),
    ).rejects.toThrow(/Could not record audit log/);
    expect(db.tables["user_roles"]).toEqual([]);
  });

  test("granting a role already held changes nothing and writes no audit row", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      user_roles: [{ id: "r1", user_id: "u-ana", role: "manager" }],
    });
    const result = await grantRole(
      db.client,
      { ...ACTOR, permissions: [...ACTOR.permissions] },
      target("ana"),
      "manager",
    );
    expect(result.changed).toBe(false);
    expect(db.auditInserts).toHaveLength(0);
  });

  test("refuses a deactivated employee, a missing reason and a missing permission", async () => {
    const db = fakeDb({
      employees: [person("off", { active: false }), person("ana")],
      user_roles: [],
    });
    const actor = { ...ACTOR, permissions: [...ACTOR.permissions] };
    await expect(
      grantRole(db.client, actor, target("off"), "manager"),
    ).rejects.toMatchObject({ code: "target_inactive" });
    await expect(
      grantRole(db.client, actor, target("ana"), "admin", " "),
    ).rejects.toMatchObject({ code: "reason_required" });
    await expect(
      grantRole(
        db.client,
        { userId: "u-actor", permissions: ["teams.manage"] },
        target("ana"),
        "admin",
        "Because",
      ),
    ).rejects.toBeInstanceOf(RoleChangeError);
    expect(db.tables["user_roles"]).toEqual([]);
    expect(db.auditInserts).toHaveLength(0);
  });

  test("refuses when the user id does not belong to the employee", async () => {
    const db = fakeDb({ employees: [person("ana")], user_roles: [] });
    await expect(
      grantRole(
        db.client,
        { ...ACTOR, permissions: [...ACTOR.permissions] },
        { userId: "u-other", employeeId: "e-ana" },
        "manager",
      ),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("revokeRole", () => {
  const actor = { ...ACTOR, permissions: [...ACTOR.permissions] };

  test("deletes the role and writes an audit row", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "manager" },
        { id: "r2", user_id: "u-ana", role: "employee" },
      ],
    });
    const result = await revokeRole(db.client, actor, target("ana"), "manager");
    expect(result.changed).toBe(true);
    expect(db.tables["user_roles"]!.map((r) => r.role)).toEqual(["employee"]);
    expect(db.auditInserts[0]).toMatchObject({
      action: "role_revoked",
      metadata: { role: "manager", previousRoles: ["manager", "employee"] },
    });
  });

  test("ending team lead clears the led teams and records them", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      teams: [{ id: "t1", name: "Ops", lead_employee_id: "e-ana" }],
      user_roles: [{ id: "r1", user_id: "u-ana", role: "team_lead" }],
    });
    await revokeRole(db.client, actor, target("ana"), "team_lead");
    expect(db.tables["teams"]![0]!.lead_employee_id).toBeNull();
    expect(db.auditInserts[0]!.metadata).toMatchObject({
      clearedLeadTeamIds: ["t1"],
    });
  });

  test("a failed audit write restores the role and the lead assignment", async () => {
    const db = fakeDb(
      {
        employees: [person("ana")],
        teams: [{ id: "t1", name: "Ops", lead_employee_id: "e-ana" }],
        user_roles: [{ id: "r1", user_id: "u-ana", role: "team_lead" }],
      },
      { failAudit: true },
    );
    await expect(
      revokeRole(db.client, actor, target("ana"), "team_lead"),
    ).rejects.toThrow(/Could not record audit log/);
    expect(db.tables["user_roles"]!.map((r) => r.role)).toEqual(["team_lead"]);
    expect(db.tables["teams"]![0]!.lead_employee_id).toBe("e-ana");
  });

  test("a role that cannot be put back says so and names the teams", async () => {
    const db = fakeDb(
      {
        employees: [person("ana")],
        teams: [{ id: "t1", name: "Ops", lead_employee_id: "e-ana" }],
        user_roles: [{ id: "r1", user_id: "u-ana", role: "team_lead" }],
      },
      {
        failAuditOnce: true,
        breakAfterAudit: { table: "user_roles", op: "insert" },
      },
    );
    await expect(
      revokeRole(db.client, actor, target("ana"), "team_lead"),
    ).rejects.toThrow(
      "The role was removed and could not be restored. Check Roles & access now.",
    );
    expect(db.tables["teams"]![0]!.lead_employee_id).toBeNull();
    expect(db.auditInserts).toMatchObject([
      {
        action: "role_change_undo_failed",
        metadata: { step: "restore_role", clearedLeadTeamIds: ["t1"] },
      },
    ]);
  });

  test("the last active Admin cannot be revoked and the row stays", async () => {
    const db = fakeDb({
      employees: [person("ana"), person("old", { active: false })],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "admin" },
        { id: "r2", user_id: "u-old", role: "admin" },
      ],
    });
    await expect(
      revokeRole(db.client, actor, target("ana"), "admin", "Rotation"),
    ).rejects.toMatchObject({ code: "last_admin" });
    expect(db.tables["user_roles"]).toHaveLength(2);
    expect(db.auditInserts).toHaveLength(0);
  });

  test("an Admin cannot revoke their own Admin role", async () => {
    const db = fakeDb({
      employees: [person("ana"), person("bob")],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "admin" },
        { id: "r2", user_id: "u-bob", role: "admin" },
      ],
    });
    await expect(
      revokeRole(
        db.client,
        { userId: "u-ana", permissions: ["roles.assign"] },
        target("ana"),
        "admin",
        "Stepping down",
      ),
    ).rejects.toMatchObject({ code: "self_revoke_admin" });
    expect(db.tables["user_roles"]).toHaveLength(2);
  });

  test("Admin can be revoked while another active Admin remains", async () => {
    const db = fakeDb({
      employees: [person("ana"), person("bob")],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "admin" },
        { id: "r2", user_id: "u-bob", role: "admin" },
      ],
    });
    const result = await revokeRole(
      db.client,
      actor,
      target("ana"),
      "admin",
      "Moved teams",
    );
    expect(result.changed).toBe(true);
    expect(db.tables["user_roles"]!.map((r) => r.user_id)).toEqual(["u-bob"]);
  });

  test("the last active HR holder cannot be revoked and the row stays (REM-016)", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      user_roles: [{ id: "r1", user_id: "u-ana", role: "hr_admin" }],
    });
    await expect(
      revokeRole(db.client, actor, target("ana"), "hr_admin", "Left HR"),
    ).rejects.toMatchObject({
      code: "last_hr_admin",
      message:
        "This is the last active HR Admin. Grant HR Admin to someone else first.",
    });
    expect(db.tables["user_roles"]!.map((r) => r.role)).toEqual(["hr_admin"]);
    expect(db.auditInserts).toHaveLength(0);
  });

  test("the last HR holder may be revoked while another active HR Admin remains", async () => {
    const db = fakeDb({
      employees: [person("ana"), person("bob")],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "hr_admin" },
        { id: "r2", user_id: "u-bob", role: "hr_admin" },
      ],
    });
    const result = await revokeRole(
      db.client,
      actor,
      target("ana"),
      "hr_admin",
      "Moved to Finance",
    );
    expect(result.changed).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(db.tables["user_roles"]!.map((r) => r.user_id)).toEqual(["u-bob"]);
  });

  test("a stale count cannot remove the last HR Admin: the database refusal maps to last_hr_admin", async () => {
    const db = fakeDb({
      employees: [person("ana"), person("bob")],
      user_roles: [
        { id: "r1", user_id: "u-ana", role: "hr_admin" },
        { id: "r2", user_id: "u-bob", role: "hr_admin" },
      ],
    });
    // The screen's count says two holders, but the database now has one (bob was just removed by
    // another writer). The guarded delete must refuse, and the caller sees the clean refusal.
    const stale = supabaseRoleStore(db.client);
    const store: RoleRowStore = {
      ...stale,
      async activeHolderCount() {
        return 2;
      },
      async revokeGuarded(userId, role) {
        db.tables["user_roles"] = db.tables["user_roles"]!.filter(
          (r) => r.user_id !== "u-bob",
        );
        return stale.revokeGuarded(userId, role);
      },
    };
    await expect(
      revokeRole(db.client, actor, target("ana"), "hr_admin", "Left HR", store),
    ).rejects.toMatchObject({ code: "last_hr_admin" });
    expect(db.tables["user_roles"]!.map((r) => r.user_id)).toEqual(["u-ana"]);
    expect(db.auditInserts).toHaveLength(0);
  });

  test("employee cannot be revoked", async () => {
    const db = fakeDb({
      employees: [person("ana")],
      user_roles: [{ id: "r1", user_id: "u-ana", role: "employee" }],
    });
    await expect(
      revokeRole(db.client, actor, target("ana"), "employee"),
    ).rejects.toMatchObject({ code: "employee_not_revocable" });
  });
});

describe("supabaseRoleStore.revokeGuarded", () => {
  test("reports blocked and keeps the row for the last active Admin", async () => {
    const db = fakeDb({
      employees: [person("a")],
      user_roles: [{ id: "r1", user_id: "u-a", role: "admin" }],
    });
    const store = supabaseRoleStore(db.client);
    expect(await store.revokeGuarded("u-a", "admin")).toBe("blocked");
    expect(db.tables["user_roles"]).toHaveLength(1);
  });

  test("reports blocked_hr and keeps the row for the last active HR Admin (REM-016)", async () => {
    const db = fakeDb({
      employees: [person("a")],
      user_roles: [{ id: "r1", user_id: "u-a", role: "hr_admin" }],
    });
    const store = supabaseRoleStore(db.client);
    expect(await store.revokeGuarded("u-a", "hr_admin")).toBe("blocked_hr");
    expect(db.tables["user_roles"]).toHaveLength(1);
  });

  test("deletes an HR Admin row while another active HR Admin remains", async () => {
    const db = fakeDb({
      employees: [person("a"), person("b")],
      user_roles: [
        { id: "r1", user_id: "u-a", role: "hr_admin" },
        { id: "r2", user_id: "u-b", role: "hr_admin" },
      ],
    });
    const store = supabaseRoleStore(db.client);
    expect(await store.revokeGuarded("u-a", "hr_admin")).toBe("deleted");
    expect(db.tables["user_roles"]!.map((r) => r.user_id)).toEqual(["u-b"]);
  });

  test("deletes while another active Admin remains, and reports absent rows", async () => {
    const db = fakeDb({
      employees: [person("a"), person("b")],
      user_roles: [
        { id: "r1", user_id: "u-a", role: "admin" },
        { id: "r2", user_id: "u-b", role: "admin" },
      ],
    });
    const store = supabaseRoleStore(db.client);
    expect(await store.revokeGuarded("u-a", "admin")).toBe("deleted");
    expect(await store.revokeGuarded("u-zzz", "admin")).toBe("absent");
    expect(db.tables["user_roles"]!.map((r) => r.user_id)).toEqual(["u-b"]);
  });

  test("any other database error is thrown, not read as blocked", async () => {
    const client = {
      rpc: async () => ({ data: null, error: { message: "connection lost" } }),
    } as never;
    await expect(
      supabaseRoleStore(client).revokeGuarded("u-a", "admin"),
      // REM-035: raw database text is logged server-side and replaced with a fixed message.
    ).rejects.toThrow("Could not process employee details.");
  });
});

describe("manager teams", () => {
  const actor = { ...ACTOR, permissions: [...ACTOR.permissions] };
  const seed = () => ({
    employees: [person("mia"), person("tom")],
    teams: [{ id: "t1", name: "Ops" }],
    user_roles: [{ id: "r1", user_id: "u-mia", role: "manager" }],
    manager_teams: [] as Row[],
  });

  test("assigns a team to a manager and audits it", async () => {
    const db = fakeDb(seed());
    const result = await assignManagerTeam(db.client, actor, {
      managerEmployeeId: "e-mia",
      teamId: "t1",
    });
    expect(result.changed).toBe(true);
    expect(db.tables["manager_teams"]).toHaveLength(1);
    expect(db.auditInserts[0]).toMatchObject({
      action: "manager_team_assigned",
      entity_type: "manager_teams",
      metadata: { managerEmployeeId: "e-mia", teamId: "t1", teamName: "Ops" },
    });
  });

  test("refuses someone without the manager role", async () => {
    const db = fakeDb(seed());
    await expect(
      assignManagerTeam(db.client, actor, {
        managerEmployeeId: "e-tom",
        teamId: "t1",
      }),
    ).rejects.toBeInstanceOf(RoleChangeError);
    expect(db.tables["manager_teams"]).toHaveLength(0);
  });

  test("a failed audit write undoes the assignment and the removal", async () => {
    const failing = fakeDb(seed(), { failAudit: true });
    await expect(
      assignManagerTeam(failing.client, actor, {
        managerEmployeeId: "e-mia",
        teamId: "t1",
      }),
    ).rejects.toThrow(/Could not record audit log/);
    expect(failing.tables["manager_teams"]).toHaveLength(0);

    const withRow = fakeDb(
      {
        ...seed(),
        manager_teams: [
          { id: "m1", manager_employee_id: "e-mia", team_id: "t1" },
        ],
      },
      { failAudit: true },
    );
    await expect(
      removeManagerTeam(withRow.client, actor, {
        managerEmployeeId: "e-mia",
        teamId: "t1",
      }),
    ).rejects.toThrow(/Could not record audit log/);
    expect(withRow.tables["manager_teams"]).toHaveLength(1);
  });

  test("removes a team and audits it; removing nothing is a no-op", async () => {
    const db = fakeDb({
      ...seed(),
      manager_teams: [
        { id: "m1", manager_employee_id: "e-mia", team_id: "t1" },
      ],
    });
    const input = { managerEmployeeId: "e-mia", teamId: "t1" };
    expect((await removeManagerTeam(db.client, actor, input)).changed).toBe(
      true,
    );
    expect(db.auditInserts[0]).toMatchObject({
      action: "manager_team_removed",
    });
    expect((await removeManagerTeam(db.client, actor, input)).changed).toBe(
      false,
    );
    expect(db.auditInserts).toHaveLength(1);
  });

  test("HR without teams.manage cannot assign", async () => {
    const db = fakeDb(seed());
    await expect(
      assignManagerTeam(
        db.client,
        { userId: "u-actor", permissions: ["roles.assign"] },
        { managerEmployeeId: "e-mia", teamId: "t1" },
      ),
    ).rejects.toBeInstanceOf(RoleChangeError);
  });
});

describe("an undo that fails leaves a trace (item 117)", () => {
  const traced = (db: ReturnType<typeof fakeDb>) =>
    db.auditInserts.map((row) => ({
      action: row["action"],
      step: (row["metadata"] as Row)["step"],
    }));

  test("a granted role that cannot be taken back", async () => {
    const db = fakeDb(
      {
        employees: [person("ana")],
        user_roles: [{ id: "r1", user_id: "u-ana", role: "employee" }],
      },
      {
        failAuditOnce: true,
        breakAfterAudit: { table: "user_roles", op: "delete" },
      },
    );
    await expect(
      grantRole(db.client, ACTOR, target("ana"), "manager", "promotion"),
    ).rejects.toThrow(/Could not record audit log/);
    expect(traced(db)).toEqual([
      { action: "role_change_undo_failed", step: "remove_granted_role" },
    ]);
  });

  test("a role that cannot be given back does not leave the person leading", async () => {
    const db = fakeDb(
      {
        employees: [person("ana")],
        teams: [{ id: "t1", name: "Ops", lead_employee_id: "e-ana" }],
        user_roles: [{ id: "r1", user_id: "u-ana", role: "team_lead" }],
      },
      {
        failAuditOnce: true,
        breakAfterAudit: { table: "user_roles", op: "insert" },
      },
    );
    await expect(
      revokeRole(db.client, ACTOR, target("ana"), "team_lead", "moved"),
    ).rejects.toThrow();
    expect(db.tables["teams"]).toMatchObject([{ lead_employee_id: null }]);
    expect(traced(db)).toEqual([
      { action: "role_change_undo_failed", step: "restore_role" },
    ]);
  });

  test("a manager team assignment that cannot be removed", async () => {
    const db = fakeDb(
      {
        employees: [person("ana")],
        teams: [{ id: "t1", name: "Ops" }],
        user_roles: [{ id: "r1", user_id: "u-ana", role: "manager" }],
        manager_teams: [],
      },
      {
        failAuditOnce: true,
        breakAfterAudit: { table: "manager_teams", op: "delete" },
      },
    );
    await expect(
      assignManagerTeam(db.client, ACTOR, {
        managerEmployeeId: "e-ana",
        teamId: "t1",
      }),
    ).rejects.toThrow(/Could not record audit log/);
    expect(traced(db)).toEqual([
      { action: "role_change_undo_failed", step: "remove_team_assignment" },
    ]);
  });
});
