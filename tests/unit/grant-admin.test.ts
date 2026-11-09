import { describe, it, expect } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  runGrantAdmin,
  planBreakGlass,
  normalizeEmail,
  BREAK_GLASS_ACTION,
  SYSTEM_ACTOR_ID,
  type EmployeeRecord,
} from "../../scripts/grant-admin";

type StoredRole = { user_id: string; role: string };
type StoredEmployee = EmployeeRecord & { user_id: string };

type FakeState = {
  users: Array<{ id: string; email: string | null }>;
  userRoles: StoredRole[];
  employees: StoredEmployee[];
  auditLogs: Array<Record<string, unknown>>;
  listPages: number[];
  upserts: Array<{ rows: unknown; options: unknown }>;
  employeeUpdates: Array<{ id: string; values: Record<string, unknown> }>;
  failAudit?: boolean;
  failUpsert?: boolean;
  failReactivate?: boolean;
};

function newState(overrides: Partial<FakeState> = {}): FakeState {
  return {
    users: [],
    userRoles: [],
    employees: [],
    auditLogs: [],
    listPages: [],
    upserts: [],
    employeeUpdates: [],
    ...overrides,
  };
}

const TARGET = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
};

function employee(overrides: Partial<StoredEmployee> = {}): StoredEmployee {
  return {
    id: "emp-1",
    user_id: TARGET.id,
    name: "Alice Smith",
    active: true,
    is_archived: false,
    deleted_at: null,
    offboarding_status: "active",
    exit_date: null,
    ...overrides,
  };
}

/**
 * Fake Supabase client that implements only the calls the script makes. It has no delete
 * method on user_roles, so any attempt to remove a role throws and fails the test.
 */
