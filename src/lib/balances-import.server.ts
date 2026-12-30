/**
 * Server side of the opening-balance import. Loads validation context, previews
 * without writes, commits chunks through `adjustLeaveBalance`, and writes the
 * batch summary audit row. Permission checks live in the server functions.
 */

import type {
  AdjustLeaveBalanceParams,
  AdjustLeaveBalanceResult,
} from "@/lib/leave-balance.server";
import {
  type BalanceRef,
  type CodeRef,
  type CommitInputRow,
  type CommitRowResult,
  type EmployeeRef,
  type RawImportRow,
  type ValidatedRow,
  type ValidationContext,
  validateImportRows,
} from "@/lib/balances-import";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];
type Db = AdminClient;

type ImportedBalance = {
  employee_id: string;
  code_id: string;
  year: number;
};

export type ImportDeps = {
  markTyped?: (db: Db, balance: ImportedBalance) => Promise<void>;
  loadContext?: (
    db: Db,
    rows: RawImportRow[],
    currentYear: number,
  ) => Promise<ValidationContext>;
  adjust?: (
    db: Db,
    params: AdjustLeaveBalanceParams,
  ) => Promise<AdjustLeaveBalanceResult>;
  countWritten?: (db: Db, batchId: string) => Promise<number>;
  audit?: (
    db: Db,
    entry: {
      actorUserId: string;
      entityType: string;
      entityId: string;
      action: string;
      metadata: Record<string, unknown>;
    },
  ) => Promise<void>;
};

const PAGE = 1000;

async function fetchAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw dbError(error, "Could not fetch all.");
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

async function loadEmployees(db: Db): Promise<EmployeeRef[]> {
  const rows = await fetchAll((from, to) =>
    db
      .from("employees")
      .select("id, name, employee_code, email, active, is_archived, deleted_at")
      .order("id")
      .range(from, to),
  );
  return rows.map((e) => ({
    id: e.id,
    name: e.name,
    employee_code: e.employee_code,
    email: e.email,
    active: e.active,
    is_archived: e.is_archived,
    deleted_at: e.deleted_at,
  }));
}

async function loadCodes(db: Db): Promise<CodeRef[]> {
  const { data: codes, error } = await db
    .from("attendance_codes")
    .select("id, short_code, label, archived")
    .order("sort_order");
  if (error) throw dbError(error, "Could not load attendance codes.");
  const { data: rules, error: rulesError } = await db
    .from("leave_rules")
    .select("code_id");
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const withRule = new Set((rules ?? []).map((r) => r.code_id));
  const out: CodeRef[] = [];
  for (const c of codes ?? []) {
    let hasBalance = withRule.has(c.id);
    if (!hasBalance) {
      const { data: any1, error: balError } = await db
        .from("leave_balances")
        .select("id")
        .eq("code_id", c.id)
        .limit(1);
      if (balError) throw dbError(balError, "Could not load leave balances.");
      hasBalance = (any1 ?? []).length > 0;
    }
    out.push({
      id: c.id,
      short_code: c.short_code,
      label: c.label,
      archived: c.archived,
      hasBalance,
    });
  }
  return out;
}

async function loadBalances(
  db: Db,
  employeeIds: string[],
  years: number[],
): Promise<BalanceRef[]> {
  const out: BalanceRef[] = [];
  for (let i = 0; i < employeeIds.length; i += 200) {
    const ids = employeeIds.slice(i, i + 200);
    const rows = await fetchAll((from, to) =>
      db
        .from("leave_balances")
        .select(
          "id, employee_id, code_id, year, carried_forward_days, accrued_days, used_days",
        )
        .in("employee_id", ids)
        .in("year", years)
        .order("id")
        .range(from, to),
    );
    for (const b of rows) {
      out.push({
        id: b.id,
        employee_id: b.employee_id,
        code_id: b.code_id,
        year: b.year,
        carried_forward_days: Number(b.carried_forward_days),
        accrued_days: Number(b.accrued_days),
        used_days: Number(b.used_days),
      });
    }
  }
  return out;
}

export async function loadValidationContext(
  db: Db,
  rows: RawImportRow[],
  currentYear: number,
): Promise<ValidationContext> {
  const [employees, codes] = await Promise.all([
    loadEmployees(db),
    loadCodes(db),
  ]);
  const byCode = new Map<string, string>();
  const byEmail = new Map<string, string>();
  for (const e of employees) {
    if (e.employee_code) byCode.set(e.employee_code.trim().toLowerCase(), e.id);
    byEmail.set(e.email.trim().toLowerCase(), e.id);
  }
  const wanted = new Set<string>();
  for (const r of rows) {
    const id =
      (r.employeeCode ? byCode.get(r.employeeCode.toLowerCase()) : undefined) ??
      (r.email ? byEmail.get(r.email.toLowerCase()) : undefined);
    if (id) wanted.add(id);
  }
  const balances = await loadBalances(
    db,
    [...wanted],
    [currentYear - 1, currentYear, currentYear + 1],
  );
  return { employees, codes, balances, currentYear };
}

export async function previewBalancesImport(
  db: Db,
  rows: RawImportRow[],
  currentYear: number,
  deps: ImportDeps = {},
): Promise<ValidatedRow[]> {
  const ctx = await (deps.loadContext ?? loadValidationContext)(
    db,
    rows,
    currentYear,
  );
  return validateImportRows(rows, ctx);
}

