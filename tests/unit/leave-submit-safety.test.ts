import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  submitLeaveRequestRangeCore,
  insertWfhPunchRequest,
  undoWfhPunchRequest,
} from "@/lib/approvals.functions";

type Client = ReturnType<InMemoryTestDatabase["createSupabaseClient"]>;

// Future dates, so the past-dated rules do not apply.
const START = "2027-03-10";
const END = "2027-03-11";

describe("Leave submit and WFH punch: no lost requests, no orphan rows", () => {
  let db: InMemoryTestDatabase;
  let client: Client;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        status: "active",
        team_id: TEST_IDS.teams.withLead,
        location_id: null,
        join_date: null,
        last_working_day: null,
        exit_date: null,
        offboarding_status: null,
      },
      {
        id: TEST_IDS.employees.hrAdmin,
        user_id: TEST_IDS.users.hrAdmin,
        name: "HR Admin",
        active: true,
        status: "active",
        team_id: null,
      },
    ];
    db.tables.user_roles = [
      { user_id: TEST_IDS.users.employee, role: "employee" },
      { user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
    ];
    db.tables.attendance_codes = [
      {
        id: "code-cl",
        short_code: "CL",
        label: "Casual Leave",
        requires_approval: true,
        self_punchable: false,
        archived: false,
        is_leave: true,
      },
    ];
    db.tables.leave_requests = [];
    db.tables.leave_request_events = [];
    db.tables.attendance_entries = [];
    db.tables.notifications = [];
    // One stage, owned by HR, so the submit path has someone to notify.
    db.tables.approval_chains = [
      { id: "chain-hr", code_id: "code-cl", team_id: null },
    ];
    db.tables.approval_chain_stages = [
      {
        id: "stage-hr",
        chain_id: "chain-hr",
        stage_order: 1,
        approver_role: "hr_admin",
        timeout_days: null,
      },
    ];
  });

  it("a failed notification keeps the saved leave request", async () => {
    let notificationAttempts = 0;
    const flakyClient = Object.create(client) as Client;
    flakyClient.from = (table: string) => {
      if (table === "notifications") {
        notificationAttempts += 1;
        throw new Error("notification store unavailable");
      }
      return client.from(table);
    };

    const result = await submitLeaveRequestRangeCore({
      startDate: START,
      endDate: END,
      codeId: "code-cl",
      note: "Family event",
      context: {
        supabase: flakyClient as unknown as Client,
        userId: TEST_IDS.users.employee,
      },
    });

    expect(notificationAttempts).toBeGreaterThan(0);
    expect(result.ok).toBe(true);
    expect(result.count).toBe(2);
    expect(db.tables.leave_requests.length).toBe(2);
  });

  it("a normal leave submit sets the approval route fields", async () => {
    const result = await submitLeaveRequestRangeCore({
      startDate: START,
      endDate: END,
      codeId: "code-cl",
      note: "Family event",
      context: { supabase: client, userId: TEST_IDS.users.employee },
    });

    expect(result.count).toBe(2);
    for (const row of db.tables.leave_requests) {
      expect(row.chain_id).toBe("chain-hr");
      expect(row.current_stage).toBe(1);
      expect(row.stage_entered_at).toBeTruthy();
    }
  });

  it("a WFH punch that needs approval gets the approval route fields", async () => {
    const id = await insertWfhPunchRequest(
      client as unknown as Parameters<typeof insertWfhPunchRequest>[0],
      await import("@/lib/chain-flow.server"),
      {
        employeeId: TEST_IDS.employees.employee,
        teamId: TEST_IDS.teams.withLead,
        codeId: "code-cl",
        date: START,
        slot: "full_day",
        attendance: {
          employee_id: TEST_IDS.employees.employee,
          date: START,
          code_id: "code-cl",
          slot: "full_day",
          note: "WFH pending approval",
          approval_state: "applied",
        },
      },
    );

    const row = db.tables.leave_requests.find((r) => r.id === id);
    expect(row).toBeTruthy();
    expect(row!.chain_id).toBe("chain-hr");
    expect(row!.current_stage).toBe(1);
    expect(row!.visible_status).toBe("applied");
    expect(row!.stage_entered_at).toBeTruthy();
    const entry = db.tables.attendance_entries.find(
      (e) => e.leave_request_id === id,
    );
    expect(entry).toBeTruthy();
  });

  it("undoing a WFH punch removes its leave request and attendance entry", async () => {
    const id = await insertWfhPunchRequest(
      client as unknown as Parameters<typeof insertWfhPunchRequest>[0],
      await import("@/lib/chain-flow.server"),
      {
        employeeId: TEST_IDS.employees.employee,
        teamId: TEST_IDS.teams.withLead,
        codeId: "code-cl",
        date: START,
        slot: "full_day",
        attendance: {
          employee_id: TEST_IDS.employees.employee,
          date: START,
          code_id: "code-cl",
          slot: "full_day",
          note: "WFH pending approval",
          approval_state: "applied",
        },
      },
    );

    await undoWfhPunchRequest(
      client as unknown as Parameters<typeof undoWfhPunchRequest>[0],
      id,
    );

    expect(db.tables.leave_requests.find((r) => r.id === id)).toBeUndefined();
    expect(
      db.tables.attendance_entries.find((e) => e.leave_request_id === id),
    ).toBeUndefined();
  });

  it("a WFH punch with no approval route is still saved, without a route", async () => {
    db.tables.approval_chains = [];
    db.tables.approval_chain_stages = [];

    const id = await insertWfhPunchRequest(
      client as unknown as Parameters<typeof insertWfhPunchRequest>[0],
      await import("@/lib/chain-flow.server"),
      {
        employeeId: TEST_IDS.employees.employee,
        teamId: TEST_IDS.teams.withLead,
        codeId: "code-cl",
        date: START,
        slot: "full_day",
        attendance: {
          employee_id: TEST_IDS.employees.employee,
          date: START,
          code_id: "code-cl",
          slot: "full_day",
          note: "WFH pending approval",
          approval_state: "applied",
        },
      },
    );

    const row = db.tables.leave_requests.find((r) => r.id === id);
    expect(row).toBeTruthy();
    expect(row!.chain_id).toBeNull();
    expect(row!.current_stage ?? null).toBeNull();
  });

  it("a WFH punch whose attendance write fails removes its leave request", async () => {
    const failingClient = Object.create(client) as Client;
    failingClient.from = (table: string) => {
      if (table === "attendance_entries") {
        return {
          upsert: async () => ({
            error: { message: "forced attendance failure", code: "XX000" },
          }),
        } as unknown as ReturnType<Client["from"]>;
      }
      return client.from(table);
    };

    await expect(
      insertWfhPunchRequest(
        failingClient as unknown as Parameters<typeof insertWfhPunchRequest>[0],
        await import("@/lib/chain-flow.server"),
        {
          employeeId: TEST_IDS.employees.employee,
          teamId: TEST_IDS.teams.withLead,
          codeId: "code-cl",
          date: START,
          slot: "full_day",
          attendance: {
            employee_id: TEST_IDS.employees.employee,
            date: START,
            code_id: "code-cl",
            slot: "full_day",
            note: "WFH pending approval",
            approval_state: "applied",
          },
        },
      ),
    ).rejects.toThrow();

    expect(db.tables.leave_requests.length).toBe(0);
  });
});
