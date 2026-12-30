import { describe, expect, test } from "bun:test";

import { decide, listStandInRequests } from "@/lib/leave-approval.server";
import { canReachPath } from "@/lib/nav";
import type { Role } from "@/lib/roles";
import { fakeDb, NOTHING_MOVED } from "./job-fakes";

const request = {
  id: "req-1",
  employee_id: "emp-hr",
  code_id: "code-cl",
  date: "2026-11-10",
  slot: "full_day",
  status: "pending",
  request_kind: "leave",
  chain_id: null,
  current_stage: 1,
  note: null,
  cancellation_requested_at: null,
};

const admin = {
  employeeId: "emp-admin",
  userId: "u-admin",
  roles: ["admin"] as Role[],
};

function db(rpc: (args: Record<string, unknown>) => unknown) {
  return fakeDb(
    {
      leave_requests: [{ ...request }],
      user_roles: [{ user_id: "u-hr", role: "hr_admin" }],
      employees: [{ id: "emp-hr", name: "Asha", user_id: "u-hr" }],
      attendance_codes: [{ id: "code-cl", label: "Casual Leave" }],
    },
    { rpc: async (args) => rpc(args) as never },
  );
}

const transitions: string[] = [];
const flowFns = {
  loadStages: async () => [],
  callTransition: async (_c: unknown, id: string) => {
    transitions.push(id);
    return { ...NOTHING_MOVED, status: "rejected" };
  },
  notifyAfterTransition: async () => true,
};
const reject = { requestId: "req-1", action: "reject" as const, comment: "no" };

describe("an Admin deciding the only HR person's leave", () => {
  test("the Admin can open Approvals", () => {
    expect(canReachPath(["admin"], "/approvals")).toBe(true);
    expect(canReachPath(["employee"], "/approvals")).toBe(false);
  });

  test("goes through when the database says the Admin may", async () => {
    const fake = db(() => ({ data: true, error: null }));
    await decide(fake.client, flowFns, reject, admin);
    expect(transitions).toContain("req-1");
  });

  test("is refused when another HR person exists", async () => {
    const fake = db(() => ({ data: false, error: null }));
    await expect(decide(fake.client, flowFns, reject, admin)).rejects.toThrow(
      "no approval chain",
    );
  });

  test("asks for update 0167 before it is applied", async () => {
    const fake = db(() => ({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    }));
    await expect(decide(fake.client, flowFns, reject, admin)).rejects.toThrow(
      "update 0167",
    );
    expect(await listStandInRequests(fake.client, admin)).toEqual({
      needsUpdate: "0167",
      requests: [],
    });
  });

  test("the list holds only what the Admin may decide", async () => {
    const yes = db(() => ({ data: true, error: null }));
    const listed = await listStandInRequests(yes.client, admin);
    expect(listed.requests.map((r) => [r.id, r.employeeName])).toEqual([
      ["req-1", "Asha"],
    ]);
    const no = db(() => ({ data: false, error: null }));
    expect((await listStandInRequests(no.client, admin)).requests).toEqual([]);
  });

  test("an employee gets an empty list", async () => {
    const fake = db(() => ({ data: true, error: null }));
    const listed = await listStandInRequests(fake.client, {
      ...admin,
      roles: ["employee"],
    });
    expect(listed.requests).toEqual([]);
  });
});
