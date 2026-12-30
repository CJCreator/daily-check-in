import { beforeEach, describe, expect, test } from "bun:test";

import { caller, EMP, reset, seedPeople, state, UID } from "./harness";

const { addEmployeeRole, removeEmployeeRole, setEmployeeRole } =
  (await import("../../../src/lib/employee.functions")) as any;
const { changeEmployeeRole, getAccessContext } =
  (await import("../../../src/lib/access.functions")) as any;

const REFUSED = "Only an Admin can give or remove the Admin role.";
const reason = "Access review";

beforeEach(() => {
  reset();
  seedPeople();
  state.rpcResults["revoke_role_guarded"] = true;
  // Everyone holds Employee as well.
  state.tables["user_roles"]!.push({ user_id: UID.admin, role: "employee" });
});

const rolesOf = (userId: string) =>
  state.tables["user_roles"]!.filter((r) => r["user_id"] === userId).map(
    (r) => r["role"],
  );
const revokes = () =>
  state.rpcCalls.filter((c) => c === "revoke_role_guarded").length;
const adminRecord = () =>
  state.tables["employees"]!.find((r) => r["user_id"] === UID.admin)!;

type Change = { userId: string; role: string; action: "grant" | "revoke" };

/** Every server function the screens use to change one role. */
const paths: [string, (c: Change, context: unknown) => Promise<unknown>][] = [
  [
    "Roles & access",
    ({ userId, role, action }, context) => {
      const who = userId === UID.admin ? EMP.admin : EMP.staff;
      return changeEmployeeRole({
        data: { employeeId: who, role, action, reason },
        context,
      });
    },
  ],
  [
    "employee edit dialog",
    ({ action, userId, role }, context) =>
      (action === "grant" ? addEmployeeRole : removeEmployeeRole)({
        data: { userId, role, reason },
        context,
      }),
  ],
];

const giveAdmin = {
  userId: UID.staff,
  role: "admin",
  action: "grant",
} as const;
const takeAdmin = {
  userId: UID.admin,
  role: "admin",
  action: "revoke",
} as const;

for (const [name, change] of paths)
  describe(name, () => {
    test("HR cannot give or remove the Admin role", async () => {
      await expect(change(giveAdmin, caller(UID.hr))).rejects.toThrow(REFUSED);
      await expect(change(takeAdmin, caller(UID.hr))).rejects.toThrow(REFUSED);
      expect(rolesOf(UID.staff)).toEqual(["employee"]);
      expect(revokes()).toBe(0);
    });

    test("an Admin gives and removes it", async () => {
      await change(giveAdmin, caller(UID.admin));
      expect(rolesOf(UID.staff)).toContain("admin");
      await change({ ...giveAdmin, action: "revoke" }, caller(UID.admin));
      expect(revokes()).toBe(1);
    });

    test("HR still gives and removes HR, Manager and Team Lead", async () => {
      for (const role of ["hr_admin", "manager", "team_lead"])
        await change({ ...giveAdmin, role }, caller(UID.hr));
      expect(rolesOf(UID.staff)).toEqual([
        "employee",
        "hr_admin",
        "manager",
        "team_lead",
      ]);
      await change(
        { ...giveAdmin, role: "manager", action: "revoke" },
        caller(UID.hr),
      );
      expect(revokes()).toBe(1);
    });
  });

test.each([
  ["inactive", { active: false }],
  ["archived", { is_archived: true }],
  ["deleted", { deleted_at: "2026-12-01" }],
  ["settled", { offboarding_status: "settled_and_archived" }],
  ["former", { offboarding_status: "alumni" }],
])(
  "an %s Admin who also has HR access does not count",
  async (_n, standing) => {
    state.tables["user_roles"]!.push({ user_id: UID.admin, role: "hr_admin" });
    Object.assign(adminRecord(), standing);
    await expect(
      addEmployeeRole({
        data: { userId: UID.staff, role: "admin", reason },
        context: caller(UID.admin),
      }),
    ).rejects.toThrow(REFUSED);
    expect(rolesOf(UID.staff)).toEqual(["employee"]);
  },
);

test("an Admin account with no employee record still counts", async () => {
  state.tables["employees"] = state.tables["employees"]!.filter(
    (r) => r["user_id"] !== UID.admin,
  );
  await addEmployeeRole({
    data: { userId: UID.staff, role: "admin", reason },
    context: caller(UID.admin),
  });
  expect(rolesOf(UID.staff)).toContain("admin");
});

test("a failed Admin check refuses the change", async () => {
  const context = caller(UID.admin);
  const rpc = context.supabase.rpc;
  context.supabase.rpc = async (fn, args) =>
    fn === "has_role"
      ? ({ data: null, error: { message: "down" } } as any)
      : rpc(fn, args);
  await expect(
    addEmployeeRole({
      data: { userId: UID.staff, role: "admin", reason },
      context,
    }),
  ).rejects.toThrow("Could not check your role.");
  expect(rolesOf(UID.staff)).toEqual(["employee"]);
});

test("setting one role changes nothing when HR would have to remove Admin", async () => {
  await expect(
    setEmployeeRole({
      data: { userId: UID.admin, role: "manager", reason },
      context: caller(UID.hr),
    }),
  ).rejects.toThrow(REFUSED);
  expect(rolesOf(UID.admin)).toEqual(["admin", "employee"]);
  expect(revokes()).toBe(0);
});

test("the screen is told whether the signed-in person is an Admin", async () => {
  const hr = await getAccessContext({ context: caller(UID.hr) });
  const boss = await getAccessContext({ context: caller(UID.admin) });
  expect([hr.isAdmin, boss.isAdmin]).toEqual([false, true]);
});