function fakeClient(state: FakeState): SupabaseClient {
  const client = {
    auth: {
      admin: {
        listUsers: async ({
          page,
          perPage,
        }: {
          page: number;
          perPage: number;
        }) => {
          state.listPages.push(page);
          const start = (page - 1) * perPage;
          return {
            data: { users: state.users.slice(start, start + perPage) },
            error: null,
          };
        },
      },
    },
    from(table: string) {
      if (table === "user_roles") {
        return {
          select: (_columns: string) => ({
            eq: async (_column: string, userId: string) => ({
              data: state.userRoles
                .filter((r) => r.user_id === userId)
                .map((r) => ({ role: r.role })),
              error: null,
            }),
          }),
          upsert: async (rows: unknown, options: unknown) => {
            state.upserts.push({ rows, options });
            if (state.failUpsert) {
              return { error: { message: "upsert failed" } };
            }
            for (const row of rows as StoredRole[]) {
              const exists = state.userRoles.some(
                (r) => r.user_id === row.user_id && r.role === row.role,
              );
              if (!exists)
                state.userRoles.push({ user_id: row.user_id, role: row.role });
            }
            return { error: null };
          },
          delete: () => {
            throw new Error(
              "user_roles.delete must never be called by break-glass",
            );
          },
        };
      }
      if (table === "employees") {
        return {
          select: (_columns: string) => ({
            eq: (_column: string, userId: string) => ({
              maybeSingle: async () => ({
                data: state.employees.find((e) => e.user_id === userId) ?? null,
                error: null,
              }),
            }),
          }),
          update: (values: Record<string, unknown>) => ({
            eq: async (_column: string, id: string) => {
              state.employeeUpdates.push({ id, values });
              if (state.failReactivate) {
                return { error: { message: "reactivate refused" } };
              }
              const row = state.employees.find((e) => e.id === id);
              if (row) Object.assign(row, values);
              return { error: null };
            },
          }),
        };
      }
      if (table === "audit_logs") {
        return {
          insert: async (row: Record<string, unknown>) => {
            if (state.failAudit)
              return { error: { message: "audit write refused" } };
            state.auditLogs.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return client as unknown as SupabaseClient;
}

function io() {
  const lines: string[] = [];
  return {
    lines,
    info: (m: string) => lines.push(m),
    error: (m: string) => lines.push(`ERROR ${m}`),
  };
}

function rolesOf(state: FakeState, userId: string): string[] {
  return state.userRoles
    .filter((r) => r.user_id === userId)
    .map((r) => r.role)
    .sort();
}

describe("grant-admin break-glass: additive grant", () => {
  it("adds admin and hr_admin and keeps every existing role", async () => {
    const state = newState({
      users: [TARGET],
      userRoles: [
        { user_id: TARGET.id, role: "employee" },
        { user_id: TARGET.id, role: "team_lead" },
        { user_id: TARGET.id, role: "manager" },
      ],
      employees: [employee()],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(0);
    expect(rolesOf(state, TARGET.id)).toEqual([
      "admin",
      "employee",
      "hr_admin",
      "manager",
      "team_lead",
    ]);
  });

  it("upserts both roles with on-conflict-do-nothing semantics", async () => {
    const state = newState({
      users: [TARGET],
      employees: [employee()],
    });

    await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(state.upserts).toHaveLength(1);
    expect(state.upserts[0]?.options).toEqual({
      onConflict: "user_id,role",
      ignoreDuplicates: true,
    });
    expect(state.upserts[0]?.rows).toEqual([
      { user_id: TARGET.id, role: "admin" },
      { user_id: TARGET.id, role: "hr_admin" },
    ]);
  });

  it("is idempotent when the user already holds admin", async () => {
    const state = newState({
      users: [TARGET],
      userRoles: [
        { user_id: TARGET.id, role: "admin" },
        { user_id: TARGET.id, role: "hr_admin" },
      ],
      employees: [employee()],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(0);
    expect(rolesOf(state, TARGET.id)).toEqual(["admin", "hr_admin"]);
    expect(state.auditLogs[0]?.metadata).toMatchObject({ rolesGranted: [] });
  });
});

describe("grant-admin break-glass: audit row", () => {
  it("writes one system-actor audit row describing the grant", async () => {
    const state = newState({
      users: [TARGET],
      userRoles: [{ user_id: TARGET.id, role: "manager" }],
      employees: [employee()],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(0);
    expect(state.auditLogs).toHaveLength(1);
    const row = state.auditLogs[0] ?? {};
    expect(row).toMatchObject({
      actor_user_id: SYSTEM_ACTOR_ID,
      action: BREAK_GLASS_ACTION,
      entity_type: "user_roles",
      entity_id: TARGET.id,
    });
    expect(row.metadata).toMatchObject({
      targetUserId: TARGET.id,
      targetEmail: TARGET.email,
      rolesGranted: ["admin", "hr_admin"],
      previousRoles: ["manager"],
    });
    expect(typeof (row.metadata as { operator?: unknown }).operator).toBe(
      "string",
    );
  });

  it("fails loudly without deleting anything when the audit row cannot be written", async () => {
    const state = newState({
      users: [TARGET],
      userRoles: [{ user_id: TARGET.id, role: "team_lead" }],
      employees: [employee()],
      failAudit: true,
    });
    const log = io();

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, log);

    expect(result.exitCode).toBe(1);
    expect(log.lines.join("\n")).toContain("audit");
    expect(rolesOf(state, TARGET.id)).toEqual([
      "admin",
      "hr_admin",
      "team_lead",
    ]);
  });

  it("writes an audit row before exiting when reactivation fails, so granted roles are never unaudited", async () => {
    const state = newState({
      users: [TARGET],
      userRoles: [{ user_id: TARGET.id, role: "employee" }],
      employees: [employee({ active: false, exit_date: "2026-01-31" })],
      failReactivate: true,
    });
    const log = io();

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, log);

    expect(result.exitCode).toBe(1);
    expect(rolesOf(state, TARGET.id)).toEqual([
      "admin",
      "employee",
      "hr_admin",
    ]);
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0]).toMatchObject({
      action: BREAK_GLASS_ACTION,
      entity_id: TARGET.id,
    });
    expect(state.auditLogs[0]?.metadata).toMatchObject({
      rolesGranted: ["admin", "hr_admin"],
      reactivatedEmployeeId: null,
      reactivationFailed: true,
    });
    expect(log.lines.join("\n")).toContain("could not be reactivated");
  });

  it("says the employee record was reactivated when the audit write fails afterwards", async () => {
    const state = newState({
      users: [TARGET],
      employees: [employee({ active: false, exit_date: "2026-01-31" })],
      failAudit: true,
    });
    const log = io();

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, log);

    expect(result.exitCode).toBe(1);
    expect(state.employees[0]?.active).toBe(true);
    const auditLine = log.lines.find((l) =>
      l.includes("audit row could not be written"),
    );
    expect(auditLine).toBeDefined();
    expect(auditLine).toContain("employee record was reactivated");
    expect(state.auditLogs).toHaveLength(0);
  });
});

describe("grant-admin break-glass: pagination", () => {
  it("finds a user who is on a later page of auth users", async () => {
    const filler = Array.from({ length: 2100 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      email: `user${i}@example.com`,
    }));
    const users = [...filler];
    users[2050] = TARGET;
    const state = newState({
      users,
      employees: [employee()],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(0);
    expect(state.listPages).toEqual([1, 2, 3]);
    expect(rolesOf(state, TARGET.id)).toEqual(["admin", "hr_admin"]);
  });

  it("matches the email case-insensitively and ignores surrounding spaces", async () => {
    const state = newState({
      users: [{ id: TARGET.id, email: "Alice@Example.COM" }],
      employees: [employee()],
    });

    const result = await runGrantAdmin(
      fakeClient(state),
      "  ALICE@example.com ",
      io(),
    );

    expect(result.exitCode).toBe(0);
  });
});

describe("grant-admin break-glass: offboarding lifecycle", () => {
  it.each([
    "notice_period",
    "clearance_pending",
    "settlement_drafted",
    "alumni",
    "settled_and_archived",
  ])(
    "refuses a user in offboarding state %s without reactivating or granting",
    async (status) => {
      const state = newState({
        users: [TARGET],
        userRoles: [{ user_id: TARGET.id, role: "employee" }],
        employees: [
          employee({
            active: false,
            offboarding_status: status,
            exit_date: "2026-10-01",
          }),
        ],
      });
      const log = io();

      const result = await runGrantAdmin(fakeClient(state), TARGET.email, log);

      expect(result.exitCode).toBe(2);
      expect(state.employeeUpdates).toHaveLength(0);
      expect(state.upserts).toHaveLength(0);
      expect(state.auditLogs).toHaveLength(0);
      expect(rolesOf(state, TARGET.id)).toEqual(["employee"]);
      expect(log.lines.join("\n")).toContain(status);
    },
  );

  it("refuses an archived or deleted employee even when marked active", async () => {
    const state = newState({
      users: [TARGET],
      employees: [employee({ is_archived: true })],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(2);
    expect(state.upserts).toHaveLength(0);
  });

  it("reactivates an inactive employee whose offboarding state is active, and audits it", async () => {
    const state = newState({
      users: [TARGET],
      employees: [employee({ active: false, exit_date: "2026-01-31" })],
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(0);
    expect(state.employeeUpdates).toEqual([
      { id: "emp-1", values: { active: true, exit_date: null } },
    ]);
    expect(state.auditLogs[0]?.metadata).toMatchObject({
      reactivatedEmployeeId: "emp-1",
    });
  });

  it("grants roles to an auth account with no linked employee and warns", async () => {
    const state = newState({ users: [TARGET], employees: [] });
    const log = io();

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, log);

    expect(result.exitCode).toBe(0);
    expect(rolesOf(state, TARGET.id)).toEqual(["admin", "hr_admin"]);
    expect(log.lines.join("\n")).toContain("No employee record");
  });
});

describe("grant-admin break-glass: failure paths", () => {
  it("exits 1 and writes nothing when no auth user matches", async () => {
    const state = newState({ users: [], employees: [] });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(1);
    expect(state.upserts).toHaveLength(0);
    expect(state.auditLogs).toHaveLength(0);
  });

  it("exits 1 and writes no audit row when the role upsert fails", async () => {
    const state = newState({
      users: [TARGET],
      employees: [employee()],
      failUpsert: true,
    });

    const result = await runGrantAdmin(fakeClient(state), TARGET.email, io());

    expect(result.exitCode).toBe(1);
    expect(state.auditLogs).toHaveLength(0);
  });
});

describe("grant-admin planBreakGlass (pure decision)", () => {
  it("plans both roles and reports only the ones not yet held as new", () => {
    const plan = planBreakGlass({
      heldRoles: ["admin", "manager"],
      employee: employee(),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.rolesToGrant).toEqual(["admin", "hr_admin"]);
    expect(plan.rolesNew).toEqual(["hr_admin"]);
    expect(plan.reactivate).toBe(false);
  });

  it("refuses a non-active offboarding state", () => {
    const plan = planBreakGlass({
      heldRoles: [],
      employee: employee({ offboarding_status: "notice_period" }),
    });
    expect(plan.ok).toBe(false);
  });
});

describe("grant-admin normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Bob@Corp.IO ")).toBe("bob@corp.io");
  });
});
