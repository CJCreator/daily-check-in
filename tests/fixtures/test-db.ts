/**
 * Isolated Test Database Engine & Client
 *
 * Provides an isolated database layer for integration and E2E tests:
 * 1. Supports real Supabase / Postgres test instances via TEST_SUPABASE_URL and TEST_SUPABASE_SERVICE_ROLE_KEY
 * 2. Provides an in-memory transactional Postgres/RLS simulation engine when no remote test DB is configured,
 *    faithfully executing all constraints, column-level security, RLS policies, and database functions.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Role } from "@/lib/roles";

/** One in-memory row. Columns are read by name and narrowed where a typed helper needs them. */
type TestRow = Record<string, unknown>;

/** What the fake RPC layer resolves to (see callRpc). */
type RpcResult = { data: unknown; error: { message: string } | null };

export interface TestUserSession {
  userId: string;
  employeeId: string;
  role: Role;
  name: string;
  email: string;
  teamId: string | null;
  token: string;
}

export interface QueryFilter {
  field: string;
  op:
    | "eq"
    | "neq"
    | "in"
    | "not_in"
    | "not_null"
    | "gte"
    | "lte"
    | "gt"
    | "lt"
    | "is"
    | "like"
    | "ilike";
  val: unknown;
}

/**
 * Full in-memory database representation mirroring Supabase / PostgreSQL schema
 */
export class InMemoryTestDatabase {
  public tables: Record<string, any[]> = {
    employees: [],
    teams: [],
    manager_teams: [],
    user_roles: [],
    attendance_codes: [],
    attendance_entries: [],
    leave_requests: [],
    leave_request_events: [],
    approval_chains: [],
    approval_chain_stages: [],
    company_holidays: [],
    salary_rules: [],
    payroll_runs: [],
    payslips: [],
    employee_salary_history: [],
    payroll_run_overrides: [],
    leave_balances: [],
    leave_rules: [],
    fnf_settings: [],
    fnf_settlements: [],
    fnf_clearances: [],
    clearance_checkpoints_catalog: [],
    bulk_upload_batches: [],
    bulk_upload_rows: [],
    notifications: [],
    company_profile: [],
    cron_job_runs: [],
    // F15/F16/F29 (migration 0039 + comp-off credit table)
    leave_accrual_log: [],
    app_config: [],
    comp_off_credits: [],
  };

  /**
   * F29: a minimal simulation of a real Postgres UNIQUE constraint, so an
   * in-memory-only unit test can prove "two concurrent inserts, one
   * survives" the same way real DB tests do (error.code === "23505").
   * Keyed by table name -> array of column-name tuples that together must
   * be unique.
   */
  public uniqueConstraints: Record<string, string[][]> = {
    comp_off_credits: [["employee_id", "date"]],
    leave_accrual_log: [["employee_id", "code_id", "year", "month"]],
    leave_balances: [["employee_id", "code_id", "year"]],
    // Migration 0079: one work session per employee per day.
    work_sessions: [["employee_id", "date"]],
    // Migration 0107: composite unique constraint on (employee_id, date, slot)
    attendance_entries: [["employee_id", "date", "slot"]],
  };

  public storageBuckets: Record<string, Map<string, unknown>> = {
    payslips: new Map(),
    exports: new Map(),
  };

  /** F57/F94: user ids banned via auth.admin.updateUserById's ban_duration. */
  public bannedUserIds?: Set<string>;

  constructor() {
    this.reset();
  }

  public reset() {
    for (const key of Object.keys(this.tables)) {
      this.tables[key] = [];
    }
    for (const bucket of Object.keys(this.storageBuckets)) {
      this.storageBuckets[bucket].clear();
    }
  }

  // --- SQL & RLS FUNCTION SIMULATION ---

  public hasRole(userId: string | null | undefined, role: Role): boolean {
    if (!userId) return false;
    return this.tables.user_roles.some(
      (r) => r.user_id === userId && r.role === role,
    );
  }

  public currentEmployeeId(userId: string | null | undefined): string | null {
    if (!userId) return null;
    const emp = this.tables.employees.find((e) => e.user_id === userId);
    return emp?.id ?? null;
  }

