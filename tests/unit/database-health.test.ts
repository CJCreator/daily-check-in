import { describe, it, expect } from "bun:test";
import { builtMigrations } from "../../scripts/built-migrations";
import {
  loadSystemEvents,
  runDatabaseHealthChecks,
} from "@/lib/database-health.functions";

type PgErr = { code?: string; message: string };

/** The chainable query the mock returns. Each step returns the chain or a settled promise. */
interface MockChain {
  select(cols: string): unknown;
  eq(col: string, val: unknown): unknown;
  is(): MockChain;
  lt(): MockChain;
  limit(): unknown;
  then(resolve: (value: unknown) => unknown): unknown;
}

function createMockDb(overrides?: {
  tableErrors?: Record<string, PgErr>;
  columnErrors?: Record<string, Record<string, PgErr>>;
  duplicateRuns?: Record<string, unknown>[];
  staleSessions?: Record<string, unknown>[];
  rpcResponses?: Record<string, { data: unknown; error: PgErr | null }>;
  clientErrors?: Record<string, PgErr>;
}) {
  return {
    from: (tableName: string) => {
      const chain: MockChain = {
        select: (cols: string) => {
          if (overrides?.columnErrors?.[tableName]) {
            for (const [colName, err] of Object.entries(
              overrides.columnErrors[tableName],
            )) {
              if (cols.includes(colName)) {
                return {
                  limit: () => Promise.resolve({ data: null, error: err }),
                  eq: () => Promise.resolve({ data: null, error: err }),
                };
              }
            }
          }
          if (overrides?.tableErrors?.[tableName]) {
            return {
              limit: () =>
                Promise.resolve({
                  data: null,
                  error: overrides.tableErrors![tableName],
                }),
              eq: () =>
                Promise.resolve({
                  data: null,
                  error: overrides.tableErrors![tableName],
                }),
            };
          }
          return chain;
        },
        eq: (_col: string, val: unknown) => {
          if (tableName === "payroll_runs" && val === "draft") {
            const data = overrides?.duplicateRuns ?? [];
            return Promise.resolve({ data, error: null });
          }
          return chain;
        },
        is: () => chain,
        lt: () => chain,
        limit: () => {
          if (tableName === "work_sessions" && overrides?.staleSessions) {
            return Promise.resolve({
              data: overrides.staleSessions,
              error: null,
            });
          }
          return Promise.resolve({ data: [{ id: "mock-1" }], error: null });
        },
        then: (resolve) => resolve({ data: [], error: null }),
      };
      return chain;
    },
    rpc: (name: string, _args: unknown) => {
      if (overrides?.rpcResponses?.[name]) {
        return Promise.resolve(overrides.rpcResponses[name]);
      }
      return Promise.resolve({ data: true, error: null });
    },
  };
}

