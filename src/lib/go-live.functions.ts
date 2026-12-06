import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireOrgPermission } from "@/lib/authz.server";
import type { JobRun } from "@/lib/cron-health";
import {
  GO_LIVE_JOBS,
  evaluateReadiness,
  type ReadinessCheck,
  type ReadinessSnapshot,
} from "@/lib/go-live";
import { financialYearOf } from "@/lib/tax-declarations";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type GoLiveReadiness = {
  generatedAt: string;
  checks: ReadinessCheck[];
};

/**
 * The query builder the readiness reads start from. Tables are named at run time here, so the
 * client is the schema-free SupabaseClient rather than the generated Database type.
 */
const selectRows = (db: SupabaseClient, table: string, columns: string) =>
  db.from(table).select(columns);

type Query = ReturnType<typeof selectRows>;

/** The company_profile columns the readiness checks read. */
type CompanyProfile = {
  legal_name: string | null;
  address_line1: string | null;
  pan: string | null;
  tan: string | null;
  payslip_title: string | null;
  logo_url: string | null;
  logo_pdf_url: string | null;
};

const DENIED =
  "You need the system health permission to view go-live readiness.";
const PAGE = 1000;
const PAYROLL_CONFIRM_PERMISSIONS = ["payroll.publish", "fnf.settle"];
const ELEVATED_PERMISSIONS = [
  "payroll.run",
  "payroll.publish",
  "fnf.settle",
  "salary.view",
  "salary.edit",
  "roles.assign",
  "settings.manage",
  "system.health",
  "audit.view",
];

async function admin(): Promise<SupabaseClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Reads every row, a page at a time, so a large table is never silently cut at 1000 rows. */
async function all<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  filter?: (q: Query) => Query,
  orderBy: string[] = ["id"],
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = selectRows(db, table, columns);
    if (filter) q = filter(q);
    for (const column of orderBy) q = q.order(column, { ascending: true });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function one<T>(db: SupabaseClient, table: string, columns: string) {
  const { data, error } = await db.from(table).select(columns).limit(1);
  if (error) throw new Error(`${table}: ${error.message}`);
  return ((data ?? [])[0] ?? null) as T | null;
}

/** One cron_job_runs read: the rows, or the database error. */
type JobRunQueryResult = {
  data: unknown[] | null;
  error: { message: string } | null;
};