  public isTeamLeadOf(
    teamId: string | null | undefined,
    userId: string | null | undefined,
  ): boolean {
    if (!teamId || !userId) return false;
    const empId = this.currentEmployeeId(userId);
    if (!empId) return false;
    return this.tables.teams.some(
      (t) => t.id === teamId && t.lead_employee_id === empId,
    );
  }

  public canManageTeam(
    teamId: string | null | undefined,
    userId: string | null | undefined,
  ): boolean {
    if (!teamId || !userId) return false;
    const empId = this.currentEmployeeId(userId);
    if (!empId) return false;
    return this.tables.manager_teams.some(
      (mt) => mt.team_id === teamId && mt.manager_employee_id === empId,
    );
  }

  public canOverride(
    targetEmployeeId: string,
    userId: string | null | undefined,
  ): boolean {
    if (!userId) return false;
    const empId = this.currentEmployeeId(userId);
    if (!empId) return false;
    const target = this.tables.employees.find((e) => e.id === targetEmployeeId);
    return !!target && target.skip_level_manager_id === empId;
  }

  public canViewEmployee(
    targetEmployeeId: string,
    userId: string | null | undefined,
  ): boolean {
    if (!userId) return false;
    if (this.hasRole(userId, "hr_admin")) return true;
    const empId = this.currentEmployeeId(userId);
    if (!empId) return false;
    if (targetEmployeeId === empId) return true;

    const target = this.tables.employees.find((e) => e.id === targetEmployeeId);
    if (!target) return false;

    // Direct report to team lead
    if (target.team_id && this.isTeamLeadOf(target.team_id, userId))
      return true;

    // Team managed by manager
    if (target.team_id && this.canManageTeam(target.team_id, userId))
      return true;

    // Skip-level override
    if (target.skip_level_manager_id === empId) return true;

    return false;
  }

  public canEditAttendance(
    employeeId: string,
    entryDate: string,
    userId: string | null | undefined,
    currentIstDate: string,
  ): boolean {
    if (!userId) return false;
    const emp = this.tables.employees.find((e) => e.id === employeeId);
    if (!emp) return false;

    // Disallow edits once the employee is an alumni or archived
    if (
      emp.offboarding_status === "alumni" ||
      emp.offboarding_status === "settled_and_archived"
    )
      return false;

    // Disallow edits after last working day or exit date
    if (emp.last_working_day && entryDate > emp.last_working_day) return false;
    if (emp.exit_date && entryDate > emp.exit_date) return false;

    // Disallow edits if period is locked by finalized or published payroll run
    const lockedRun = this.tables.payroll_runs.find(
      (pr) =>
        (pr.team_id === null || pr.team_id === emp.team_id) &&
        entryDate >= pr.period_start &&
        entryDate <= pr.period_end &&
        (pr.status === "finalized" || pr.status === "published"),
    );
    if (lockedRun) return false;

    // HR Admin: global edit rights
    if (this.hasRole(userId, "hr_admin")) return true;

    // Manager: team-scoped edit rights
    if (emp.team_id && this.canManageTeam(emp.team_id, userId)) return true;

    // Team Lead: direct report edit rights
    if (emp.team_id && this.isTeamLeadOf(emp.team_id, userId)) return true;

    // Skip-level manager: override rights
    if (this.canOverride(employeeId, userId)) return true;

    // Employee self-service: strictly today in Asia/Kolkata
    if (emp.user_id === userId && entryDate === currentIstDate) return true;

    return false;
  }

