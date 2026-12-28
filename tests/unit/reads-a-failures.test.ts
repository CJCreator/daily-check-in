/**
 * A failed read must stop the request or the screen, never look like "no rows". The cases below
 * make one read return { error } and check the call rejects with the friendly message (or, for a
 * read that only fills in a notice, that it still resolves).
 */
import { describe, expect, it } from "bun:test";

import { listPendingBankDetailChanges } from "../../src/lib/bank-detail-change.server";
import { submitLeaveRequestRangeCore } from "../../src/lib/approvals.functions";
import {
  assertHolidayNotInLockedPayroll,
  findApprovedLeaveOnDate,
} from "../../src/lib/holidays.functions";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
type Result = { data: unknown; error: { message: string } | null };

/**
 * A chainable stand-in for the Supabase builder. Each `from` starts its own query; every filter
 * returns that query, and awaiting it (or maybeSingle / single) answers from `answer(table)`.
 */
function builder(answer: (table: string) => Result): any {
  const query = (table: string): any =>
    new Proxy(
      {},
      {
        get: (_t, key) => {
          if (key === "then")
            return (
              ok: (v: Result) => unknown,
              fail?: (e: unknown) => unknown,
            ) => Promise.resolve(answer(table)).then(ok, fail);
          if (key === "from") return query;
          return () => query(table);
        },
      },
    );
  return { from: query };
}

/** Every read of `failing` returns an error; the other tables answer `ok`. */
function db(failing: string, ok: Record<string, Row[]> = {}) {
  return builder((table) =>
    table === failing
      ? { data: null, error: { message: "boom" } }
      : { data: ok[table] ?? [], error: null },
  );
}

describe("bank detail change list", () => {
  const pending = [
    {
      id: "c1",
      employee_id: "emp-1",
      requested_by: "user-2",
      requested_at: "2026-01-01T00:00:00Z",
      bank_name: "Bank",
      bank_account_number: "123456789",
      bank_ifsc: "ABCD0000001",
      bank_account_holder_name: "Asha",
    },
  ];

  it("rejects when the requester names cannot be read", async () => {
    const client = db("employees", {
      bank_detail_changes: pending,
    });
    await expect(
      listPendingBankDetailChanges(client, "emp-1", "user-1"),
    ).rejects.toThrow("Could not load employee details.");
  });
});

describe("leave request submit", () => {
  const context = (client: any) => ({ supabase: client, userId: "user-1" });
  const params = {
    startDate: "2026-02-02",
    endDate: "2026-02-02",
    codeId: "code-1",
    context: undefined as any,
  };

  it("rejects when the caller's roles cannot be read", async () => {
    const client = db("user_roles", {
      employees: [{ id: "emp-1", user_id: "user-1", active: true }],
    });
    await expect(
      submitLeaveRequestRangeCore({ ...params, context: context(client) }),
    ).rejects.toThrow("Could not load your roles.");
  });

  it("rejects when the caller's employee record cannot be read", async () => {
    const client = db("employees", {
      user_roles: [{ role: "employee", user_id: "user-1" }],
    });
    await expect(
      submitLeaveRequestRangeCore({ ...params, context: context(client) }),
    ).rejects.toThrow("Could not load your employee record.");
  });
});

describe("holiday changes", () => {
  it("rejects a holiday change when the payroll check cannot be read", async () => {
    await expect(
      assertHolidayNotInLockedPayroll(db("payroll_runs"), "2026-01-26"),
    ).rejects.toThrow("Could not load payroll runs.");
  });

  it("rejects the leave-on-holiday warning when leave cannot be read", async () => {
    await expect(
      findApprovedLeaveOnDate(db("leave_requests"), "2026-01-26", null),
    ).rejects.toThrow("Could not load leave requests.");
  });
});
