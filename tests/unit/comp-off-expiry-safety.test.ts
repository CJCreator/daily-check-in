import { describe, it, expect, spyOn } from "bun:test";
import { expireStaleCompOffCredits } from "@/lib/leave-balance.server";

type Row = Record<string, unknown>;
type DbClient = Parameters<typeof expireStaleCompOffCredits>[0];

interface FakeDbOptions {
  failOnTableUpdate?: string;
  failOnCreditUpdateId?: string;
  simulateConcurrentClaimIds?: Set<string>;
}

/**
 * Minimal Supabase-like fake client supporting table reads, conditional updates,
 * and injected failures for comp-off expiry safety tests.
 */
function createFakeSupabaseClient(
  initialTables: Record<string, Row[]>,
  options: FakeDbOptions = {},
): { client: DbClient; tables: Record<string, Row[]> } {
  const tables: Record<string, Row[]> = {
    comp_off_credits: [],
    leave_balances: [],
    employees: [],
    attendance_codes: [],
    leave_rules: [],
    salary_rules: [],
    user_roles: [],
    notifications: [],
    ...initialTables,
  };

  class QueryBuilder {
    private filters: Array<(row: Row) => boolean> = [];
    private pendingAction: "select" | "update" | "insert" = "select";
    private pendingPayload: unknown = null;
    private sortField: string | null = null;
    private sortAsc = true;
    private singleMode = false;

    constructor(private readonly tableName: string) {}

    select(_cols?: string) {
      return this;
    }

    insert(payload: Row | Row[]) {
      this.pendingAction = "insert";
      this.pendingPayload = payload;
      return this;
    }

    update(payload: Row) {
      this.pendingAction = "update";
      this.pendingPayload = payload;
      return this;
    }

    eq(field: string, value: unknown) {
      this.filters.push((row) => row[field] === value);
      return this;
    }

    in(field: string, values: unknown[]) {
      this.filters.push((row) => values.includes(row[field]));
      return this;
    }

    is(field: string, value: unknown) {
      this.filters.push((row) => (row[field] ?? null) === (value ?? null));
      return this;
    }

    order(field: string, opts?: { ascending?: boolean }) {
      this.sortField = field;
      this.sortAsc = opts?.ascending ?? true;
      return this;
    }

    maybeSingle() {
      this.singleMode = true;
      return this.execute();
    }

    private execute(): Promise<{
      data: unknown;
      error: { message: string } | null;
    }> {
      const rows = (tables[this.tableName] ??= []);

      if (this.pendingAction === "insert") {
        const items = Array.isArray(this.pendingPayload)
          ? this.pendingPayload
          : [this.pendingPayload];
        for (const item of items) {
          rows.push({ ...(item as Row) });
        }
        return Promise.resolve({ data: items, error: null });
      }

      if (this.pendingAction === "update") {
        const payload = this.pendingPayload as Row;
        if (options.failOnTableUpdate === this.tableName) {
          return Promise.resolve({
            data: null,
            error: { message: `Simulated ${this.tableName} update failure` },
          });
        }

        const updated: Row[] = [];
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]!;
          if (!this.filters.every((fn) => fn(row))) continue;

          if (
            this.tableName === "comp_off_credits" &&
            options.failOnCreditUpdateId &&
            row.id === options.failOnCreditUpdateId &&
            payload.status === "expired"
          ) {
            return Promise.resolve({
              data: null,
              error: { message: "Simulated credit update failure" },
            });
          }

          if (
            this.tableName === "comp_off_credits" &&
            options.simulateConcurrentClaimIds?.has(String(row.id)) &&
            payload.status === "expired"
          ) {
            // Simulate another worker claiming the row first before our update lands.
            row.status = "expired";
            continue;
          }

          const next = { ...row, ...payload };
          rows[i] = next;
          updated.push({ ...next });
        }
        return Promise.resolve({ data: updated, error: null });
      }

      const matched = rows
        .filter((row) => this.filters.every((fn) => fn(row)))
        .map((row) => ({ ...row }));

      if (this.sortField) {
        const field = this.sortField;
        const asc = this.sortAsc;
        matched.sort((a, b) => {
          const av = String(a[field] ?? "");
          const bv = String(b[field] ?? "");
          return asc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }

      if (this.singleMode) {
        return Promise.resolve({ data: matched[0] ?? null, error: null });
      }
      return Promise.resolve({ data: matched, error: null });
    }

    then<
      TResult1 = { data: unknown; error: { message: string } | null },
      TResult2 = never,
    >(
      onfulfilled?:
        | ((value: {
            data: unknown;
            error: { message: string } | null;
          }) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?:
        ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return this.execute().then(onfulfilled, onrejected);
    }
  }

  const client = {
    from(table: string) {
      return new QueryBuilder(table);
    },
  } as unknown as DbClient;

  return { client, tables };
}

describe("Comp-off expiry safety (P08)", () => {
  it("expires unavailed credit, reduces balance, and recalculates carry-forward on success", async () => {
    const { client, tables } = createFakeSupabaseClient({
      employees: [
        {
          id: "emp-1",
          team_id: null,
          service_start_date: null,
          rehired_at: null,
        },
      ],
      attendance_codes: [
        {
          id: "code-leave",
          short_code: "CL",
          is_comp_off_credit_target: false,
        },
      ],
      leave_rules: [
        { code_id: "code-leave", team_id: null, max_carry_forward: 5 },
      ],
      comp_off_credits: [
        {
          id: "credit-1",
          employee_id: "emp-1",
          code_id: "code-leave",
          date: "2026-01-01",
          expires_on: "2026-04-01",
          status: "approved",
          created_at: "2026-01-01T10:00:00Z",
        },
      ],
      leave_balances: [
        {
          id: "bal-2026",
          employee_id: "emp-1",
          code_id: "code-leave",
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 3,
          used_days: 0,
        },
        {
          id: "bal-2027",
          employee_id: "emp-1",
          code_id: "code-leave",
          year: 2027,
          carried_forward_days: 3,
          accrued_days: 0,
          used_days: 0,
        },
      ],
    });

    const result = await expireStaleCompOffCredits(client, "2026-05-01");

    expect(result).toEqual({ expiredCount: 1, decrementedDays: 1 });
    expect(tables.comp_off_credits[0]?.status).toBe("expired");
    expect(tables.leave_balances[0]?.accrued_days).toBe(2);
    // Carry-forward into 2027 shrinks from 3 to 2 after 2026 closing balance drops.
    expect(tables.leave_balances[1]?.carried_forward_days).toBe(2);
  });

  it("restores credit back to approved and throws when balance reduction fails", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { client, tables } = createFakeSupabaseClient(
        {
          comp_off_credits: [
            {
              id: "credit-fail-bal",
              employee_id: "emp-1",
              code_id: "code-ccl",
              date: "2026-01-01",
              expires_on: "2026-04-01",
              status: "approved",
              created_at: "2026-01-01T10:00:00Z",
            },
          ],
          leave_balances: [
            {
              id: "bal-2026",
              employee_id: "emp-1",
              code_id: "code-ccl",
              year: 2026,
              carried_forward_days: 0,
              accrued_days: 1,
              used_days: 0,
            },
          ],
        },
        { failOnTableUpdate: "leave_balances" },
      );

      await expect(
        expireStaleCompOffCredits(client, "2026-05-01"),
      ).rejects.toThrow();

      expect(tables.comp_off_credits[0]?.status).toBe("approved");
      expect(tables.leave_balances[0]?.accrued_days).toBe(1);
      expect(
        errSpy.mock.calls.some((args) =>
          String(args[0]).includes("credit-fail-bal"),
        ),
      ).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("second run finds nothing to do and concurrent claim skips without double-decrement", async () => {
    const { client, tables } = createFakeSupabaseClient({
      employees: [{ id: "emp-1", team_id: null }],
      attendance_codes: [
        { id: "code-ccl", short_code: "CCL", is_comp_off_credit_target: true },
      ],
      comp_off_credits: [
        {
          id: "credit-1",
          employee_id: "emp-1",
          code_id: "code-ccl",
          date: "2026-01-01",
          expires_on: "2026-04-01",
          status: "approved",
          created_at: "2026-01-01T10:00:00Z",
        },
      ],
      leave_balances: [
        {
          id: "bal-2026",
          employee_id: "emp-1",
          code_id: "code-ccl",
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 2,
          used_days: 0,
        },
      ],
    });

    const first = await expireStaleCompOffCredits(client, "2026-05-01");
    expect(first).toEqual({ expiredCount: 1, decrementedDays: 1 });
    expect(tables.leave_balances[0]?.accrued_days).toBe(1);

    const second = await expireStaleCompOffCredits(client, "2026-05-01");
    expect(second).toEqual({ expiredCount: 0, decrementedDays: 0 });
    expect(tables.leave_balances[0]?.accrued_days).toBe(1);

    // Concurrent claim simulation: update returns 0 rows, so balance must not decrement.
    const concurrent = createFakeSupabaseClient(
      {
        comp_off_credits: [
          {
            id: "credit-race",
            employee_id: "emp-1",
            code_id: "code-ccl",
            date: "2026-01-01",
            expires_on: "2026-04-01",
            status: "approved",
            created_at: "2026-01-01T10:00:00Z",
          },
        ],
        leave_balances: [
          {
            id: "bal-2026",
            employee_id: "emp-1",
            code_id: "code-ccl",
            year: 2026,
            carried_forward_days: 0,
            accrued_days: 2,
            used_days: 0,
          },
        ],
      },
      { simulateConcurrentClaimIds: new Set(["credit-race"]) },
    );

    const raceRes = await expireStaleCompOffCredits(
      concurrent.client,
      "2026-05-01",
    );
    expect(raceRes).toEqual({ expiredCount: 0, decrementedDays: 0 });
    expect(concurrent.tables.leave_balances[0]?.accrued_days).toBe(2);
  });

  it("logs credit id and throws when pending credit expiry update fails", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { client } = createFakeSupabaseClient(
        {
          comp_off_credits: [
            {
              id: "pending-fail-1",
              employee_id: "emp-1",
              code_id: "code-ccl",
              date: "2026-01-01",
              expires_on: "2026-04-01",
              status: "pending",
              created_at: "2026-01-01T10:00:00Z",
            },
          ],
        },
        { failOnCreditUpdateId: "pending-fail-1" },
      );

      await expect(
        expireStaleCompOffCredits(client, "2026-05-01"),
      ).rejects.toThrow();
      expect(
        errSpy.mock.calls.some((args) =>
          String(args[0]).includes("pending-fail-1"),
        ),
      ).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });
});
