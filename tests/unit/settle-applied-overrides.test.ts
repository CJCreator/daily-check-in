import { describe, expect, it } from "bun:test";

import { settleAppliedOverrides } from "@/lib/approvals.functions";

/**
 * A db whose payroll_runs updates succeed and whose every other table fails, so the
 * carry-forward step throws. Each call is recorded in order.
 */
function failingCarryDb(calls: string[]) {
  const chain = (table: string, op: string): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (
              resolve: (v: unknown) => void,
              reject: (e: unknown) => void,
            ) => {
              calls.push(`${table}.${op}`);
              if (table === "payroll_runs")
                resolve({ data: null, error: null });
              else reject(new Error("boom"));
            };
          }
          return (...args: unknown[]) => {
            void args;
            return chain(table, `${op}.${String(prop)}`);
          };
        },
      },
    );
  return {
    from: (table: string) => chain(table, "from"),
  } as unknown as Parameters<typeof settleAppliedOverrides>[0];
}

describe("settleAppliedOverrides", () => {
  it("flags draft runs before carry-forward, and returns a warning when carry-forward fails", async () => {
    const calls: string[] = [];
    const db = failingCarryDb(calls);
    const warning = await settleAppliedOverrides(db, {
      changed: [
        { employee_id: "e1", date: "2026-03-05", withdrawn_requests: 0 },
      ],
      balances: [{ employeeId: "e1", codeId: "c1", year: 2026 }],
    } as unknown as Parameters<typeof settleAppliedOverrides>[1]);

    expect(warning).toContain("Check this person's leave balance.");
    const flagAt = calls.findIndex((c) => c.startsWith("payroll_runs."));
    const carryAt = calls.findIndex((c) => c.startsWith("employees."));
    expect(flagAt).toBeGreaterThanOrEqual(0);
    expect(carryAt === -1 || flagAt < carryAt).toBe(true);
  });
});
