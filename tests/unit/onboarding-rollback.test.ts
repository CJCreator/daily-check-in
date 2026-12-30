import { describe, it, expect } from "bun:test";

import {
  createPendingAccount,
  normalizeJoinDate,
  type NewAccount,
} from "../../src/lib/onboarding.server";

/**
 * Fake admin client covering the calls createPendingAccount makes. The
 * employees table keeps inserted rows; deleteUser and row deletes are recorded.
 */
function fakeAdmin(
  opts: { inviteError?: string; roleInsertError?: string } = {},
) {
  const state = {
    inserted: [] as Record<string, unknown>[],
    deletedRowIds: [] as string[],
    deletedAuthUserIds: [] as string[],
    roleRows: [] as Record<string, unknown>[],
  };

  interface EmployeesQuery {
    select: () => EmployeesQuery;
    ilike: () => EmployeesQuery;
    maybeSingle: () => Promise<{ data: null; error: null }>;
    insert: (row: Record<string, unknown>) => EmployeesQuery;
    single: () => Promise<{ data: { id: string }; error: null }>;
    delete: () => EmployeesQuery;
    eq: (
      column: string,
      value: string,
    ) => EmployeesQuery | Promise<{ error: null }>;
  }

  function employees(): EmployeesQuery {
    let mode: "select" | "insert" | "delete" = "select";
    let payload: Record<string, unknown> = {};
    const chain: EmployeesQuery = {
      select: () => chain,
      ilike: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      insert: (row: Record<string, unknown>) => {
        mode = "insert";
        payload = row;
        return chain;
      },
      single: async () => {
        const id = `emp-${state.inserted.length + 1}`;
        state.inserted.push({ id, ...payload });
        return { data: { id }, error: null };
      },
      delete: () => {
        mode = "delete";
        return chain;
      },
      eq: (_column: string, value: string) => {
        if (mode === "delete") {
          state.deletedRowIds.push(value);
          return Promise.resolve({ error: null });
        }
        return chain;
      },
    };
    return chain;
  }

  const admin = {
    from(table: string) {
      if (table === "employees") return employees();
      if (table === "user_roles") {
        return {
          insert: async (row: Record<string, unknown>) => {
            if (opts.roleInsertError) {
              return { error: { message: opts.roleInsertError } };
            }
            state.roleRows.push(row);
            return { error: null };
          },
        };
      }
      // The role grant and the hire each write a critical audit row (WP 3.6).
      if (table === "audit_logs") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
    auth: {
      admin: {
        inviteUserByEmail: async (email: string) => {
          if (opts.inviteError) {
            return {
              data: { user: null },
              error: { message: opts.inviteError },
            };
          }
          return { data: { user: { id: `auth-${email}` } }, error: null };
        },
        deleteUser: async (id: string) => {
          state.deletedAuthUserIds.push(id);
          return { error: null };
        },
      },
    },
  };

  return { admin, state };
}

const account: NewAccount = {
  name: "Priya Sharma",
  email: "priya@example.com",
  role: "employee",
  teamId: null,
  redirectTo: "https://app.example.com/set-password",
  joinDate: "2026-09-01",
  salaryEffectiveDate: "2026-10-01",
  actorUserId: "hr-user",
};

describe("L10: join date is separate from the salary effective date", () => {
  it("stores joinDate as join_date and ignores salaryEffectiveDate", async () => {
    const { admin, state } = fakeAdmin();
    await createPendingAccount(admin, account);

    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]!["join_date"]).toBe("2026-09-01");
  });

  it("refuses a missing or malformed join date before writing anything", async () => {
    const { admin, state } = fakeAdmin();

    expect(() => normalizeJoinDate("")).toThrow(/join date is required/);
    expect(() => normalizeJoinDate("01/09/2026")).toThrow(
      /join date is required/,
    );
    await expect(
      createPendingAccount(admin, { ...account, joinDate: "" }),
    ).rejects.toThrow(/join date is required/);
    expect(state.inserted).toHaveLength(0);
  });
});

describe("Auth-user rollback", () => {
  it("removes the auth user and employee row when the role grant fails", async () => {
    const { admin, state } = fakeAdmin({
      roleInsertError: "permission denied for user_roles",
    });

    // REM-035: raw database text is logged server-side and replaced with a fixed message.
    await expect(createPendingAccount(admin, account)).rejects.toThrow(
      "Could not save user roles.",
    );

    expect(state.deletedAuthUserIds).toEqual(["auth-priya@example.com"]);
    expect(state.deletedRowIds).toEqual(["emp-1"]);
  });

  it("removes only the employee row when the invite fails", async () => {
    const { admin, state } = fakeAdmin({ inviteError: "email rate limit" });

    await expect(createPendingAccount(admin, account)).rejects.toThrow(
      "Too many tries. Please wait a few minutes and try again.",
    );

    expect(state.deletedRowIds).toEqual(["emp-1"]);
    expect(state.deletedAuthUserIds).toEqual([]);
  });

  it("leaves nothing behind on success", async () => {
    const { admin, state } = fakeAdmin();

    const id = await createPendingAccount(admin, account);

    expect(id).toBe("emp-1");
    expect(state.deletedRowIds).toEqual([]);
    expect(state.deletedAuthUserIds).toEqual([]);
    expect(state.roleRows).toEqual([
      { user_id: "auth-priya@example.com", role: "employee" },
    ]);
  });
});
