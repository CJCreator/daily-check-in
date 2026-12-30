import { describe, expect, test } from "bun:test";

import { supersedeLeaveRequest } from "@/lib/attendance-correction.server";

type TableResult = { data?: unknown; error?: { message: string } | null };

/** Reads resolve to the table's configured rows; writes are recorded in `writes`. */
function fakeDb(tables: Record<string, TableResult>) {
  const writes: string[] = [];
  const chain = (table: string) => {
    const result = tables[table] ?? { data: [], error: null };
    const resolved = { data: result.data ?? null, error: result.error ?? null };
    const self: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(resolved).then(ok, bad),
    };
    for (const m of [
      "select",
      "eq",
      "neq",
      "in",
      "lte",
      "gte",
      "order",
      "is",
      "maybeSingle",
      "single",
      "range",
    ]) {
      self[m] = () => self;
    }
    for (const m of ["insert", "update", "upsert", "delete"]) {
      self[m] = () => {
        writes.push(`${m}:${table}`);
        return self;
      };
    }
    return self;
  };
  return {
    db: { from: (table: string) => chain(table) } as any,
    writes,
  };
}

const params = {
  requestId: "req-1",
  actorEmployeeId: "emp-1",
  actorRole: "hr_admin" as const,
  comment: "Superseded by attendance override",
};

const flowFns = { syncRequest: async () => {} };

describe("superseding an approved request gives back its balance only if it was taken", () => {
  test("an approved regularization is withdrawn without any balance restore", async () => {
    const { db, writes } = fakeDb({
      leave_requests: {
        data: {
          id: "req-1",
          status: "approved",
          date: "2026-11-10",
          code_id: "code-p",
          employee_id: "emp-1",
          request_kind: "regularization",
          slot: "full_day",
        },
      },
      attendance_codes: {
        data: { id: "code-p", short_code: "CL", requires_approval: true },
      },
      leave_balances: {
        data: [
          {
            id: "bal-1",
            used_days: 3,
            employee_id: "emp-1",
            code_id: "code-p",
            year: 2026,
          },
        ],
      },
    });
    await supersedeLeaveRequest(db, flowFns, params);
    expect(writes).toContain("insert:leave_request_events");
    expect(writes.filter((w) => w.endsWith(":leave_balances"))).toEqual([]);
  });

  test("an approved leave request still gives its balance back", async () => {
    const { db, writes } = fakeDb({
      leave_requests: {
        data: {
          id: "req-1",
          status: "approved",
          date: "2026-11-10",
          code_id: "code-p",
          employee_id: "emp-1",
          request_kind: "leave",
          slot: "full_day",
        },
      },
      attendance_codes: {
        data: { id: "code-p", short_code: "CL", requires_approval: true },
      },
      leave_balances: {
        data: [
          {
            id: "bal-1",
            used_days: 3,
            employee_id: "emp-1",
            code_id: "code-p",
            year: 2026,
          },
        ],
      },
    });
    await supersedeLeaveRequest(db, flowFns, params);
    expect(writes.some((w) => w.endsWith(":leave_balances"))).toBe(true);
  });
});