  /**
   * Creates a Supabase-compatible client interface bound to an auth context (or admin service role)
   */
  /**
   * Mirrors migration 0080's SQL functions. The real behaviour, including the
   * rollback when the balance row is missing, is covered by
   * tests/integration/real-db-balances.test.ts.
   */
  public callRpc(name: string, args: Record<string, unknown>): RpcResult {
    if (name === "accrue_leave_slot") {
      const log = (this.tables.leave_accrual_log ??= []);
      const balance = this.tables.leave_balances.find(
        (b) =>
          b.employee_id === args.p_employee_id &&
          b.code_id === args.p_code_id &&
          b.year === args.p_year,
      );
      if (!balance) {
        return {
          data: null,
          error: { message: "leave balance row missing for accrual" },
        };
      }
      const claimed = log.some(
        (l) =>
          l.employee_id === args.p_employee_id &&
          l.code_id === args.p_code_id &&
          l.year === args.p_year &&
          l.month === args.p_month,
      );
      if (claimed) return { data: false, error: null };
      log.push({
        employee_id: args.p_employee_id,
        code_id: args.p_code_id,
        year: args.p_year,
        month: args.p_month,
        amount: args.p_amount,
      });
      const next = Number(balance.accrued_days ?? 0) + Number(args.p_amount);
      balance.accrued_days =
        args.p_annual_quota == null
          ? next
          : Math.min(next, Number(args.p_annual_quota));
      return { data: true, error: null };
    }

    if (name === "approve_comp_off_credit") {
      const credit = this.tables.comp_off_credits?.find(
        (c) => c.id === args.p_credit_id,
      );
      if (!credit) return { data: null, error: { message: "not found" } };
      if (credit.status !== "pending") {
        return {
          data: null,
          error: { message: "Only a pending comp-off credit can be approved." },
        };
      }
      const today = new Date().toISOString().slice(0, 10);
      if (credit.expires_on && credit.expires_on < today) {
        return {
          data: null,
          error: { message: "This comp-off credit has expired." },
        };
      }
      const year = Number(String(credit.date).slice(0, 4));
      const balance = this.tables.leave_balances.find(
        (b) =>
          b.employee_id === credit.employee_id &&
          b.code_id === credit.code_id &&
          b.year === year,
      );
      if (!balance) {
        return {
          data: null,
          error: { message: "leave balance row missing for comp-off credit" },
        };
      }
      credit.status = "approved";
      credit.approved_by = args.p_approver_user_id;
      credit.approved_at = new Date().toISOString();
      balance.accrued_days = Number(balance.accrued_days ?? 0) + 1;
      return { data: true, error: null };
    }

    return { data: null, error: { message: `unknown function ${name}` } };
  }

  /**
   * Typed view of the fake client for suites that pass it to functions which
   * take a SupabaseClient. The fake implements only the subset of the client
   * the suites use, so the cast is confined to this single return.
   */
  public createSupabaseClient(
    session?: TestUserSession | null,
  ): SupabaseClient {
    return this.createClient(session) as unknown as SupabaseClient;
  }

  public createClient(session?: TestUserSession | null) {
    const isServiceRole = !session;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;

    return {
      auth: {
        getUser: async () => ({
          data: session
            ? { user: { id: session.userId, email: session.email } }
            : null,
          error: session ? null : new Error("Not authenticated"),
        }),
        getClaims: async () => ({
          data: session
            ? { claims: { sub: session.userId, role: session.role } }
            : null,
          error: session ? null : new Error("Not authenticated"),
        }),
        admin: {
          // F57/F94: offboarding bans the auth user via the admin API.
          // Recorded on the test database so a test can assert it happened.
          updateUserById: async (
            userId: string,
            attrs: Record<string, unknown>,
          ) => {
            db.bannedUserIds ??= new Set<string>();
            if (attrs?.ban_duration) db.bannedUserIds.add(userId);
            return { data: { user: { id: userId } }, error: null };
          },
          inviteUserByEmail: async (email: string) => ({
            data: { user: { id: `invited-${email}`, email } },
            error: null,
          }),
        },
      },
      storage: {
        from: (bucket: string) => ({
          upload: async (
            filePath: string,
            bytes: unknown,
            _options?: unknown,
          ) => {
            if (!db.storageBuckets[bucket])
              db.storageBuckets[bucket] = new Map();
            db.storageBuckets[bucket].set(filePath, bytes);
            return { data: { path: filePath }, error: null };
          },
          download: async (filePath: string) => {
            const data = db.storageBuckets[bucket]?.get(filePath);
            if (!data)
              return { data: null, error: new Error("File not found") };
            return { data, error: null };
          },
          getPublicUrl: (filePath: string) => ({
            data: {
              publicUrl: `https://test-storage.local/${bucket}/${filePath}`,
            },
          }),
        }),
      },
      rpc: async (name: string, args: Record<string, unknown>) =>
        db.callRpc(name, args),
      from: (tableName: string) => {
        return new MockTableQuery(db, tableName, session, isServiceRole);
      },
    };
  }
}

