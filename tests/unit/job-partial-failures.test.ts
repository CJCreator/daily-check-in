/**
 * One failing record in a job must not stop the rest, and a notice that fails after its change is
 * saved must not be lost: the next run either sends it once or the job reports the failure.
 */
import { describe, expect, it } from "bun:test";

import { sweepApprovalTimeouts } from "../../src/lib/chain-flow.server";
import { sendDocumentExpiryReminders } from "../../src/lib/documents-expiry.server";
import { advanceNoticePeriodEmployees } from "../../src/lib/offboarding.server";
import { sendProbationReviewReminders } from "../../src/lib/onboarding-checklist.server";
import { sweepWorkSessions } from "../../src/lib/worktime.server";
import { failReads, fakeDb, type Row } from "./job-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */

const LONG_AGO = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();

describe("a notice that fails after the chain moves is sent once, on the next run", () => {
  const seed = (): Record<string, Row[]> => ({
    employees: [
      {
        id: "emp-req",
        user_id: "user-req",
        team_id: null,
        status: "active",
        active: true,
      },
    ],
    manager_teams: [],
    teams: [],
    user_roles: [
      { user_id: "user-hr", role: "hr_admin" },
      { user_id: "user-admin", role: "admin" },
    ],
    approval_chain_stages: [
      {
        id: "s1",
        chain_id: "chain-1",
        stage_order: 1,
        approver_role: "manager",
        timeout_days: 2,
      },
      {
        id: "s2",
        chain_id: "chain-1",
        stage_order: 2,
        approver_role: "hr_admin",
        timeout_days: null,
      },
    ],
    leave_requests: [
      {
        id: "req-1",
        employee_id: "emp-req",
        date: "2026-11-02",
        code_id: "code-1",
        chain_id: "chain-1",
        current_stage: 2,
        stage_entered_at: LONG_AGO,
        request_kind: null,
        status: "pending",
      },
    ],
    leave_request_events: [],
    notifications: [],
    audit_logs: [],
  });

  it("the escalation claim is released when its notice fails, so the second run sends exactly one notice", async () => {
    const first = fakeDb(seed(), { failInsert: ["notifications"] });
    await expect(sweepApprovalTimeouts(first.client)).rejects.toThrow("1 of 1");
    expect(
      first.tables.leave_request_events!.filter(
        (e) => e.action === "escalated_to_admin",
      ),
    ).toHaveLength(0);

    const second = fakeDb(first.tables);
    await sweepApprovalTimeouts(second.client);

    const sent = second.tables.notifications!.filter(
      (n) => n.type === "approval_escalated",
    );
    expect(sent.map((n) => n.user_id).sort()).toEqual([
      "user-admin",
      "user-hr",
    ]);
    expect(
      second.tables.leave_request_events!.filter(
        (e) => e.action === "escalated_to_admin",
      ),
    ).toHaveLength(1);
  });
});

describe("a failed reminder does not stop the other reminders", () => {
  it("document expiry: a failed notice for one document still sends the others, then the job fails", async () => {
    const docs = ["d1", "d2", "d3"].map((id) => ({
      id,
      title: "Passport",
      expires_on: "2026-11-29",
      employee: { id: `e-${id}`, name: id, user_id: `user-${id}` },
    }));
    const claims = new Set<string>();
    const sent: string[] = [];
    const db: any = {
      from(table: string) {
        if (table === "employee_documents") {
          const q: any = {
            select: () => q,
            is: () => q,
            not: () => q,
            gte: () => q,
            lte: () => Promise.resolve({ data: docs, error: null }),
          };
          return q;
        }
        return {
          upsert: (row: any) => ({
            select: () => {
              const key = `${row.document_id}|${row.window_days}|${row.expires_on}`;
              if (claims.has(key))
                return Promise.resolve({ data: [], error: null });
              claims.add(key);
              return Promise.resolve({
                data: [{ document_id: row.document_id }],
                error: null,
              });
            },
          }),
          delete: () => ({
            eq: (_c: string, v: string) => ({
              eq: () => ({
                eq: (_c3: string, date: string) => {
                  claims.delete(`${v}|30|${date}`);
                  return Promise.resolve({ error: null });
                },
              }),
            }),
          }),
        };
      },
    };
    const deps: any = {
      notify: async (
        _db: unknown,
        rows: { userId: string | null; entityId: string; message: string }[],
      ) => {
        if (rows[0]!.entityId === "d1") return false;
        sent.push(rows[0]!.entityId);
        return true;
      },
      userIdsWithOrgPermission: async () => [],
    };

    await expect(
      sendDocumentExpiryReminders(db, "2026-10-30", deps),
    ).rejects.toThrow();
    expect(sent).toEqual(["d2", "d3"]);
    expect(claims.has("d1|30|2026-11-29")).toBe(false);
    expect(claims.has("d2|30|2026-11-29")).toBe(true);
  });

  it("probation review: a failed notice for one person still sends the others, then the job fails", async () => {
    const people = ["e1", "e2", "e3"].map((id) => ({
      id,
      name: id,
      user_id: `user-${id}`,
      team_id: null,
      reporting_manager_id: null,
      probation_status: "on_probation",
      active: true,
      probation_end_date: "2026-11-02",
    }));
    const base = fakeDb({
      employees: people,
      onboarding_settings: [
        { id: true, probation_months: 3, review_reminder_days: 7 },
      ],
      teams: [],
      manager_teams: [],
    });
    const claims = new Set<string>();
    const db: any = {
      from(table: string) {
        if (table !== "probation_review_notices")
          return base.client.from(table);
        return {
          upsert: (row: any) => ({
            select: () => {
              const key = `${row.employee_id}|${row.window_days}|${row.probation_end_date}`;
              if (claims.has(key))
                return Promise.resolve({ data: [], error: null });
              claims.add(key);
              return Promise.resolve({
                data: [{ employee_id: row.employee_id }],
                error: null,
              });
            },
          }),
          delete: () => ({
            eq: (_c: string, v: string) => ({
              eq: () => ({
                eq: (_c3: string, date: string) => {
                  claims.delete(`${v}|7|${date}`);
                  return Promise.resolve({ error: null });
                },
              }),
            }),
          }),
        };
      },
    };
    const sent: string[] = [];
    const deps: any = {
      notify: async (_db: unknown, rows: { entityId: string }[]) => {
        if (rows[0]!.entityId === "e1") return false;
        sent.push(rows[0]!.entityId);
        return true;
      },
      userIdsWithOrgPermission: async () => ["hr-user"],
    };

    await expect(
      sendProbationReviewReminders(db, "2026-10-26", deps),
    ).rejects.toThrow();
    expect(sent).toEqual(["e2", "e3"]);
    expect(claims.has("e1|7|2026-11-02")).toBe(false);
  });
});

