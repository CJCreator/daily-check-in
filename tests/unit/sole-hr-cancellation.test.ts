import { describe, expect, test } from "bun:test";

import { listStandInRequests, withdraw } from "@/lib/leave-approval.server";
import { fakeDb, NOTHING_MOVED } from "./job-fakes";

/**
 * The only HR person asks to cancel approved leave; a manager step exists on the route.
 * `standIn` is the database's answer to "does this Admin stand in for them?"
 */
async function toldAboutCancellation(standIn: boolean) {
  const fake = fakeDb(
    {
      leave_requests: [
        {
          id: "req-1",
          employee_id: "emp-hr",
          date: "2026-11-10",
          status: "approved",
          chain_id: "chain-1",
        },
      ],
      employees: [
        {
          id: "emp-hr",
          user_id: "u-hr",
          team_id: "team-1",
          status: "active",
          active: true,
        },
        { id: "emp-mgr", user_id: "u-mgr", status: "active", active: true },
      ],
      manager_teams: [{ team_id: "team-1", manager_employee_id: "emp-mgr" }],
      user_roles: [
        { user_id: "u-hr", role: "hr_admin" },
        { user_id: "u-admin", role: "admin" },
        { user_id: "u-mgr", role: "manager" },
      ],
    },
    { rpc: async () => ({ data: standIn, error: null }) },
  );
  const flowFns = {
    loadStages: async () => [
      { stage_order: 1, approver_role: "manager" as const },
    ],
    callTransition: async () => ({ ...NOTHING_MOVED }),
    notifyAfterTransition: async () => true,
  };
  await withdraw(
    fake.client as never,
    flowFns as never,
    { requestId: "req-1" },
    { employeeId: "emp-hr" },
  );
  return (fake.tables["notifications"] ?? []).map((n) => n["user_id"]).sort();
}

describe("a cancellation by the only HR person", () => {
  test("the notice reaches the Admin as well as the manager", async () => {
    expect(await toldAboutCancellation(true)).toEqual(["u-admin", "u-mgr"]);
  });

  test("the Admin is not told while another HR person exists", async () => {
    expect(await toldAboutCancellation(false)).toEqual(["u-mgr"]);
  });
});

describe("before update 0171", () => {
  test("a cancellation the Admin may already decide stays on the list", async () => {
    const fake = fakeDb(
      {
        leave_requests: [
          {
            id: "req-1",
            employee_id: "emp-hr",
            code_id: "code-cl",
            date: "2026-11-10",
            status: "approved",
            request_kind: "leave",
            cancellation_requested_at: "2026-11-01T00:00:00.000Z",
          },
        ],
        work_sessions: [{ employee_id: "emp-hr", is_missing_punch: true }],
        employees: [{ id: "emp-hr", name: "Asha", user_id: "u-hr" }],
        user_roles: [{ user_id: "u-hr", role: "hr_admin" }],
        attendance_codes: [{ id: "code-cl", label: "Casual Leave" }],
      },
      {
        // Only 0167's function exists.
        rpc: async (args) =>
          "_request_id" in args
            ? { data: true, error: null }
            : { data: null, error: { code: "PGRST202", message: "missing" } },
      },
    );
    const listed = await listStandInRequests(fake.client as never, {
      employeeId: "emp-admin",
      userId: "u-admin",
      roles: ["admin"],
    });
    expect(listed.needsUpdate).toBe("0171");
    expect(listed.requests.map((r) => r.kind)).toEqual(["cancellation"]);
  });
});
