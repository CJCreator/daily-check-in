import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";
import type { BuiltMigration } from "../../scripts/built-migrations";

/** Filled in by vite.config.ts at build time. */
declare const __BUILT_MIGRATIONS__: BuiltMigration[] | undefined;

type HealthStatus = "pass" | "fail" | "warn";

interface HealthCheckItem {
  id: string;
  category: "tables" | "columns" | "constraints" | "triggers" | "rls";
  categoryLabel: string;
  title: string;
  description: string;
  status: HealthStatus;
  details?: string;
  remediationSql?: string;
}

export interface DatabaseHealthReport {
  timestamp: string;
  isHealthy: boolean;
  summary: {
    total: number;
    passed: number;
    failed: number;
    warnings: number;
  };
  checks: HealthCheckItem[];
}

interface PgError {
  code?: string;
  message: string;
}

interface HealthRpcResult {
  data?: unknown;
  error: PgError | null;
}

interface HealthQuery extends PromiseLike<{
  data: unknown[] | null;
  error: PgError | null;
}> {
  select(columns: string): HealthQuery;
  eq(column: string, value: unknown): HealthQuery;
  is(column: string, value: null): HealthQuery;
  lt(column: string, value: string): HealthQuery;
  limit(count: number): HealthQuery;
}

interface HealthDb {
  from(table: string): HealthQuery;
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<HealthRpcResult>;
}

interface DraftRunRow {
  period_start: string;
  period_end: string;
}

function errorMessage(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "message" in err) {
    return typeof err.message === "string" ? err.message : undefined;
  }
  return undefined;
}

export const getDatabaseHealthReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DatabaseHealthReport> => {
    const { supabase, userId } = context;

    await requirePermission(
      supabase,
      "system.health",
      "Only HR / Admin can run database health diagnostics.",
    );

    let adminDb: unknown = null;
    try {
      const { supabaseAdmin } =
        await import("@/integrations/supabase/client.server");
      adminDb = supabaseAdmin;
    } catch {
      adminDb = supabase;
    }

    return runDatabaseHealthChecks(
      adminDb,
      supabase,
      userId,
      typeof __BUILT_MIGRATIONS__ === "undefined" ? [] : __BUILT_MIGRATIONS__,
    );
  });

async function checkAppliedMigrations(
  db: HealthDb,
  migrations: BuiltMigration[],
): Promise<HealthCheckItem> {
  const item = (status: HealthStatus, details: string): HealthCheckItem => ({
    id: "migrations_applied",
    category: "tables",
    categoryLabel: "Database updates",
    title: "Database updates applied",
    description: "Every update this version of CheckInDaily was built with",
    status,
    details,
  });
  const unknown = item("warn", "Could not check which updates are applied.");
  if (migrations.length === 0) return unknown;
  try {
    const { data, error } = await db.rpc("applied_migration_hashes");
    if (error?.code === "PGRST202" || error?.code === "42883")
      return item(
        "warn",
        "Ask your admin to apply update 0183 to check which updates are applied.",
      );
    if (error || !Array.isArray(data)) return unknown;
    const applied = new Set(data as string[]);
    const missing = migrations
      .filter((m) => !m.hashes.some((hash) => applied.has(hash)))
      .map((m) => m.name.slice(0, 4));
    return missing.length === 0
      ? item("pass", "All updates are applied.")
      : item("fail", `Ask your admin to apply update ${missing.join(", ")}.`);
  } catch {
    return unknown;
  }
}

export type SystemEvent = {
  id: string;
  created_at: string;
  kind: "notice_not_saved" | "cliq_not_sent";
  detail: string;
  item_count: number;
};

type SystemEventsDb = {
  from: (table: "system_events") => {
    select: (columns: string) => {
      order: (
        column: "created_at",
        options: { ascending: false },
      ) => {
        limit: (n: number) => PromiseLike<{
          data: SystemEvent[] | null;
          error: PgError | null;
        }>;
      };
    };
  };
};

/** `available` is false until update 0182 creates the table. */
export async function loadSystemEvents(
  db: unknown,
): Promise<{ available: boolean; events: SystemEvent[] }> {
  const { data, error } = await (db as SystemEventsDb)
    .from("system_events")
    .select("id, created_at, kind, detail, item_count")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error?.code === "42P01" || error?.code === "PGRST205")
    return { available: false, events: [] };
  if (error) throw dbError(error, "Could not load the failed notices.");
  return { available: true, events: data ?? [] };
}