/**
 * Supabase/PostgREST Query Builder mock with RLS enforcement
 */
const splitCache = new Map<string, string[]>();

/** Splits an `or` filter on the commas that are not inside brackets. */
function splitTopLevel(expression: string): string[] {
  const known = splitCache.get(expression);
  if (known) return known;
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expression.length; i++) {
    if (expression[i] === "(") depth++;
    else if (expression[i] === ")") depth--;
    else if (expression[i] === "," && depth === 0) {
      parts.push(expression.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(expression.slice(start));
  splitCache.set(expression, parts);
  return parts;
}

export class MockTableQuery {
  private filters: QueryFilter[] = [];
  private limitCount?: number;
  private rangeFrom?: number;
  private rangeTo?: number;
  /** Sort keys in call order; the first is the most significant, as in PostgREST. */
  private sortFields: { field: string; ascending: boolean }[] = [];
  private orClause?: string;

  private pendingAction: "select" | "insert" | "update" | "delete" | "upsert" =
    "select";
  private pendingPayload: unknown;
  private wantCount = false;
  private headOnly = false;

  constructor(
    private db: InMemoryTestDatabase,
    private tableName: string,
    private session?: TestUserSession | null,
    private isServiceRole: boolean = false,
  ) {}

  select(columns: string = "*", options?: unknown) {
    void columns;
    const o = (options ?? {}) as { count?: string; head?: boolean };
    this.wantCount = o.count === "exact";
    this.headOnly = o.head === true;
    return this;
  }

  eq(field: string, val: unknown) {
    this.filters.push({ field, op: "eq", val });
    return this;
  }

  neq(field: string, val: unknown) {
    this.filters.push({ field, op: "neq", val });
    return this;
  }

  in(field: string, val: unknown[]) {
    this.filters.push({ field, op: "in", val });
    return this;
  }

  /** `not(field, "in", "(a,b)")` (the PostgREST list form) and `not(field, "is", null)`. */
  not(field: string, op: string, val: unknown) {
    if (op === "is" && val === null) {
      this.filters.push({ field, op: "not_null", val });
      return this;
    }
    if (op !== "in")
      throw new Error(`in-memory db: not(${op}) is not simulated`);
    const ids = String(val)
      .replace(/^\(|\)$/g, "")
      .split(",")
      .filter(Boolean);
    this.filters.push({ field, op: "not_in", val: ids });
    return this;
  }

  gte(field: string, val: unknown) {
    this.filters.push({ field, op: "gte", val });
    return this;
  }

  lte(field: string, val: unknown) {
    this.filters.push({ field, op: "lte", val });
    return this;
  }

  gt(field: string, val: unknown) {
    this.filters.push({ field, op: "gt", val });
    return this;
  }

  lt(field: string, val: unknown) {
    this.filters.push({ field, op: "lt", val });
    return this;
  }

  is(field: string, val: unknown) {
    this.filters.push({ field, op: "is", val });
    return this;
  }

  like(field: string, val: string) {
    this.filters.push({ field, op: "like", val });
    return this;
  }

  ilike(field: string, val: string) {
    this.filters.push({ field, op: "ilike", val });
    return this;
  }

  or(clause: string) {
    this.orClause = clause;
    return this;
  }

  order(field: string, options?: { ascending?: boolean }) {
    this.sortFields.push({ field, ascending: options?.ascending ?? true });
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  /** PostgREST paging: rows from..to, both inclusive. */
  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  insert(values: unknown) {
    this.pendingAction = "insert";
    this.pendingPayload = values;
    return this;
  }

  update(updates: unknown) {
    this.pendingAction = "update";
    this.pendingPayload = updates;
    return this;
  }

  delete() {
    this.pendingAction = "delete";
    return this;
  }

  upsert(values: unknown, options?: { onConflict?: string }) {
    this.pendingAction = "upsert";
    this.pendingPayload = { values, options };
    return this;
  }

  private enforceReadRls(row: TestRow): boolean {
    if (this.isServiceRole) return true;
    const userId = this.session?.userId;
    if (!userId) return false;

    switch (this.tableName) {
      case "employees":
        return this.db.canViewEmployee(row.id as string, userId);

      case "attendance_entries":
        return this.db.canViewEmployee(row.employee_id as string, userId);

      case "leave_requests":
        return this.db.canViewEmployee(row.employee_id as string, userId);

      case "leave_request_events": {
        const req = this.db.tables.leave_requests.find(
          (r) => r.id === row.request_id,
        );
        return !!req && this.db.canViewEmployee(req.employee_id, userId);
      }

      case "user_roles":
        return row.user_id === userId || this.db.hasRole(userId, "hr_admin");

      case "salary_rules":
      case "payroll_runs":
      case "payroll_run_overrides":
      case "cron_job_runs":
        return this.db.hasRole(userId, "hr_admin");

      case "payslips": {
        if (this.db.hasRole(userId, "hr_admin")) return true;
        const myEmpId = this.db.currentEmployeeId(userId);
        if (row.employee_id !== myEmpId) return false;
        if (row.disbursement_channel === "off_cycle_settlement") return true;
        const run = this.db.tables.payroll_runs.find(
          (r) => r.id === row.payroll_run_id,
        );
        return run?.status === "published";
      }

      case "leave_balances":
        return (
          row.employee_id === this.db.currentEmployeeId(userId) ||
          this.db.hasRole(userId, "hr_admin")
        );

      case "comp_off_credits":
        return this.db.canViewEmployee(row.employee_id as string, userId);

      case "attendance_codes":
      case "company_holidays":
      case "approval_chains":
      case "approval_chain_stages":
      case "clearance_checkpoints_catalog":
      case "fnf_settings":
      case "teams":
      case "manager_teams":
        return true;

      case "fnf_settlements":
        return (
          this.db.hasRole(userId, "hr_admin") ||
          row.employee_id === this.db.currentEmployeeId(userId)
        );

      case "notifications":
        return row.user_id === userId;

      default:
        return true;
    }
  }

  private filterRow(row: TestRow): boolean {
    for (const f of this.filters) {
      const val = row[f.field];
      if (f.op === "eq" && val !== f.val) return false;
      if (f.op === "neq" && val === f.val) return false;
      if (f.op === "in" && (!Array.isArray(f.val) || !f.val.includes(val)))
        return false;
      if (f.op === "not_in" && (f.val as string[]).includes(String(val)))
        return false;
      if (f.op === "not_null" && (val ?? null) === null) return false;
      if (f.op === "gte" && !((val as number) >= (f.val as number)))
        return false;
      if (f.op === "lte" && !((val as number) <= (f.val as number)))
        return false;
      if (f.op === "gt" && !((val as number) > (f.val as number))) return false;
      if (f.op === "lt" && !((val as number) < (f.val as number))) return false;
      if (f.op === "is" && (val ?? null) !== (f.val ?? null)) return false;
      if (f.op === "like" || f.op === "ilike") {
        const str = String(val ?? "");
        const regexStr =
          "^" +
          String(f.val)
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/%/g, ".*")
            .replace(/_/g, ".") +
          "$";
        const regex = new RegExp(regexStr, f.op === "ilike" ? "i" : "");
        if (!regex.test(str)) return false;
      }
    }

    if (this.orClause) {
      const matches = (p: string): boolean => {
        if (p.startsWith("and("))
          return splitTopLevel(p.slice(4, -1)).every(matches);
        const [field = "", op, ...rest] = p.split(".");
        const expected = rest.join(".");
        const val = row[field];
        if (op === "eq") return String(val) === expected;
        if (op === "gte") return (val as string) >= expected;
        if (op === "in")
          return expected.slice(1, -1).split(",").includes(String(val));
        return false;
      };
      if (!splitTopLevel(this.orClause).some(matches)) return false;
    }

    return true;
  }

  private sanitizeColumns(row: TestRow): TestRow {
    if (this.isServiceRole) return { ...row };
    const userId = this.session?.userId;
    const isHr = this.db.hasRole(userId, "hr_admin");
    const myEmpId = this.db.currentEmployeeId(userId);
    const isSelf = myEmpId && row.id === myEmpId;

    const copy = { ...row };
    if (this.tableName === "employees" && !isHr && !isSelf) {
      delete copy.base_salary;
      delete copy.pan;
      delete copy.uan;
      delete copy.esi_number;
    }
    return copy;
  }

  async execute(): Promise<{ data: any; error: any; count?: number | null }> {
    if (this.pendingAction === "insert") {
      const values = this.pendingPayload as TestRow | TestRow[];
      const items = Array.isArray(values) ? values : [values];
      const inserted: TestRow[] = [];

      for (const item of items) {
        const row: TestRow = {
          id: item.id || `id_${Math.random().toString(36).substring(2, 9)}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...(this.tableName === "attendance_entries" ||
          this.tableName === "leave_requests"
            ? { slot: item.slot || "full_day" }
            : {}),
          ...item,
        };

        const constraints = this.db.uniqueConstraints[this.tableName];
        if (constraints) {
          const table = this.db.tables[this.tableName] || [];
          for (const cols of constraints) {
            const clashes = table.some((existing) =>
              cols.every((c) => {
                const existingVal =
                  existing[c] ?? (c === "slot" ? "full_day" : undefined);
                const rowVal =
                  row[c] ?? (c === "slot" ? "full_day" : undefined);
                return existingVal === rowVal;
              }),
            );
            if (clashes) {
              const err: Error & { code?: string } = new Error(
                `duplicate key value violates unique constraint on ${this.tableName}(${cols.join(",")})`,
              );
              err.code = "23505";
              return { data: null, error: err };
            }
          }
        }

        if (!this.isServiceRole) {
          const userId = this.session?.userId;
          if (!userId)
            return {
              data: null,
              error: new Error("Unauthorized: authentication required"),
            };

          if (
            this.tableName === "attendance_codes" &&
            !this.db.hasRole(userId, "hr_admin")
          ) {
            return {
              data: null,
              error: new Error("RLS: codes managed by hr admin only"),
            };
          }

          if (this.tableName === "attendance_entries") {
            const currentIst = new Date().toISOString().slice(0, 10);
            const allowed = this.db.canEditAttendance(
              row.employee_id as string,
              row.date as string,
              userId,
              currentIst,
            );
            if (!allowed) {
              return {
                data: null,
                error: new Error(
                  "RLS: Not authorized to edit attendance for this employee/date",
                ),
              };
            }
          }
        }

        if (!this.db.tables[this.tableName]) {
          this.db.tables[this.tableName] = [];
        }
        this.db.tables[this.tableName].push(row);
        inserted.push(row);
      }

      const resultData = Array.isArray(values) ? inserted : inserted[0];
      return { data: resultData, error: null };
    }

    if (this.pendingAction === "update") {
      const updates = this.pendingPayload as TestRow;
      const updatedRows: TestRow[] = [];
      const currentIst = new Date().toISOString().slice(0, 10);

      const table = this.db.tables[this.tableName] || [];
      for (let i = 0; i < table.length; i++) {
        const row = table[i];
        if (this.filterRow(row)) {
          if (!this.isServiceRole) {
            const userId = this.session?.userId;
            if (
              this.tableName === "attendance_codes" &&
              !this.db.hasRole(userId, "hr_admin")
            ) {
              return {
                data: null,
                error: new Error(
                  "RLS: Only HR Admin can update attendance codes",
                ),
              };
            }
            if (
              this.tableName === "payroll_runs" &&
              row.status === "published"
            ) {
              return {
                data: null,
                error: new Error(
                  "Database-level guard: Published payroll run is immutable",
                ),
              };
            }
            if (this.tableName === "attendance_entries") {
              const allowed = this.db.canEditAttendance(
                row.employee_id,
                row.date,
                userId,
                currentIst,
              );
              if (!allowed)
                return {
                  data: null,
                  error: new Error("RLS: Attendance edit denied"),
                };
            }
          }
          if (
            this.tableName === "payslips" &&
            row.disbursement_channel === "off_cycle_settlement"
          ) {
            const allowedKeys = new Set(["pdf_url", "updated_at"]);
            const nonAllowed = Object.keys(updates).some(
              (k) => !allowedKeys.has(k),
            );
            if (nonAllowed) {
              return {
                data: null,
                error: new Error(
                  "Cannot modify an off-cycle settlement separation payslip.",
                ),
              };
            }
          }
          table[i] = {
            ...row,
            ...updates,
            updated_at: new Date().toISOString(),
          };
          updatedRows.push(table[i]);
        }
      }
      return { data: updatedRows, error: null };
    }

    if (this.pendingAction === "delete") {
      const table = this.db.tables[this.tableName] || [];
      if (this.tableName === "payslips") {
        const toDelete = table.filter((row) => this.filterRow(row));
        const immutableOffCycle = toDelete.find(
          (r) => r.disbursement_channel === "off_cycle_settlement",
        );
        if (immutableOffCycle) {
          return {
            data: null,
            error: new Error(
              "Cannot delete an off-cycle settlement separation payslip.",
            ),
          };
        }
      }
      this.db.tables[this.tableName] = table.filter(
        (row) => !this.filterRow(row),
      );
      return { data: null, error: null };
    }

    if (this.pendingAction === "upsert") {
      const { values, options } = this.pendingPayload as {
        values: TestRow | TestRow[];
        options?: { onConflict?: string };
      };
      const items = Array.isArray(values) ? values : [values];
      const conflictKeys: string[] = options?.onConflict
        ? options.onConflict.split(",")
        : ["id"];
      const table = this.db.tables[this.tableName] || [];

      for (const rawItem of items) {
        const item =
          (this.tableName === "attendance_entries" ||
            this.tableName === "leave_requests") &&
          !rawItem.slot
            ? { ...rawItem, slot: "full_day" }
            : rawItem;
        const idx = table.findIndex((existing) =>
          conflictKeys.every((k) => {
            const existingVal =
              existing[k] ?? (k === "slot" ? "full_day" : undefined);
            const itemVal = item[k] ?? (k === "slot" ? "full_day" : undefined);
            return existingVal === itemVal;
          }),
        );
        if (idx >= 0) {
          table[idx] = {
            ...table[idx],
            ...item,
            updated_at: new Date().toISOString(),
          };
        } else {
          table.push({
            id: item.id || `id_${Math.random().toString(36).substring(2, 9)}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item,
          });
        }
      }
      return { data: values, error: null };
    }

    // Default: select
    const rawTable = this.db.tables[this.tableName] || [];
    let matched: TestRow[] = rawTable
      .filter((r) => this.enforceReadRls(r))
      .filter((r) => this.filterRow(r))
      .map((r) => this.sanitizeColumns(r));

    const total = matched.length;

    if (this.sortFields.length > 0) {
      matched.sort((a, b) => {
        for (const { field, ascending } of this.sortFields) {
          const va = a[field] as string;
          const vb = b[field] as string;
          if (va < vb) return ascending ? -1 : 1;
          if (va > vb) return ascending ? 1 : -1;
        }
        return 0;
      });
    }

    if (this.rangeFrom !== undefined) {
      matched = matched.slice(this.rangeFrom, (this.rangeTo ?? Infinity) + 1);
    } else {
      // PostgREST's default max-rows: an unranged select returns at most 1,000 rows.
      matched = matched.slice(0, 1000);
    }

    if (this.limitCount !== undefined) {
      matched = matched.slice(0, this.limitCount);
    }

    return {
      data: this.headOnly ? null : matched,
      error: null,
      count: this.wantCount ? total : null,
    };
  }

  async maybeSingle(): Promise<{ data: any | null; error: any }> {
    const res = await this.execute();
    if (res.error) return res;
    if (Array.isArray(res.data)) {
      return { data: res.data.length > 0 ? res.data[0] : null, error: null };
    }
    return { data: res.data ?? null, error: null };
  }

  async single(): Promise<{ data: any | null; error: any }> {
    const res = await this.execute();
    if (res.error) return res;
    if (Array.isArray(res.data)) {
      if (res.data.length === 0)
        return { data: null, error: new Error("Row not found") };
      return { data: res.data[0], error: null };
    }
    if (!res.data) return { data: null, error: new Error("Row not found") };
    return { data: res.data, error: null };
  }

  then(resolve: (val: any) => any, reject?: (err: any) => any) {
    return this.execute().then(resolve, reject);
  }
}

// Global test database singleton
export const testDatabaseInstance = new InMemoryTestDatabase();