async function jobRuns(db: SupabaseClient): Promise<JobRun[]> {
  const columns = "job_name, status, started_at, error_message";
  const latest = (
    jobName: string,
    status?: string,
  ): PromiseLike<JobRunQueryResult> => {
    const base = db
      .from("cron_job_runs")
      .select(columns)
      .eq("job_name", jobName);
    return (status ? base.eq("status", status) : base)
      .order("started_at", { ascending: false })
      .limit(1);
  };
  const results = await Promise.all(
    GO_LIVE_JOBS.flatMap((job) => [
      latest(job.name),
      latest(job.name, "success"),
    ]),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(`cron_job_runs: ${failed.error.message}`);
  return results.flatMap((r) => (r.data ?? []) as JobRun[]);
}

type Emp = {
  id: string;
  name: string;
  user_id: string | null;
  team_id: string | null;
  location_id: string | null;
  join_date: string | null;
  base_salary: number | null;
  tax_regime: string | null;
  tax_regime_declared_at: string | null;
  reporting_manager_id: string | null;
  active: boolean;
  is_archived: boolean;
  deleted_at: string | null;
};

export async function gatherSnapshot(
  db: SupabaseClient,
): Promise<ReadinessSnapshot> {
  const today = getTodayInIst();
  const year = Number(today.slice(0, 4));
  const fy = financialYearOf(today);

  const [
    employees,
    userRoles,
    rolePerms,
    teams,
    managerTeams,
    profile,
    locations,
    holidays,
    salaryRules,
    leaveRules,
    codes,
    chains,
    balances,
    declarations,
    secrets,
    baseUrl,
    templates,
    retention,
    runs,
    runRows,
  ] = await Promise.all([
    all<Emp>(
      db,
      "employees",
      "id, name, user_id, team_id, location_id, join_date, base_salary, tax_regime, tax_regime_declared_at, reporting_manager_id, active, is_archived, deleted_at",
    ),
    all<{ user_id: string; role: string }>(
      db,
      "user_roles",
      "id, user_id, role",
    ),
    all<{ role_key: string; permission_key: string }>(
      db,
      "role_permissions",
      "role_key, permission_key",
      undefined,
      ["role_key", "permission_key"],
    ),
    all<{ id: string; name: string; lead_employee_id: string | null }>(
      db,
      "teams",
      "id, name, lead_employee_id",
    ),
    all<{ manager_employee_id: string }>(
      db,
      "manager_teams",
      "id, manager_employee_id",
    ),
    one<CompanyProfile>(
      db,
      "company_profile",
      "legal_name, address_line1, pan, tan, payslip_title, logo_url, logo_pdf_url",
    ),
    all<{ id: string; name: string }>(db, "locations", "id, name", (q) =>
      q.eq("active", true),
    ),
    all<{ location_id: string | null }>(
      db,
      "company_holidays",
      "id, location_id",
      (q) => q.eq("year", year),
    ),
    all<{
      week_off_pattern: string | null;
      custom_week_off_days: number[] | null;
    }>(db, "salary_rules", "id, week_off_pattern, custom_week_off_days"),
    all<{ code_id: string; requires_balance_check: boolean }>(
      db,
      "leave_rules",
      "id, code_id, requires_balance_check",
    ),
    all<{
      id: string;
      short_code: string;
      label: string;
      requires_approval: boolean;
    }>(
      db,
      "attendance_codes",
      "id, short_code, label, requires_approval",
      (q) => q.eq("archived", false),
    ),
    all<{
      code_id: string;
      team_id: string | null;
      approval_chain_stages: { id: string }[];
    }>(
      db,
      "approval_chains",
      "id, code_id, team_id, approval_chain_stages(id)",
    ),
    all<{ employee_id: string; code_id: string }>(
      db,
      "leave_balances",
      "id, employee_id, code_id",
      (q) => q.eq("year", year),
    ),
    all<{ employee_id: string }>(
      db,
      "employee_tax_declarations",
      "id, employee_id",
      (q) => q.eq("financial_year", fy),
    ),
    all<{ name: string }>(db, "cron_secrets", "name", undefined, ["name"]),
    db
      .from("app_config")
      .select("value")
      .eq("key", "app_base_url")
      .maybeSingle(),
    db
      .from("notification_templates")
      .select("id", { count: "exact", head: true }),
    db
      .from("retention_policies")
      .select("record_type", { count: "exact", head: true }),
    jobRuns(db),
    all<{
      period_start: string;
      period_end: string;
      prepared_by_user_id: string | null;
    }>(
      db,
      "payroll_runs",
      "id, period_start, period_end, prepared_by_user_id",
      (q) =>
        q
          .in("status", ["finalized", "published"])
          .is("prepared_by_user_id", null),
    ),
  ]);
  for (const r of [baseUrl, templates, retention]) {
    if (r.error) throw dbError(r.error, "Could not load retention policies.");
  }

  const isActive = (e: Emp) => e.active && !e.is_archived && !e.deleted_at;
  const active = employees.filter(isActive);
  const byUser = new Map(
    employees.filter((e) => e.user_id).map((e) => [e.user_id as string, e]),
  );
  const empById = new Map(employees.map((e) => [e.id, e]));
  const names = (list: Emp[]) => list.map((e) => e.name);

  const rolesWith = (perms: string[]) =>
    new Set(
      rolePerms
        .filter((p) => perms.includes(p.permission_key))
        .map((p) => p.role_key),
    );
  const confirmRoles = rolesWith(PAYROLL_CONFIRM_PERMISSIONS);
  const elevatedRoles = rolesWith(ELEVATED_PERMISSIONS);

  const activeUsersWith = (roleOk: (r: string) => boolean): string[] => {
    const seen = new Map<string, string>();
    for (const ur of userRoles) {
      const e = byUser.get(ur.user_id);
      if (e && isActive(e) && roleOk(ur.role)) seen.set(ur.user_id, e.name);
    }
    return [...seen.values()];
  };

  const managedEmployeeIds = new Set(
    managerTeams.map((m) => m.manager_employee_id),
  );
  const managerUserIds = new Set(
    userRoles.filter((r) => r.role === "manager").map((r) => r.user_id),
  );
  const managersWithoutTeam = [...managerUserIds]
    .map((id) => byUser.get(id))
    .filter(
      (e): e is Emp => !!e && isActive(e) && !managedEmployeeIds.has(e.id),
    )
    .map((e) => e.name);

  const deactivated = new Set<string>();
  for (const ur of userRoles) {
    const e = byUser.get(ur.user_id);
    if (e && !isActive(e) && elevatedRoles.has(ur.role))
      deactivated.add(e.name);
  }

  const leadByTeam = new Map(teams.map((t) => [t.id, t.lead_employee_id]));
  const hasApprover = (e: Emp) => {
    if (e.reporting_manager_id && e.reporting_manager_id !== e.id) {
      const m = empById.get(e.reporting_manager_id);
      if (m && isActive(m)) return true;
    }
    const lead = e.team_id ? leadByTeam.get(e.team_id) : null;
    if (lead && lead !== e.id) {
      const l = empById.get(lead);
      return !!l && isActive(l);
    }
    return false;
  };

  const declared = new Set(declarations.map((d) => d.employee_id));

  const approvalCodes = codes.filter((c) => c.requires_approval);
  const covered = new Set(
    chains
      .filter(
        (c) => c.team_id === null && (c.approval_chain_stages ?? []).length > 0,
      )
      .map((c) => c.code_id),
  );

  const balanceCodeIds = [
    ...new Set(
      leaveRules.filter((r) => r.requires_balance_check).map((r) => r.code_id),
    ),
  ];
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const haveBalance = new Set(
    balances.map((b) => `${b.employee_id}|${b.code_id}`),
  );
  const missingBalances: string[] = [];
  for (const e of active) {
    for (const codeId of balanceCodeIds) {
      const code = codeById.get(codeId);
      if (code && !haveBalance.has(`${e.id}|${codeId}`)) {
        missingBalances.push(`${e.name} - ${code.short_code}`);
      }
    }
  }

  const weekOffRuleCount = salaryRules.filter(
    (r) =>
      !!r.week_off_pattern &&
      (r.week_off_pattern !== "custom" ||
        (r.custom_week_off_days ?? []).length > 0),
  ).length;

  return {
    today,
    year,
    now: new Date().toISOString(),
    access: {
      activeAdmins: activeUsersWith((r) => r === "admin"),
      payrollConfirmers: activeUsersWith((r) => confirmRoles.has(r)),
      teamsWithoutLead: teams
        .filter((t) => !t.lead_employee_id)
        .map((t) => t.name),
      managersWithoutTeam,
      deactivatedWithElevatedRole: [...deactivated],
    },
    people: {
      activeCount: active.length,
      missingJoinDate: names(active.filter((e) => !e.join_date)),
      missingTeam: names(active.filter((e) => !e.team_id)),
      missingLocation: names(active.filter((e) => !e.location_id)),
      missingBaseSalary: names(
        active.filter(
          (e) => e.base_salary == null || Number(e.base_salary) <= 0,
        ),
      ),
      missingTaxRegime: names(
        active.filter(
          (e) =>
            !e.tax_regime && !e.tax_regime_declared_at && !declared.has(e.id),
        ),
      ),
      missingApprover: names(active.filter((e) => !hasApprover(e))),
    },
    company: {
      legalName: profile?.legal_name ?? null,
      address: profile?.address_line1 ?? null,
      pan: profile?.pan ?? null,
      tan: profile?.tan ?? null,
      payslipTemplate: profile?.payslip_title ?? null,
      hasLogo: !!(profile?.logo_url || profile?.logo_pdf_url),
    },
    calendar: {
      activeLocations: locations,
      holidayLocationIds: holidays.map((h) => h.location_id),
      weekOffRuleCount,
      leaveRuleCount: leaveRules.length,
      approvalCodesWithoutChain: approvalCodes
        .filter((c) => !covered.has(c.id))
        .map((c) => `${c.short_code} - ${c.label}`),
      missingBalances,
    },
    operations: {
      cronSecretNames: secrets.map((s) => s.name),
      jobRuns: runs,
      appBaseUrl: (baseUrl.data?.value as string | undefined) ?? null,
      notificationTemplateCount: templates.count ?? 0,
    },
    safety: {
      retentionPolicyCount: retention.count ?? 0,
      runsWithoutPreparer: runRows.map(
        (r) => `${r.period_start} to ${r.period_end}`,
      ),
    },
  };
}

/** Read-only snapshot of cutover readiness. No audit row: it changes nothing. */
export const getGoLiveReadiness = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GoLiveReadiness> => {
    await requireOrgPermission(context.supabase, "system.health", DENIED);
    const snapshot = await gatherSnapshot(await admin());
    return {
      generatedAt: new Date().toISOString(),
      checks: evaluateReadiness(snapshot),
    };
  });
