import { describe, expect, mock, test } from "bun:test";

import { listStandInRequests } from "@/lib/leave-approval.server";
import type { Role } from "@/lib/roles";
import { fakeDb, type Row } from "./job-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => currentAdmin[p] }),
}));

const worktime = await import("@/lib/worktime.server");
const { notifyCorrectionSubmitted, escalationRecipients } =
  await import("@/lib/chain-flow.server");

const MISSING = {
  data: null,
  error: { code: "PGRST202", message: "Could not find the function" },
};
type Says = boolean | "missing";

/** The database's answer to "does this Admin stand in for this person?" */
function db(says: Says, extra: Record<string, Row[]> = {}) {
  return fakeDb(
    {
      employees: [
        {
          id: "emp-hr",
          name: "Asha",
          user_id: "u-hr",
          status: "active",
          active: true,
        },
        {
          id: "emp-admin",
          name: "Ravi",
          user_id: "u-admin",
          status: "active",
          active: true,
        },
      ],
      user_roles: [
        { user_id: "u-hr", role: "hr_admin" },
        { user_id: "u-admin", role: "admin" },
      ],
      work_sessions: [
        {
          id: "ws-1",
          employee_id: "emp-hr",
          date: "2026-11-10",
          check_in_at: "2026-11-10T04:00:00.000Z",
          check_out_at: "2026-11-10T12:30:00.000Z",
          is_missing_punch: true,
        },
      ],
      attendance_codes: [
        {
          id: "c-abs",
          short_code: "ABS",
          label: "Absent",
          payroll_treatment: "unpaid",
        },
      ],
      ...extra,
    },
    {
      rpc: async () =>
        says === "missing" ? MISSING : { data: says, error: null },
    },
  );
}

/** The signed-in Admin: no attendance.correct of their own. */
const context = {
  userId: "u-admin",
  supabase: {
    from: (t: string) => db(false).client.from(t),
    rpc: async (name: string, args: Row) => ({
      data: name === "has_org_permission" && args["_perm"] === "roles.assign",
      error: null,
    }),
  } as any,
};
const absent = {
  sessionId: "ws-1",
  outcome: "absent" as const,
  checkInTime: null,
  checkOutTime: null,
  note: null,
};
const admin = {
  employeeId: "emp-admin",
  userId: "u-admin",
  roles: ["admin"] as Role[],
};

describe("the only HR person's missed check-out", () => {
  test("the Admin sees it", async () => {
    currentAdmin = db(true).client;
    const { items } = await worktime.listUnconfirmedDaysCore(context);
    expect(items.map((i) => i.employeeName)).toEqual(["Asha"]);
  });

  test("the Admin does not see it while another HR person exists", async () => {
    currentAdmin = db(false).client;
    expect((await worktime.listUnconfirmedDaysCore(context)).items).toEqual([]);
  });

  test("the Admin confirms it, with an audit entry saying so", async () => {
    const fake = db(true);
    currentAdmin = fake.client;
    await worktime.confirmUnconfirmedDayCore(absent, context);
    expect(fake.tables["work_sessions"]![0]!["is_missing_punch"]).toBe(false);
    const [audit] = fake.tables["audit_logs"]!;
    expect(audit!["action"]).toBe("unconfirmed_day_confirmed");
    expect(audit!["actor_user_id"]).toBe("u-admin");
    expect(audit!["metadata"].adminStandIn).toBe(true);
  });

  test("is refused when the database says no, and nothing changes", async () => {
    const fake = db(false);
    currentAdmin = fake.client;
    await expect(
      worktime.confirmUnconfirmedDayCore(absent, context),
    ).rejects.toThrow("whose attendance you manage");
    expect(fake.tables["work_sessions"]![0]!["is_missing_punch"]).toBe(true);
  });

  test("asks for update 0171 before it is applied", async () => {
    currentAdmin = db("missing").client;
    await expect(
      worktime.confirmUnconfirmedDayCore(absent, context),
    ).rejects.toThrow("update 0171");
    expect((await listStandInRequests(currentAdmin, admin)).needsUpdate).toBe(
      "0171",
    );
  });

  test("the automatic check-out tells the Admin", async () => {
    const fake = db(true, {
      work_sessions: [
        {
          id: "ws-2",
          employee_id: "emp-hr",
          date: "2026-11-10",
          check_in_at: "2026-11-10T04:00:00.000Z",
          check_out_at: null,
        },
      ],
    });
    await worktime.sweepWorkSessions(
      fake.client as never,
      new Date("2026-11-12T00:00:00.000Z"),
    );
    const told = (fake.tables["notifications"] ?? []).map((n) => n["user_id"]);
    expect(told).toContain("u-admin");
  });
});

describe("a leave request with nobody left to approve it", () => {
  test("its notice reaches the Admin when no HR user is left", async () => {
    const fake = db(true);
    const ids = await escalationRecipients(
      fake.client as never,
      { employeeId: "emp-hr", userId: "u-hr" },
      false,
    );
    expect(ids).toEqual(["u-admin"]);
  });
});

describe("the only HR person's correction request", () => {
  const correction = {
    id: "req-1",
    employee_id: "emp-hr",
    code_id: "c-abs",
    date: "2026-11-10",
    slot: "full_day",
    status: "pending",
    request_kind: "regularization",
    chain_id: null,
    current_stage: 1,
    note: "forgot",
    cancellation_requested_at: null,
  };

  test("is on the Admin's list", async () => {
    const fake = db(true, { leave_requests: [correction], work_sessions: [] });
    const listed = await listStandInRequests(fake.client, admin);
    expect(listed.requests.map((r) => [r.id, r.kind])).toEqual([
      ["req-1", "correction"],
    ]);
  });

  test("its notice reaches the Admin", async () => {
    const fake = db(true, { leave_requests: [correction] });
    await notifyCorrectionSubmitted(fake.client as never, {
      requestId: "req-1",
      employeeId: "emp-hr",
      employeeUserId: "u-hr",
      date: "2026-11-10",
      employeeName: "Asha",
    });
    expect(fake.tables["notifications"]!.map((n) => n["user_id"])).toEqual([
      "u-admin",
    ]);
  });
});
