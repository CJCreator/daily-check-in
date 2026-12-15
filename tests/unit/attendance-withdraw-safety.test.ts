import { afterEach, describe, expect, it } from "bun:test";
import * as bunTest from "bun:test";
import { supersedeLeaveRequest } from "@/lib/attendance-correction.server";
import { runDatabaseHealthChecks } from "@/lib/database-health.functions";

// The local bun:test declarations omit setSystemTime, which Bun exports at runtime.
const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};

type Result = { data: unknown; error: { message: string } | null };

/** A fake client where every query resolves to `result` and records its table. */
function createFakeDb(options: {
  request: Record<string, unknown>;
  insertError?: { message: string } | null;
}) {
  const inserts: { table: string; row: unknown }[] = [];
  const db = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        lte: () => chain,
        gte: () => chain,
        in: () => chain,
        maybeSingle: async (): Promise<Result> => ({
          data: options.request,
          error: null,
        }),
        insert: async (row: unknown): Promise<Result> => {
          inserts.push({ table, row });
          return { data: null, error: options.insertError ?? null };
        },
        then: (resolve: (value: Result) => unknown) =>
          Promise.resolve<Result>({ data: [], error: null }).then(resolve),
      };
      return chain;
    },
  };
  return { db, inserts };
}

describe("supersedeLeaveRequest (withdraw approved leave)", () => {
  it("does not change the leave status when the withdrawal event cannot be saved", async () => {
    const { db, inserts } = createFakeDb({
      request: {
        id: "req-1",
        status: "approved",
        date: "2026-12-10",
        code_id: "code-cl",
        employee_id: "emp-1",
      },
      insertError: { message: "connection reset" },
    });
    const syncCalls: unknown[] = [];
    const flowFns = {
      syncRequest: async (...args: unknown[]) => {
        syncCalls.push(args);
        return undefined;
      },
    };

    await expect(
      supersedeLeaveRequest(db, flowFns, {
        requestId: "req-1",
        actorEmployeeId: "emp-2",
        actorRole: "hr_admin" as never,
        comment: "test",
      }),
    ).rejects.toThrow(/Could not record the withdrawal/);

    expect(inserts.map((i) => i.table)).toEqual(["leave_request_events"]);
    expect(syncCalls).toHaveLength(0);
  });
});

describe("database health stale-session check (IST date)", () => {
  afterEach(() => setSystemTime());

  it("uses the IST calendar date at 00:30 IST, not the UTC date", async () => {
    // 2026-12-14 00:30 IST is 2026-12-13 19:00 UTC.
    setSystemTime(new Date("2026-12-13T19:00:00.000Z"));

    const staleCutoffs: string[] = [];
    const chainFor = (table: string): unknown => {
      const proxy: unknown = new Proxy(function () {}, {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null, count: 0 }).then(
                resolve,
              );
          }
          if (prop === "lt") {
            return (column: string, value: string) => {
              if (table === "work_sessions" && column === "date") {
                staleCutoffs.push(value);
              }
              return proxy;
            };
          }
          return () => proxy;
        },
        apply() {
          return proxy;
        },
      });
      return proxy;
    };
    const db = { from: (table: string) => chainFor(table) };

    await runDatabaseHealthChecks(db, db);

    expect(staleCutoffs).toContain("2026-12-14");
    expect(staleCutoffs).not.toContain("2026-12-13");
  });
});
