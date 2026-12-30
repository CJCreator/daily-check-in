/**
 * A failed database read must stop the step that needs it, never look like "no rows". Each case
 * makes one table's reads return { error } and checks the core rejects with its own message
 * before it writes anything. The no-error case at the end checks that "no rows" still works.
 */
import { describe, expect, it } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  checkInWorkSessionCore,
  checkOutWorkSessionCore,
  endWorkBreakCore,
  startWorkBreakCore,
} from "../../src/lib/worktime.functions";
import {
  archiveEmployeeDocument,
  userIdsWithOrgPermission,
} from "../../src/lib/documents.server";
import { createPendingAccount } from "../../src/lib/onboarding.server";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Every call on `table` (read or write) resolves { data: null, error }; other tables work. */
function failing(client: any, table: string): any {
  const bad: any = new Proxy(function () {}, {
    get: (_t, p) =>
      p === "then"
        ? (ok: (v: unknown) => unknown) =>
            ok({ data: null, count: null, error: { message: "boom" } })
        : () => bad,
  });
  return new Proxy(client, {
    get: (t, p) =>
      p === "from" ? (n: string) => (n === table ? bad : t.from(n)) : t[p],
  });
}

const TODAY = "2026-03-10";
const EMPLOYEE = {
  id: "e1",
  active: true,
  offboarding_status: null,
  join_date: "2020-01-01",
  last_working_day: null,
  exit_date: null,
};

/** An employee with a session still open since today's check-in. */
function seedOpenSession(db: InMemoryTestDatabase) {
  db.tables.work_sessions = [
    {
      id: "s1",
      employee_id: "e1",
      date: TODAY,
      check_in_at: `${TODAY}T03:30:00.000Z`,
      check_out_at: null,
      break_minutes: 0,
      worked_minutes: null,
    },
  ];
}

describe("check-in: a failed read stops before anything is written", () => {
  it("rejects when work_sessions fails and writes no session", async () => {
    const db = new InMemoryTestDatabase();
    await expect(
      checkInWorkSessionCore(
        failing(db.createClient(), "work_sessions"),
        EMPLOYEE,
        "office",
        TODAY,
        `${TODAY}T03:30:00.000Z`,
      ),
    ).rejects.toThrow("Could not load work sessions.");
    expect(db.tables.work_sessions ?? []).toEqual([]);
  });

  it("rejects when attendance_entries fails and does not punch or create a session", async () => {
    const db = new InMemoryTestDatabase();
    await expect(
      checkInWorkSessionCore(
        failing(db.createClient(), "attendance_entries"),
        EMPLOYEE,
        "office",
        TODAY,
        `${TODAY}T03:30:00.000Z`,
      ),
    ).rejects.toThrow("Could not load attendance entries.");
    expect(db.tables.work_sessions ?? []).toEqual([]);
  });

  it("still creates the session when the day has no rows and no error", async () => {
    const db = new InMemoryTestDatabase();
    const result = await checkInWorkSessionCore(
      db.createClient(),
      EMPLOYEE,
      "office",
      TODAY,
      `${TODAY}T03:30:00.000Z`,
    );
    expect(result.ok).toBe(true);
    expect(db.tables.work_sessions).toHaveLength(1);
  });
});

describe("breaks: a failed read stops before a break is started or ended", () => {
  it("start: rejects when the open-break read fails and inserts no break", async () => {
    const db = new InMemoryTestDatabase();
    seedOpenSession(db);
    await expect(
      startWorkBreakCore(
        failing(db.createClient(), "work_breaks"),
        EMPLOYEE,
        "break",
        null,
        TODAY,
        `${TODAY}T05:00:00.000Z`,
      ),
    ).rejects.toThrow("Could not load work breaks.");
    expect(db.tables.work_breaks ?? []).toEqual([]);
  });

  it("end: rejects when the open-break read fails and leaves the session alone", async () => {
    const db = new InMemoryTestDatabase();
    seedOpenSession(db);
    await expect(
      endWorkBreakCore(
        failing(db.createClient(), "work_breaks"),
        EMPLOYEE,
        TODAY,
        `${TODAY}T05:00:00.000Z`,
      ),
    ).rejects.toThrow("Could not load work breaks.");
    expect(db.tables.work_sessions[0].break_minutes).toBe(0);
  });
});

describe("check-out: a failed shift-settings read stops before the session is closed", () => {
  it("rejects and leaves the session open", async () => {
    const db = new InMemoryTestDatabase();
    seedOpenSession(db);
    await expect(
      checkOutWorkSessionCore(
        failing(db.createClient(), "work_shift_settings"),
        EMPLOYEE,
        TODAY,
        `${TODAY}T08:00:00.000Z`,
      ),
    ).rejects.toThrow("Could not load the shift settings.");
    expect(db.tables.work_sessions[0].check_out_at).toBeNull();
  });
});

describe("documents: a failed read never reads as 'not found' or 'allowed'", () => {
  it("archive rejects when the document read fails and archives nothing", async () => {
    const db = new InMemoryTestDatabase();
    await expect(
      archiveEmployeeDocument(
        failing(db.createClient(), "employee_documents"),
        {
          documentId: "d1",
          archivedBy: "usr-hr",
        },
      ),
    ).rejects.toThrow("Could not load employee documents.");
    expect(db.tables.employee_documents ?? []).toEqual([]);
  });

  it("the notification recipients fail closed when the role-holder read fails", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.role_permissions = [
      {
        role_key: "hr_admin",
        permission_key: "documents.manage",
        scope: "org",
      },
    ];
    await expect(
      userIdsWithOrgPermission(
        failing(db.createClient(), "user_roles") as any,
        "documents.manage",
      ),
    ).rejects.toThrow("Could not load the role holders.");
  });
});

describe("onboarding: a failed duplicate check stops before an employee row is created", () => {
  it("rejects when the existing-email read fails and inserts no employee", async () => {
    const db = new InMemoryTestDatabase();
    await expect(
      createPendingAccount(failing(db.createClient(), "employees"), {
        name: "Asha",
        email: "asha@example.com",
        role: "employee",
        teamId: null,
        joinDate: "2026-03-01",
        redirectTo: "https://example.com/login",
      } as any),
    ).rejects.toThrow("Could not check for an existing employee.");
    expect(db.tables.employees ?? []).toEqual([]);
  });
});