export const getFailedNotices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requirePermission(
      context.supabase,
      "system.health",
      "Only HR / Admin can see failed notices.",
    );
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    return loadSystemEvents(supabaseAdmin);
  });

export async function runDatabaseHealthChecks(
  adminDb: unknown,
  clientDb?: unknown,
  userId: string = "00000000-0000-0000-0000-000000000000",
  migrations?: BuiltMigration[],
): Promise<DatabaseHealthReport> {
  const db = adminDb as HealthDb;
  const supabase = (clientDb ?? adminDb) as HealthDb;
  const checks: HealthCheckItem[] = [];

  const coreTables = [
    { name: "payroll_runs", desc: "Core payroll lifecycle table (0001, 0035)" },
    {
      name: "payslips",
      desc: "Line-item employee payslips table (0001, 0035)",
    },
    { name: "employees", desc: "Employee records and directory (0001, 0036)" },
    {
      name: "company_profile",
      desc: "Company organization legal profile (0001, 0045)",
    },
    {
      name: "leave_balances",
      desc: "Composite per-code leave ledger (0001, 0038)",
    },
    {
      name: "leave_requests",
      desc: "Multi-stage leave requests table (0001, 0038)",
    },
    {
      name: "attendance_entries",
      desc: "Daily attendance status records (0001, 0036)",
    },
    {
      name: "attendance_codes",
      desc: "Configured attendance treatment codes (0001, 0035)",
    },
    {
      name: "approval_chains",
      desc: "Configurable approval chains and stages (0001, 0037)",
    },
    { name: "teams", desc: "Departmental and functional teams (0001, 0037)" },
    {
      name: "work_sessions",
      desc: "Daily punch-in / punch-out sessions (0001, 0043)",
    },
    {
      name: "fnf_settlements",
      desc: "Full & Final separation settlements (0040, 0041)",
    },
  ];

  for (const tbl of coreTables) {
    try {
      const { error } = await db.from(tbl.name).select("id").limit(1);
      if (error && (error.code === "42P01" || error.code === "PGRST205")) {
        checks.push({
          id: `table_${tbl.name}`,
          category: "tables",
          categoryLabel: "Core Tables & Schema",
          title: `Table '${tbl.name}'`,
          description: tbl.desc,
          status: "fail",
          details: `Table '${tbl.name}' is missing in the public database schema.`,
          remediationSql: `-- Execute migrations in drizzle/migrations/ to create table ${tbl.name}`,
        });
      } else if (error) {
        checks.push({
          id: `table_${tbl.name}`,
          category: "tables",
          categoryLabel: "Core Tables & Schema",
          title: `Table '${tbl.name}'`,
          description: tbl.desc,
          status: "warn",
          details: `Could not verify table '${tbl.name}'.`,
        });
      } else {
        checks.push({
          id: `table_${tbl.name}`,
          category: "tables",
          categoryLabel: "Core Tables & Schema",
          title: `Table '${tbl.name}'`,
          description: tbl.desc,
          status: "pass",
          details: `Table '${tbl.name}' exists and is accessible.`,
        });
      }
    } catch (err) {
      checks.push({
        id: `table_${tbl.name}`,
        category: "tables",
        categoryLabel: "Core Tables & Schema",
        title: `Table '${tbl.name}'`,
        description: tbl.desc,
        status: "fail",
        details: errorMessage(err) || "Failed to inspect table.",
      });
    }
  }

  const payrollColumns = [
    {
      table: "payroll_runs",
      column: "calculated_at",
      title: "payroll_runs.calculated_at",
      desc: "Timestamp when payslips were calculated (F33)",
      sql: "ALTER TABLE public.payroll_runs ADD COLUMN IF NOT EXISTS calculated_at timestamptz;",
    },
    {
      table: "payroll_runs",
      column: "input_hash",
      title: "payroll_runs.input_hash",
      desc: "SHA-256 fingerprint of calculation inputs (F22)",
      sql: "ALTER TABLE public.payroll_runs ADD COLUMN IF NOT EXISTS input_hash text;",
    },
    {
      table: "payroll_runs",
      column: "items_requiring_attention",
      title: "payroll_runs.items_requiring_attention",
      desc: "JSON items requiring attention (unclassified codes, blockers) (F1)",
      sql: "ALTER TABLE public.payroll_runs ADD COLUMN IF NOT EXISTS items_requiring_attention jsonb DEFAULT '[]'::jsonb;",
    },
    {
      table: "payroll_runs",
      column: "rule_snapshot",
      title: "payroll_runs.rule_snapshot",
      desc: "Immutable snapshot of statutory rules & treatments (F23)",
      sql: "ALTER TABLE public.payroll_runs ADD COLUMN IF NOT EXISTS rule_snapshot jsonb;",
    },
    {
      table: "payslips",
      column: "manual_deductions",
      title: "payslips.manual_deductions",
      desc: "Marker tracking explicit HR manual deduction overrides (F34)",
      sql: "ALTER TABLE public.payslips ADD COLUMN IF NOT EXISTS manual_deductions jsonb;",
    },
    {
      table: "payslips",
      column: "payable_days",
      title: "payslips.payable_days",
      desc: "Exact payable day count reflecting attendance treatments (F2)",
      sql: "ALTER TABLE public.payslips ADD COLUMN IF NOT EXISTS payable_days numeric(5,2);",
    },
    {
      table: "company_profile",
      column: "optional_holiday_quota",
      title: "company_profile.optional_holiday_quota",
      desc: "Configurable annual quota for optional holidays (F8/D5)",
      sql: "ALTER TABLE public.company_profile ADD COLUMN IF NOT EXISTS optional_holiday_quota int DEFAULT 2;",
    },
  ];

  for (const col of payrollColumns) {
    try {
      const { error } = await db.from(col.table).select(col.column).limit(1);
      if (
        error &&
        (error.code === "42703" || error.message?.includes("does not exist"))
      ) {
        checks.push({
          id: `col_${col.table}_${col.column}`,
          category: "columns",
          categoryLabel: "Payroll Columns & Migration 0035",
          title: col.title,
          description: col.desc,
          status: "fail",
          details: `Column '${col.column}' is missing on '${col.table}'.`,
          remediationSql: col.sql,
        });
      } else if (error) {
        checks.push({
          id: `col_${col.table}_${col.column}`,
          category: "columns",
          categoryLabel: "Payroll Columns & Migration 0035",
          title: col.title,
          description: col.desc,
          status: "warn",
          details: `Could not verify column '${col.column}' on '${col.table}'.`,
        });
      } else {
        checks.push({
          id: `col_${col.table}_${col.column}`,
          category: "columns",
          categoryLabel: "Payroll Columns & Migration 0035",
          title: col.title,
          description: col.desc,
          status: "pass",
          details: `Column '${col.column}' is active on table '${col.table}'.`,
        });
      }
    } catch (err) {
      checks.push({
        id: `col_${col.table}_${col.column}`,
        category: "columns",
        categoryLabel: "Payroll Columns & Migration 0035",
        title: col.title,
        description: col.desc,
        status: "fail",
        details: errorMessage(err) || "Failed to inspect column.",
        remediationSql: col.sql,
      });
    }
  }

  // Legacy duplicate draft runs block the 0035 exclusion constraint.
  try {
    const { data: runs, error: runsErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status")
      .eq("status", "draft");
    if (runsErr) throw dbError(runsErr, "Could not load payroll runs.");

    const periodCounts = new Map<string, number>();
    for (const r of (runs ?? []) as DraftRunRow[]) {
      const key = `${r.period_start}_${r.period_end}`;
      periodCounts.set(key, (periodCounts.get(key) ?? 0) + 1);
    }
    const duplicatePeriods = Array.from(periodCounts.entries()).filter(
      ([_, count]) => count > 1,
    );

    if (duplicatePeriods.length > 0) {
      checks.push({
        id: "constraint_payroll_runs_duplicates",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "Payroll Overlap Collision Check",
        description:
          "Detects duplicate/overlapping draft runs before applying exclusion constraint (B3)",
        status: "warn",
        details: `Found ${duplicatePeriods.length} overlapping draft payroll period(s) in database. Cleanup required before applying migration 0035.`,
        remediationSql: `DELETE FROM public.payroll_runs
WHERE status = 'draft'
  AND period_start >= '2026-09-01'
  AND period_end <= '2026-09-30'
  AND id NOT IN (
    SELECT id FROM public.payroll_runs
    WHERE period_start >= '2026-09-01' AND period_end <= '2026-09-30'
    ORDER BY created_at DESC
    LIMIT 1
  );`,
      });
    } else {
      checks.push({
        id: "constraint_payroll_runs_duplicates",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "Payroll Overlap Collision Check",
        description:
          "No conflicting duplicate draft runs detected in database (B3)",
        status: "pass",
        details: "Zero overlapping draft payroll periods detected.",
      });
    }
  } catch (err) {
    checks.push({
      id: "constraint_payroll_runs_duplicates",
      category: "constraints",
      categoryLabel: "Constraints & Data Integrity",
      title: "Payroll Overlap Collision Check",
      description:
        "Verify no duplicate draft runs collide with exclusion constraint",
      status: "warn",
      details: errorMessage(err) || "Failed to inspect draft runs.",
    });
  }

  try {
    const { error } = await db
      .from("leave_balances")
      .select("employee_id, code_id, year")
      .limit(1);

    if (error && error.message?.includes("code_id")) {
      checks.push({
        id: "constraint_leave_balances_composite",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "leave_balances Composite Key (F15 / D7)",
        description:
          "Composite key (employee_id, code_id, year) per-code leave tracking",
        status: "fail",
        details:
          "Column 'code_id' missing from leave_balances. Migration 0038 pending.",
        remediationSql:
          "-- Apply migration 0038_wp4_leave_engine.sql to migrate leave_balances to composite PK",
      });
    } else if (error) {
      checks.push({
        id: "constraint_leave_balances_composite",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "leave_balances Composite Key (F15 / D7)",
        description:
          "Composite key (employee_id, code_id, year) per-code leave tracking",
        status: "warn",
        details: "Could not verify leave_balances composite key.",
      });
    } else {
      checks.push({
        id: "constraint_leave_balances_composite",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "leave_balances Composite Key (F15 / D7)",
        description:
          "Composite key (employee_id, code_id, year) per-code leave tracking",
        status: "pass",
        details:
          "leave_balances schema supports composite (employee_id, code_id, year) structure.",
      });
    }
  } catch (err) {
    checks.push({
      id: "constraint_leave_balances_composite",
      category: "constraints",
      categoryLabel: "Constraints & Data Integrity",
      title: "leave_balances Composite Key (F15 / D7)",
      description: "Composite key (employee_id, code_id, year)",
      status: "fail",
      details: errorMessage(err) ?? "",
    });
  }

  try {
    const { data: staleSessions, error: staleSessionsErr } = await db
      .from("work_sessions")
      .select("id")
      .is("check_out_at", null)
      .lt("date", new Date().toISOString().slice(0, 10))
      .limit(5);
    if (staleSessionsErr)
      throw dbError(staleSessionsErr, "Could not load work sessions.");

    if (staleSessions && staleSessions.length > 0) {
      checks.push({
        id: "constraint_stale_work_sessions",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "Unclosed Historical Work Sessions Check",
        description:
          "Identifies past work sessions that missed automatic sweep checkout (Flow 2)",
        status: "warn",
        details: `Detected unclosed past work sessions dating before today.`,
        remediationSql: `UPDATE public.work_sessions
SET check_out_at = date + TIME '18:30:00+05:30', auto_checked_out = true, is_missing_punch = true
WHERE check_out_at IS NULL AND date < CURRENT_DATE;`,
      });
    } else {
      checks.push({
        id: "constraint_stale_work_sessions",
        category: "constraints",
        categoryLabel: "Constraints & Data Integrity",
        title: "Unclosed Historical Work Sessions Check",
        description:
          "All past work sessions have closed timestamps or auto_checked_out flags",
        status: "pass",
        details: "Zero unclosed past sessions detected.",
      });
    }
  } catch {
    checks.push({
      id: "constraint_stale_work_sessions",
      category: "constraints",
      categoryLabel: "Constraints & Data Integrity",
      title: "Unclosed Historical Work Sessions Check",
      description:
        "Identifies past work sessions that missed automatic sweep checkout (Flow 2)",
      status: "warn",
      details: "Could not inspect past work sessions.",
    });
  }

  try {
    const { data: _hrCheck, error } = await db.rpc("has_role", {
      _user_id: userId,
      _role: "hr_admin",
    });
    if (error) {
      checks.push({
        id: "rpc_has_role",
        category: "triggers",
        categoryLabel: "Security Triggers & Functions",
        title: "Function has_role()",
        description:
          "Postgres RPC function checking user role membership with active status filter",
        status: "fail",
        details: "Function has_role() returned an error.",
        remediationSql:
          "-- Apply migration 0036_wp3_access_control.sql or 0042_wp5_alumni_and_security.sql",
      });
    } else {
      checks.push({
        id: "rpc_has_role",
        category: "triggers",
        categoryLabel: "Security Triggers & Functions",
        title: "Function has_role()",
        description:
          "Postgres RPC function checking user role membership with active status filter",
        status: "pass",
        details: "Function has_role() responded.",
      });
    }
  } catch (err) {
    checks.push({
      id: "rpc_has_role",
      category: "triggers",
      categoryLabel: "Security Triggers & Functions",
      title: "Function has_role()",
      description: "Postgres RPC function checking user role membership",
      status: "fail",
      details: errorMessage(err) ?? "",
    });
  }

  try {
    const { error } = await db.rpc("mark_first_login");
    if (
      error &&
      (error.code === "PGRST202" ||
        error.code === "42883" ||
        error.message?.includes("does not exist"))
    ) {
      checks.push({
        id: "rpc_mark_first_login",
        category: "triggers",
        categoryLabel: "Security Triggers & Functions",
        title: "Function mark_first_login()",
        description:
          "Postgres RPC function transitioning pending employees on initial authentication",
        status: "fail",
        details: "Function mark_first_login() is missing.",
        remediationSql:
          "-- Apply migration 0036_wp3_access_control.sql to install mark_first_login()",
      });
    } else if (error) {
      checks.push({
        id: "rpc_mark_first_login",
        category: "triggers",
        categoryLabel: "Security Triggers & Functions",
        title: "Function mark_first_login()",
        description:
          "Postgres RPC function transitioning pending employees on initial authentication",
        status: "warn",
        details: "Could not verify mark_first_login().",
      });
    } else {
      checks.push({
        id: "rpc_mark_first_login",
        category: "triggers",
        categoryLabel: "Security Triggers & Functions",
        title: "Function mark_first_login()",
        description:
          "Postgres RPC function transitioning pending employees on initial authentication",
        status: "pass",
        details: "Function mark_first_login() installed and responsive.",
      });
    }
  } catch {
    checks.push({
      id: "rpc_mark_first_login",
      category: "triggers",
      categoryLabel: "Security Triggers & Functions",
      title: "Function mark_first_login()",
      description:
        "Postgres RPC function transitioning pending employees on initial authentication",
      status: "warn",
      details: "Could not verify mark_first_login().",
    });
  }

  try {
    const { error } = await supabase
      .from("company_profile")
      .select("gstin, pan, cin")
      .limit(1);

    if (
      error &&
      (error.code === "42501" || /permission denied/i.test(error.message ?? ""))
    ) {
      checks.push({
        id: "rls_company_profile_tax_masking",
        category: "rls",
        categoryLabel: "Row-Level Security & Policies",
        title: "Tax Identifiers Masking (company_profile)",
        description:
          "Sensitive statutory identifiers (GSTIN, PAN, CIN) revoked from browser role",
        status: "pass",
        details:
          "Direct client access correctly refused by database column permissions.",
      });
    } else if (error) {
      checks.push({
        id: "rls_company_profile_tax_masking",
        category: "rls",
        categoryLabel: "Row-Level Security & Policies",
        title: "Tax Identifiers Masking (company_profile)",
        description:
          "Sensitive statutory identifiers (GSTIN, PAN, CIN) revoked from browser role",
        status: "warn",
        details: "Could not verify tax identifier column permissions.",
      });
    } else {
      checks.push({
        id: "rls_company_profile_tax_masking",
        category: "rls",
        categoryLabel: "Row-Level Security & Policies",
        title: "Tax Identifiers Masking (company_profile)",
        description:
          "Sensitive statutory identifiers (GSTIN, PAN, CIN) revoked from browser role",
        status: "warn",
        details:
          "Tax identifiers were readable by browser role. Verify REVOKE SELECT on sensitive columns.",
        remediationSql:
          "REVOKE SELECT (gstin, pan, cin) ON public.company_profile FROM authenticated;",
      });
    }
  } catch {
    checks.push({
      id: "rls_company_profile_tax_masking",
      category: "rls",
      categoryLabel: "Row-Level Security & Policies",
      title: "Tax Identifiers Masking (company_profile)",
      description:
        "Sensitive statutory identifiers (GSTIN, PAN, CIN) revoked from browser role",
      status: "warn",
      details: "Could not verify tax identifier column permissions.",
    });
  }

  if (migrations) checks.push(await checkAppliedMigrations(db, migrations));

  const passed = checks.filter((c) => c.status === "pass").length;
  const failed = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;

  return {
    timestamp: new Date().toISOString(),
    // A warning with no fix script is a check that could not run, which proves nothing.
    isHealthy:
      failed === 0 &&
      !checks.some((c) => c.status === "warn" && !c.remediationSql),
    summary: {
      total: checks.length,
      passed,
      failed,
      warnings,
    },
    checks,
  };
}