const cents = (n: number) => Math.round(n * 100);

/**
 * Commits one chunk. Every row is validated again against fresh data, refused as "changed" when
 * the balance moved since the preview, skipped when it already holds the value (its month is
 * still recorded as credited), and otherwise written through the audited adjustment. A failed row never stops the others.
 */
export async function commitBalancesChunk(
  db: Db,
  input: { rows: CommitInputRow[]; actorUserId: string; batchId: string },
  currentYear: number,
  deps: ImportDeps = {},
): Promise<CommitRowResult[]> {
  const adjust =
    deps.adjust ??
    (async (d: Db, p: AdjustLeaveBalanceParams) => {
      const { adjustLeaveBalance } = await import("@/lib/leave-balance.server");
      return adjustLeaveBalance(d, p);
    });

  const markTyped =
    deps.markTyped ??
    (async (d: Db, b: ImportedBalance) => {
      const { markTypedBalance } = await import("@/lib/leave-balance.server");
      return markTypedBalance(d, b);
    });

  const ctx = await (deps.loadContext ?? loadValidationContext)(
    db,
    input.rows,
    currentYear,
  );
  const validated = validateImportRows(input.rows, ctx);
  const results: CommitRowResult[] = [];

  for (let i = 0; i < validated.length; i++) {
    const v = validated[i]!;
    const expected = input.rows[i]!.expected;
    const base = {
      line: v.line,
      employeeCode: v.employeeCode,
      employeeName: v.employeeName,
      leaveCode: v.leaveCode,
      year: v.year,
    };
    if (v.status === "error") {
      results.push({ ...base, outcome: "failed", message: v.message });
      continue;
    }
    if (v.status === "no_change") {
      try {
        await markTyped(db, {
          employee_id: v.employeeId!,
          code_id: v.codeId!,
          year: v.year!,
        });
        results.push({ ...base, outcome: "skipped", message: "No change." });
      } catch (err) {
        console.error("Could not record the credited months:", err);
        results.push({
          ...base,
          outcome: "failed",
          message:
            "No change, but this month was not recorded as credited. Import the row again.",
        });
      }
      continue;
    }
    const cur = v.current!;
    const moved =
      cur.exists !== expected.exists ||
      cents(cur.accrued) !== cents(expected.accrued) ||
      cents(cur.carriedForward) !== cents(expected.carriedForward);
    if (moved) {
      results.push({
        ...base,
        outcome: "changed",
        message: "Balance changed since the preview. Preview again.",
      });
      continue;
    }
    try {
      await adjust(db, {
        employeeId: v.employeeId!,
        codeId: v.codeId!,
        year: v.year!,
        actorUserId: input.actorUserId,
        reason: v.reason,
        accruedDays: v.openingDays!,
        ...(v.carriedForwardDays !== null
          ? { carriedForwardDays: v.carriedForwardDays }
          : {}),
        metadata: {
          source: "opening_balance_import",
          import_batch_id: input.batchId,
          file_line: v.line,
        },
      });
      results.push({
        ...base,
        outcome: "written",
        message: `Accrued balance set to ${v.openingDays}.`,
      });
    } catch (err) {
      results.push({
        ...base,
        outcome: "failed",
        message:
          err instanceof Error ? err.message : "Could not write the balance.",
      });
    }
  }
  return results;
}

export async function finishBalancesImport(
  db: Db,
  input: {
    actorUserId: string;
    batchId: string;
    fileRowCount: number;
    skipped: number;
    failed: number;
    changed: number;
    ignoredBlank: number;
  },
  deps: ImportDeps = {},
): Promise<{ written: number }> {
  const countWritten =
    deps.countWritten ??
    (async (d: Db, batchId: string) => {
      const { count, error } = await d
        .from("audit_logs")
        .select("id", { count: "exact", head: true })
        .eq("action", "leave_balance_adjusted")
        .eq("metadata->>import_batch_id", batchId);
      if (error) throw dbError(error, "Could not load audit logs.");
      return count ?? 0;
    });
  const audit =
    deps.audit ??
    (async (d: Db, entry: Parameters<NonNullable<ImportDeps["audit"]>>[1]) => {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(d, entry, { critical: true });
    });

  const written = await countWritten(db, input.batchId);
  await audit(db, {
    actorUserId: input.actorUserId,
    entityType: "leave_balance_import",
    entityId: input.batchId,
    action: "leave_balances_imported",
    metadata: {
      file_row_count: input.fileRowCount,
      written,
      skipped: input.skipped,
      failed: input.failed,
      changed_since_preview: input.changed,
      ignored_blank_rows: input.ignoredBlank,
    },
  });
  return { written };
}

type TemplateData = {
  year: number;
  employees: { employee_code: string | null; email: string; name: string }[];
  codes: { short_code: string; label: string }[];
};

export async function loadTemplateData(
  db: Db,
  year: number,
): Promise<TemplateData> {
  const [employees, codes] = await Promise.all([
    loadEmployees(db),
    loadCodes(db),
  ]);
  return {
    year,
    employees: employees
      .filter((e) => e.active && !e.is_archived && !e.deleted_at)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        employee_code: e.employee_code,
        email: e.email,
        name: e.name,
      })),
    codes: codes
      .filter((c) => c.hasBalance && !c.archived)
      .map((c) => ({ short_code: c.short_code, label: c.label })),
  };
}