describe("Database Health & Integrity Checks", () => {
  it("evaluates healthy database with all tables, columns, and constraints passing", async () => {
    const mockDb = createMockDb();
    // Simulate privileged client where tax masking throws error on unprivileged read
    const unprivilegedClient = {
      from: (_t: string) => ({
        select: (_c: string) => ({
          limit: () =>
            Promise.resolve({
              data: null,
              error: { message: "permission denied" },
            }),
        }),
      }),
    };

    const report = await runDatabaseHealthChecks(mockDb, unprivilegedClient);

    expect(report).toBeDefined();
    expect(report.timestamp).toBeDefined();
    expect(report.summary.total).toBeGreaterThanOrEqual(20);
    expect(report.summary.failed).toBe(0);
    expect(report.isHealthy).toBe(true);

    const categories = new Set(report.checks.map((c) => c.category));
    expect(categories.has("tables")).toBe(true);
    expect(categories.has("columns")).toBe(true);
    expect(categories.has("constraints")).toBe(true);
    expect(categories.has("triggers")).toBe(true);
    expect(categories.has("rls")).toBe(true);
  });

  it("detects missing migration columns (e.g. calculated_at, input_hash) with actionable remediation SQL", async () => {
    const mockDb = createMockDb({
      columnErrors: {
        payroll_runs: {
          calculated_at: {
            code: "42703",
            message: 'column "calculated_at" does not exist',
          },
        },
        payslips: {
          manual_deductions: {
            code: "42703",
            message: 'column "manual_deductions" does not exist',
          },
        },
      },
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    expect(report.isHealthy).toBe(false);
    expect(report.summary.failed).toBeGreaterThanOrEqual(2);

    const calculatedAtCheck = report.checks.find(
      (c) => c.id === "col_payroll_runs_calculated_at",
    );
    expect(calculatedAtCheck).toBeDefined();
    expect(calculatedAtCheck?.status).toBe("fail");
    expect(calculatedAtCheck?.remediationSql).toContain(
      "ALTER TABLE public.payroll_runs ADD COLUMN IF NOT EXISTS calculated_at",
    );

    const manualDeductionsCheck = report.checks.find(
      (c) => c.id === "col_payslips_manual_deductions",
    );
    expect(manualDeductionsCheck).toBeDefined();
    expect(manualDeductionsCheck?.status).toBe("fail");
    expect(manualDeductionsCheck?.remediationSql).toContain(
      "ALTER TABLE public.payslips ADD COLUMN IF NOT EXISTS manual_deductions",
    );
  });

  it("detects duplicate draft payroll collision blocking migration 0035 overlap constraint", async () => {
    const mockDb = createMockDb({
      duplicateRuns: [
        {
          id: "run-1",
          period_start: "2026-09-01",
          period_end: "2026-09-30",
          status: "draft",
        },
        {
          id: "run-2",
          period_start: "2026-09-01",
          period_end: "2026-09-30",
          status: "draft",
        },
      ],
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    const overlapCheck = report.checks.find(
      (c) => c.id === "constraint_payroll_runs_duplicates",
    );
    expect(overlapCheck).toBeDefined();
    expect(overlapCheck?.status).toBe("warn");
    expect(overlapCheck?.remediationSql).toContain(
      "DELETE FROM public.payroll_runs",
    );
  });

  it("flags stale unclosed work sessions (>14 hours) with automatic checkout recommendation", async () => {
    const mockDb = createMockDb({
      staleSessions: [
        {
          id: "sess-1",
          employee_id: "emp-1",
          check_in_at: "2026-09-20T09:00:00Z",
        },
      ],
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    const staleSessionsCheck = report.checks.find(
      (c) => c.id === "constraint_stale_work_sessions",
    );
    expect(staleSessionsCheck).toBeDefined();
    expect(staleSessionsCheck?.status).toBe("warn");
    expect(staleSessionsCheck?.remediationSql).toContain(
      "UPDATE public.work_sessions",
    );
  });

  it("flags missing tables when relation does not exist (42P01)", async () => {
    const mockDb = createMockDb({
      tableErrors: {
        fnf_settlements: {
          code: "42P01",
          message: 'relation "fnf_settlements" does not exist',
        },
      },
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    const fnfCheck = report.checks.find(
      (c) => c.id === "table_fnf_settlements",
    );
    expect(fnfCheck).toBeDefined();
    expect(fnfCheck?.status).toBe("fail");
    expect(fnfCheck?.remediationSql).toContain("fnf_settlements");
  });

  it("flags missing tables on PostgREST PGRST205 and warns on unrelated errors", async () => {
    const mockDb = createMockDb({
      tableErrors: {
        fnf_settlements: {
          code: "PGRST205",
          message:
            "Could not find the table 'public.fnf_settlements' in the schema cache",
        },
        teams: {
          code: "57014",
          message: "canceling statement due to statement timeout",
        },
      },
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    expect(
      report.checks.find((c) => c.id === "table_fnf_settlements")?.status,
    ).toBe("fail");
    expect(report.checks.find((c) => c.id === "table_teams")?.status).toBe(
      "warn",
    );
  });

  it("flags missing mark_first_login on PGRST202/42883 and warns on unrelated errors", async () => {
    const missingReport = await runDatabaseHealthChecks(
      createMockDb({
        rpcResponses: {
          mark_first_login: {
            data: null,
            error: {
              code: "PGRST202",
              message: "Could not find the function public.mark_first_login",
            },
          },
        },
      }),
      createMockDb(),
    );
    expect(
      missingReport.checks.find((c) => c.id === "rpc_mark_first_login")?.status,
    ).toBe("fail");

    const timeoutReport = await runDatabaseHealthChecks(
      createMockDb({
        rpcResponses: {
          mark_first_login: {
            data: null,
            error: { code: "57014", message: "statement timeout" },
          },
        },
      }),
      createMockDb(),
    );
    expect(
      timeoutReport.checks.find((c) => c.id === "rpc_mark_first_login")?.status,
    ).toBe("warn");
  });

  it("warns on unrelated column and leave_balances errors instead of passing", async () => {
    const mockDb = createMockDb({
      columnErrors: {
        payroll_runs: {
          calculated_at: { code: "57014", message: "statement timeout" },
        },
        leave_balances: {
          code_id: { code: "57014", message: "statement timeout" },
        },
      },
    });

    const report = await runDatabaseHealthChecks(mockDb, mockDb);

    expect(
      report.checks.find((c) => c.id === "col_payroll_runs_calculated_at")
        ?.status,
    ).toBe("warn");
    expect(
      report.checks.find((c) => c.id === "constraint_leave_balances_composite")
        ?.status,
    ).toBe("warn");
  });

  it("passes tax masking only on 42501 or permission denied and warns otherwise", async () => {
    const timeoutClient = {
      from: () => ({
        select: () => ({
          limit: () =>
            Promise.resolve({
              data: null,
              error: { code: "57014", message: "statement timeout" },
            }),
        }),
      }),
    };
    const deniedClient = {
      from: () => ({
        select: () => ({
          limit: () =>
            Promise.resolve({
              data: null,
              error: { code: "42501", message: "forbidden" },
            }),
        }),
      }),
    };

    const timeoutReport = await runDatabaseHealthChecks(
      createMockDb(),
      timeoutClient,
    );
    expect(
      timeoutReport.checks.find(
        (c) => c.id === "rls_company_profile_tax_masking",
      )?.status,
    ).toBe("warn");

    const deniedReport = await runDatabaseHealthChecks(
      createMockDb(),
      deniedClient,
    );
    expect(
      deniedReport.checks.find(
        (c) => c.id === "rls_company_profile_tax_masking",
      )?.status,
    ).toBe("pass");
  });

  it("does not report has_role as verified true or leak raw error text", async () => {
    const falseReport = await runDatabaseHealthChecks(
      createMockDb({
        rpcResponses: {
          has_role: { data: false, error: null },
        },
      }),
      createMockDb(),
    );
    expect(
      falseReport.checks.find((c) => c.id === "rpc_has_role")?.details,
    ).not.toContain("verified true");

    const errReport = await runDatabaseHealthChecks(
      createMockDb({
        rpcResponses: {
          has_role: {
            data: null,
            error: { code: "57014", message: "SECRET_PG_DETAIL" },
          },
        },
      }),
      createMockDb(),
    );
    expect(
      errReport.checks.find((c) => c.id === "rpc_has_role")?.details,
    ).not.toContain("SECRET_PG_DETAIL");
  });

  it("emits warn items instead of dropping checks when queries throw", async () => {
    const throwingAdmin = createMockDb();
    const origFrom = throwingAdmin.from;
    const origRpc = throwingAdmin.rpc;
    throwingAdmin.from = (table: string) => {
      if (table === "work_sessions") {
        throw new Error("boom sessions");
      }
      return origFrom(table);
    };
    throwingAdmin.rpc = (name: string, args: unknown) => {
      if (name === "mark_first_login") {
        return Promise.reject(new Error("boom rpc"));
      }
      return origRpc(name, args);
    };
    const throwingClient = {
      from: () => {
        throw new Error("boom client");
      },
    };

    const report = await runDatabaseHealthChecks(throwingAdmin, throwingClient);

    expect(
      report.checks.find((c) => c.id === "constraint_stale_work_sessions")
        ?.status,
    ).toBe("warn");
    expect(
      report.checks.find((c) => c.id === "rpc_mark_first_login")?.status,
    ).toBe("warn");
    expect(
      report.checks.find((c) => c.id === "rls_company_profile_tax_masking")
        ?.status,
    ).toBe("warn");
  });
});

describe("failed notices in System health (item 64)", () => {
  const db = (result: { data: unknown; error: PgErr | null }) => ({
    from: () => ({
      select: () => ({
        order: () => ({ limit: () => Promise.resolve(result) }),
      }),
    }),
  });

  it("says the record is not switched on before update 0182", async () => {
    expect(
      await loadSystemEvents(
        db({ data: null, error: { code: "PGRST205", message: "no table" } }),
      ),
    ).toEqual({ available: false, events: [] });
  });

  it("treats any other failed read as an error, not as nothing to show", async () => {
    await expect(
      loadSystemEvents(
        db({ data: null, error: { code: "57014", message: "timeout" } }),
      ),
    ).rejects.toThrow("Could not load the failed notices.");
  });
});

describe("System health does not call an unverified database fine (item 63)", () => {
  const migrations = [
    { name: "0149_salary_revision_atomic.sql", hashes: ["a", "a-crlf"] },
    { name: "0182_system_events.sql", hashes: ["b", "b-crlf"] },
  ];
  const report = (result: { data: unknown; error: PgErr | null }) =>
    runDatabaseHealthChecks(
      createMockDb({ rpcResponses: { applied_migration_hashes: result } }),
      undefined,
      undefined,
      migrations,
    );
  const updates = async (result: { data: unknown; error: PgErr | null }) =>
    (await report(result)).checks.find((c) => c.id === "migrations_applied")!;

  it("is not healthy when a check could not run", async () => {
    const down = { code: "57014", message: "statement timeout" };
    const result = await runDatabaseHealthChecks(
      createMockDb({
        rpcResponses: {
          mark_first_login: { data: null, error: down },
        },
      }),
    );
    expect(result.summary.failed).toBe(0);
    expect(result.isHealthy).toBe(false);
  });

  it("names the updates that have not been applied", async () => {
    const check = await updates({ data: ["b-crlf"], error: null });
    expect(check.status).toBe("fail");
    expect(check.details).toBe("Ask your admin to apply update 0149.");
  });

  it("passes when every built update is recorded, with either line ending", async () => {
    expect((await updates({ data: ["a-crlf", "b"], error: null })).status).toBe(
      "pass",
    );
  });

  it("asks for update 0183 when the database cannot say yet", async () => {
    const check = await updates({
      data: null,
      error: { code: "PGRST202", message: "no function" },
    });
    expect(check.status).toBe("warn");
    expect(check.details).toContain("0183");
  });

  it("fingerprints the update files the app is built with", () => {
    const built = builtMigrations("drizzle/migrations");
    const names = built.map((m) => m.name);
    expect(names).toContain("0183_applied_migration_hashes.sql");
    expect(names.every((n) => n >= "0083")).toBe(true);
    expect(built.every((m) => m.hashes.length === 2)).toBe(true);
  });
});
