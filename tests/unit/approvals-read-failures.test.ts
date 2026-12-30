import { describe, expect, test } from "bun:test";

import {
  payrollLockState,
  supersedeLeaveRequest,
} from "@/lib/attendance-correction.server";

type TableResult = { data?: unknown; error?: { message: string } | null };

/**
 * A chainable stand-in for the query builder. Reads resolve to the table's
 * configured result; writes are recorded in `writes` and resolve to no error.
 */
function fakeDb(tables: Record<string, TableResult>) {
  const writes: string[] = [];
  const chain = (table: string) => {
    const result = tables[table] ?? { data: [], error: null };
    const resolved = {
      data: result.data ?? null,
      error: result.error ?? null,
    };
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

describe("payroll lock check fails closed", () => {
  test("payrollLockState rejects when payroll_runs cannot be read", async () => {
    const { db } = fakeDb({
      payroll_runs: { data: null, error: { message: "boom" } },
    });
    await expect(
      payrollLockState(db, ["emp-1"], ["2026-11-10"]),
    ).rejects.toThrow();
  });
});

describe("supersede refuses when the request cannot be read", () => {
  test("supersedeLeaveRequest rejects and writes no event", async () => {
    const { db, writes } = fakeDb({
      leave_requests: { data: null, error: { message: "boom" } },
    });
    await expect(
      supersedeLeaveRequest(
        db,
        { syncRequest: async () => {} },
        {
          requestId: "req-1",
          actorEmployeeId: "emp-1",
          actorRole: "hr_admin",
          comment: "Superseded by attendance override",
        },
      ),
    ).rejects.toThrow();
    expect(writes).not.toContain("insert:leave_request_events");
  });
});
