/**
 * Runs real server function handlers against an in-memory database and sign-in service. These module
 * mocks last for a whole Bun process, so files that import this are not named *.test.ts:
 * tests/unit/server-handlers.test.ts runs each one in a process of its own.
 */
import { mock } from "bun:test";

import { holdsAtLeast, type PermissionKey } from "../../../src/lib/permissions";
import type { Role } from "../../../src/lib/roles";

export type Row = Record<string, any>;

export const state = {
  tables: {} as Record<string, Row[]>,
  signIns: {} as Record<string, { email: string; password?: string }>,
  /** Every call to the sign-in service and every mail it was asked to send, in order. */
  calls: [] as unknown[][],
  rpcCalls: [] as string[],
  rpcArgs: [] as Record<string, any>[],
  rpcResults: {} as Record<string, unknown>,
  /** Set to make the next writes to a table fail. */
  failWrites: null as string | null,
  authErrors: {} as Record<string, { message: string; code?: string }>,
};

export function reset() {
  state.tables = {};
  state.signIns = {};
  state.calls = [];
  state.rpcCalls = [];
  state.rpcArgs = [];
  state.rpcResults = {};
  state.failWrites = null;
  state.authErrors = {};
}

/** Postgres ILIKE: _ is any one character, % any run, backslash escapes. */
function ilike(value: string, pattern: string): boolean {
  const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const source = [...pattern.matchAll(/\\(.)|([_%])|(.)/gs)]
    .map(([, escaped, wild, plain]) =>
      wild ? (wild === "_" ? "." : ".*") : literal(escaped ?? plain ?? ""),
    )
    .join("");
  return new RegExp(`^${source}$`, "is").test(value);
}

function from(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let update: Row | null = null;
  let inserted: Row[] | null = null;
  const run = () => {
    const rows = (state.tables[table] ??= []);
    if ((update || inserted) && state.failWrites === table)
      return { data: null, error: { message: "down" } };
    if (inserted) {
      rows.push(...inserted);
      return { data: inserted, error: null };
    }
    const found = rows.filter((row) => filters.every((f) => f(row)));
    if (update) for (const row of found) Object.assign(row, update);
    return { data: found, error: null };
  };
  const one = async () => {
    const { data, error } = run();
    if (error) return { data: null, error };
    if (data!.length > 1)
      return { data: null, error: { code: "PGRST116", message: "many rows" } };
    return { data: data![0] ? { ...data![0] } : null, error: null };
  };
  const q: any = {
    select: () => q,
    order: () => q,
    limit: () => q,
    range: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    is: (c: string, v: unknown) => (
      filters.push((r) => (r[c] ?? null) === v),
      q
    ),
    gte: (c: string, v: string) => (filters.push((r) => r[c] >= v), q),
    lte: (c: string, v: string) => (filters.push((r) => r[c] <= v), q),
    ilike: (c: string, v: string) => (
      filters.push((r) => ilike(String(r[c] ?? ""), v)),
      q
    ),
    update: (v: Row) => ((update = v), q),
    insert: (v: Row | Row[]) => (
      (inserted = [v]
        .flat()
        .map((row) => ({ id: crypto.randomUUID(), ...row }))),
      q
    ),
    upsert: (v: Row) => {
      if (state.failWrites === table) return { error: { message: "down" } };
      const rows = (state.tables[table] ??= []);
      const old = rows.find((r) => r["id"] === v["id"]);
      if (old) Object.assign(old, v);
      else rows.push({ ...v });
      return { error: null };
    },
    maybeSingle: one,
    single: one,
    then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve(run()).then(ok, bad),
  };
  return q;
}

const rolesOf = (userId: string) =>
  (state.tables["user_roles"] ?? [])
    .filter((r) => r["user_id"] === userId)
    .map((r) => r["role"] as Role);

const authResult = (name: string) => ({
  error: state.authErrors[name] ?? null,
});

const db = {
  from,
  rpc: async (fn: string, args?: Record<string, any>) => {
    state.rpcCalls.push(fn);
    state.rpcArgs.push(args ?? {});
    return { data: state.rpcResults[fn] ?? null, error: null };
  },
  auth: {
    resetPasswordForEmail: async (email: string) => {
      state.calls.push(["reset-mail", email]);
      return authResult("resetPasswordForEmail");
    },
    admin: {
      getUserById: async (id: string) => ({
        data: { user: state.signIns[id] ? { id, ...state.signIns[id] } : null },
        ...authResult("getUserById"),
      }),
      updateUserById: async (
        id: string,
        attrs: { email?: string; password?: string },
      ) => {
        state.calls.push([
          attrs.email ? "set-email" : "set-password",
          id,
          attrs.email ?? "",
        ]);
        const result = authResult(
          attrs.email ? "updateUserById" : "setPassword",
        );
        if (!result.error) Object.assign(state.signIns[id]!, attrs);
        return result;
      },
      inviteUserByEmail: async (email: string) => {
        state.calls.push(["invite-mail", email]);
        return authResult("inviteUserByEmail");
      },
    },
  },
};

mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (d: unknown) => d;
    const b: any = {
      middleware: () => b,
      validator: (v: (d: unknown) => unknown) => ((validate = v), b),
      handler:
        (h: (a: unknown) => unknown) =>
        async (args?: { data?: unknown; context: unknown }) =>
          h({ data: validate(args?.data), context: args?.context }),
    };
    return b;
  },
  createMiddleware: () => {
    const b: any = { server: () => b, client: () => b, middleware: () => b };
    return b;
  },
  useServerFn: (f: unknown) => f,
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: db,
}));

/** What the server function receives for a signed-in user, decided by the real permission matrix. */
export function caller(userId: string, aal: "aal1" | "aal2" = "aal2") {
  return {
    userId,
    claims: { aal },
    supabase: {
      from,
      rpc: async (fn: string, args: Record<string, string>) => ({
        data:
          fn === "has_role"
            ? rolesOf(args["_user_id"]!).includes(args["_role"] as Role)
            : holdsAtLeast(
                rolesOf(userId),
                args["_perm"] as PermissionKey,
                "org",
              ),
        error: null,
      }),
    },
  };
}

export const UID = {
  hr: "aaaaaaaa-0000-4000-8000-000000000001",
  hr2: "aaaaaaaa-0000-4000-8000-000000000002",
  admin: "aaaaaaaa-0000-4000-8000-000000000003",
  staff: "aaaaaaaa-0000-4000-8000-000000000004",
};
export const EMP = {
  hr: "bbbbbbbb-0000-4000-8000-000000000001",
  hr2: "bbbbbbbb-0000-4000-8000-000000000002",
  admin: "bbbbbbbb-0000-4000-8000-000000000003",
  staff: "bbbbbbbb-0000-4000-8000-000000000004",
};

/** One HR person, one Admin and one employee, each with a matching sign-in. */
export function seedPeople() {
  const people = [
    ["hr", "hr_admin"],
    ["admin", "admin"],
    ["staff", "employee"],
  ] as const;
  for (const [who, role] of people) {
    const email = `${who}@example.com`;
    (state.tables["employees"] ??= []).push({
      id: EMP[who],
      user_id: UID[who],
      name: `Test ${who}`,
      email,
      status: "active",
      active: true,
      join_date: "2026-01-01",
      exit_date: null,
      base_salary: 60000,
      offboarding_status: "active",
      is_archived: false,
      deleted_at: null,
    });
    (state.tables["user_roles"] ??= []).push({ user_id: UID[who], role });
    state.signIns[UID[who]] = { email };
  }
}