describe("a failed offboarding notice or move is reported after the rest are done", () => {
  it("HR is told about everyone moved; a lost notice fails the job", async () => {
    const { client, tables } = fakeDb(
      {
        employees: [
          {
            id: "e1",
            name: "Asha",
            offboarding_status: "notice_period",
            last_working_day: "2026-10-01",
          },
          {
            id: "e2",
            name: "Ben",
            offboarding_status: "notice_period",
            last_working_day: "2026-10-01",
          },
        ],
        user_roles: [{ user_id: "hr-1", role: "hr_admin" }],
        notifications: [],
        audit_logs: [],
      },
      { failInsert: ["notifications"] },
    );
    await expect(
      advanceNoticePeriodEmployees(client, "2026-10-15"),
    ).rejects.toThrow();
    expect(
      tables.employees!.every(
        (e) => e.offboarding_status === "clearance_pending",
      ),
    ).toBe(true);
  });

  it("one person who cannot be moved does not stop the others", async () => {
    const { client, tables } = fakeDb(
      {
        employees: [
          {
            id: "e1",
            name: "Asha",
            offboarding_status: "notice_period",
            last_working_day: "2026-10-01",
          },
          {
            id: "e2",
            name: "Ben",
            offboarding_status: "notice_period",
            last_working_day: "2026-10-01",
          },
        ],
        user_roles: [],
        notifications: [],
        audit_logs: [],
      },
      { failUpdate: (table, row) => table === "employees" && row.id === "e1" },
    );
    await expect(
      advanceNoticePeriodEmployees(client, "2026-10-15"),
    ).rejects.toThrow("1 of 2");
    expect(
      tables.employees!.find((e) => e.id === "e2")!.offboarding_status,
    ).toBe("clearance_pending");
  });
});

describe("a work session that is closed but whose notice cannot be sent is reported", () => {
  const NOW = new Date("2026-11-03T12:00:00Z");
  const seed = (): Record<string, Row[]> => ({
    work_shift_settings: [{ id: 1 }],
    employees: [
      {
        id: "emp-a",
        name: "Asha",
        user_id: "user-a",
        team_id: "team-1",
        status: "active",
        active: true,
      },
      {
        id: "emp-b",
        name: "Ben",
        user_id: "user-b",
        team_id: null,
        status: "active",
        active: true,
      },
    ],
    work_sessions: [
      {
        id: "s-1",
        employee_id: "emp-a",
        date: "2026-11-01",
        check_in_at: "2026-11-01T03:30:00.000Z",
        check_out_at: null,
      },
      {
        id: "s-2",
        employee_id: "emp-b",
        date: "2026-11-02",
        check_in_at: "2026-11-02T03:30:00.000Z",
        check_out_at: null,
      },
    ],
    work_breaks: [],
    company_holidays: [],
    notifications: [],
    audit_logs: [],
  });

  it("a notice that cannot be saved fails the sweep after the sessions are closed", async () => {
    const { client, tables } = fakeDb(seed(), {
      failInsert: ["notifications"],
    });
    await expect(sweepWorkSessions(client, NOW)).rejects.toThrow();
    expect(tables.work_sessions!.every((s) => s.check_out_at !== null)).toBe(
      true,
    );
  });

  it("a failed manager lookup fails the sweep, and the employee's own notice still goes out", async () => {
    const { client, tables } = fakeDb(seed());
    await expect(
      sweepWorkSessions(failReads(client, "manager_teams"), NOW),
    ).rejects.toThrow();
    expect(tables.work_sessions!.every((s) => s.check_out_at !== null)).toBe(
      true,
    );
    expect(tables.notifications!.some((n) => n.user_id === "user-a")).toBe(
      true,
    );
  });
});
