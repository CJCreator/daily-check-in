import { describe, expect, it } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";

const emp = {
  id: "00000000-0000-0000-0000-0000000000c1",
  active: true,
  offboarding_status: "active",
  last_working_day: null,
  exit_date: null,
};
const date = "2026-09-23";

function setup(slots: string[]) {
  const db = new InMemoryTestDatabase();
  const client = db.createClient();
  db.tables.leave_requests = slots.map((slot, i) => ({
    id: `lr-${i}`,
    employee_id: emp.id,
    date,
    slot,
    status: "approved",
    code_id: "code-1",
  }));
  return { db, client };
}

describe("Work Clock leave collision and one session a day", () => {
  it("matcher: half-day leave does not collide with the Work Clock, full-day does", async () => {
    const { collidingApprovedLeave } =
      await import("@/lib/approvals.functions");
    const reqs = [
      { status: "approved", slot: "first_half" },
      { status: "approved", slot: "full_day" },
      { status: "pending", slot: "full_day" },
    ];
    expect(collidingApprovedLeave(reqs, null)).toHaveLength(1);
    // Start Day (full-day punch) collides with every approved row.
    expect(collidingApprovedLeave(reqs, "full_day")).toHaveLength(2);
    expect(collidingApprovedLeave(reqs, "second_half")).toHaveLength(1);
  });

  it("check-in on a full-day approved leave is refused until confirmed", async () => {
    const { checkInWorkSessionCore } = await import("@/lib/worktime.functions");
    const { client } = setup(["full_day"]);
    await expect(
      checkInWorkSessionCore(
        client,
        emp,
        "office",
        date,
        "2026-09-23T04:00:00.000Z",
      ),
    ).rejects.toThrow("LEAVE_COLLISION");
    const { data: sessions } = await client
      .from("work_sessions")
      .select("*")
      .eq("employee_id", emp.id);
    expect(sessions ?? []).toHaveLength(0);
  });

  it("check-in on a half-day approved leave goes ahead without a collision", async () => {
    const { checkInWorkSessionCore } = await import("@/lib/worktime.functions");
    const { client } = setup(["first_half"]);
    const res: any = await checkInWorkSessionCore(
      client,
      emp,
      "office",
      date,
      "2026-09-23T04:00:00.000Z",
    );
    expect(res.ok).toBe(true);
  });

  it("confirmed collision withdraws the leave through the shared flow", async () => {
    const { resolveApprovedLeaveCollision } =
      await import("@/lib/approvals.functions");
    const { client } = setup(["full_day"]);
    const synced: string[] = [];
    const flowFns = {
      syncRequest: async (_db: any, id: string, state: string) => {
        synced.push(`${id}:${state}`);
      },
    };
    const requests = [{ id: "lr-0", status: "approved", slot: "full_day" }];
    await expect(
      resolveApprovedLeaveCollision(client, flowFns, {
        employeeId: emp.id,
        requests,
        punchSlot: null,
        confirmCancelLeave: false,
      }),
    ).rejects.toThrow("LEAVE_COLLISION");
    expect(synced).toHaveLength(0);
    await resolveApprovedLeaveCollision(client, flowFns, {
      employeeId: emp.id,
      requests,
      punchSlot: null,
      confirmCancelLeave: true,
    });
    expect(synced).toEqual(["lr-0:withdrawn"]);
  });

  it("clearing today closes the open Work Session", async () => {
    const { closeTodaysOpenSession } =
      await import("@/lib/approvals.functions");
    const { client } = setup([]);
    await client.from("work_shift_settings").insert({
      id: 1,
      start_time: "09:30:00",
      end_time: "18:30:00",
      checkin_grace_minutes: 30,
      checkout_grace_minutes: 60,
      max_daily_hours: 10,
    });
    await client.from("work_sessions").insert({
      employee_id: emp.id,
      date,
      check_in_at: "2026-09-23T04:00:00.000Z",
    });
    await closeTodaysOpenSession(client, emp.id, date);
    const { data: rows } = await client
      .from("work_sessions")
      .select("*")
      .eq("employee_id", emp.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].check_out_at).not.toBeNull();
  });
});
