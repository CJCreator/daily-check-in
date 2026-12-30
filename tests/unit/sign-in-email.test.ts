import { describe, expect, test } from "bun:test";

import {
  changeSignInEmail,
  EMAIL_IN_USE_MESSAGE,
} from "../../src/lib/onboarding.server";

function setup(
  over: {
    others?: { id: string }[];
    roles?: string[];
    authError?: { message: string; code?: string };
    undoFails?: boolean;
  } = {},
) {
  const calls: unknown[] = [];
  let updates = 0;
  const chain = (data: unknown) => {
    const q: any = {
      select: () => q,
      ilike: (_c: string, v: string) => (calls.push(["ilike", v]), q),
      neq: () => q,
      limit: () => q,
      eq: () => q,
      then: (ok: (v: unknown) => unknown) => ok({ data, error: null }),
    };
    return q;
  };
  const db = {
    from: (table: string) =>
      chain(
        table === "employees"
          ? (over.others ?? [])
          : (over.roles ?? ["employee"]).map((role) => ({ role })),
      ),
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: unknown) => {
          updates += 1;
          calls.push(["auth", id, attrs]);
          if (over.authError) return { error: over.authError };
          if (over.undoFails && updates === 2)
            return { error: { message: "down" } };
          return { error: null };
        },
        inviteUserByEmail: async (email: string) => (
          calls.push(["invite", email]),
          { error: null }
        ),
      },
    },
  };
  return { db, calls };
}

const person = (status: string) => ({
  id: "e1",
  name: "Test Person",
  email: "old@example.com",
  user_id: "u1",
  status,
});
const allow = {
  requireRoleChangePermission: async () => {},
  requireTwoStep: async () => {},
};
const run = (
  s: ReturnType<typeof setup>,
  status: string,
  write: () => Promise<void> = async () => {
    s.calls.push("record");
  },
  checks = allow,
) =>
  changeSignInEmail(
    s.db,
    { employee: person(status), newEmail: "new_name@example.com" },
    checks,
    write,
  );

describe("item 47: a corrected email changes sign-in too", () => {
  test("active person: sign-in is changed and confirmed, then the record", async () => {
    const s = setup();
    await expect(run(s, "active")).resolves.toEqual({ invite: "none" });
    expect(s.calls).toEqual([
      ["ilike", "new\\_name@example.com"],
      ["auth", "u1", { email: "new_name@example.com", email_confirm: true }],
      "record",
    ]);
  });

  test("pending invite: the invitation goes to the new address", async () => {
    const s = setup();
    await expect(run(s, "pending")).resolves.toEqual({ invite: "sent" });
    expect(s.calls.slice(1)).toEqual([
      ["auth", "u1", { email: "new_name@example.com" }],
      "record",
      ["invite", "new_name@example.com"],
    ]);
  });

  test("an address someone else uses is refused before anything changes", async () => {
    const s = setup({ others: [{ id: "e2" }] });
    await expect(run(s, "active")).rejects.toThrow(EMAIL_IN_USE_MESSAGE);
    expect(s.calls).toHaveLength(1);
  });

  test("if sign-in refuses the address, the record is left alone", async () => {
    const s = setup({
      authError: { message: "no", code: "email_exists" },
    });
    await expect(run(s, "active")).rejects.toThrow();
    expect(s.calls).not.toContain("record");
  });

  test("if the record fails, sign-in is put back and the user is told", async () => {
    const s = setup();
    await expect(
      run(s, "active", async () => {
        throw new Error("Could not update employee details.");
      }),
    ).rejects.toThrow("still old@example.com");
    expect(s.calls.at(-1)).toEqual([
      "auth",
      "u1",
      { email: "old@example.com", email_confirm: true },
    ]);
  });

  test("an Admin's sign-in needs the role-change permission", async () => {
    const s = setup({ roles: ["employee", "admin"] });
    await expect(
      run(s, "active", undefined, {
        ...allow,
        requireRoleChangePermission: async () => {
          throw new Error("Only people who can assign roles.");
        },
      }),
    ).rejects.toThrow("assign roles");
    expect(s.calls).toHaveLength(1);
  });
});
