/**
 * BE-007 (ISS-07): the Phase 6 seed data. The generated rows are checked against the schema read
 * from the migrations themselves (0090-0096 plus the older tables the seed writes): no unknown
 * columns, NOT NULL columns filled, enum CHECKs respected, column types, and every foreign key
 * pointing at a row the seed (or the migration) provides. Pure: no network, no database.
 */
import { describe, it, expect } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  DOCUMENT_BUCKET,
  SEED_IDS,
  SECOND_LOCATION_EMPLOYEE_IDS,
  UPSERT_CONFLICT_TARGETS,
  applyPhase6InMemory,
  expectedPhase6Counts,
  generatePhase6Sql,
  generateRollbackSql,
  generateSqlScript,
  getAttendanceCodesData,
  getCompanyHolidaysData,
  getDemoAttendanceAndRequests,
  getDemoPayrollData,
  getEmployeesSeedSpecs,
  getPhase6SeedData,
  getTeamsData,
  lastWorkingDays,
  phase6RowId,
  rollbackCompanyData,
  runSeed,
  seedPhase6WithSupabaseClient,
  seedWithSupabaseClient,
  verifyCompanyData,
  verifyPhase6Data,
  type Phase6SeedData,
} from "../../scripts/seed-company";
import {
  sniffContentType,
  validateDocumentFile,
  expiryStatus,
} from "@/lib/documents";
import { isFinancialYear, financialYearOf } from "@/lib/tax-declarations";
import { claimInputError } from "@/lib/reimbursements";
import {
  isTaskOverdue,
  probationReminderWindow,
} from "@/lib/onboarding-checklist";
import { ASSET_CATEGORIES } from "@/lib/assets";

// The demo password is random per run (REM-014), so leak checks look for any quoted password value.
const PASSWORD_VALUE = /password["']?\s*[:=]\s*["'`][^"'`]{6,}["'`]/i;

const TODAY = "2026-10-31"; // a Saturday
const MIGRATIONS = path.join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
);

// =============================================================================
// Schema read from the migrations
// =============================================================================

type Column = {
  name: string;
  type: string;
  notNull: boolean;
  hasDefault: boolean;
  enumValues?: string[];
  references?: { table: string; column: string };
};
type Table = { columns: Map<string, Column> };

/** Drops `--` comments outside string literals. */
function stripComments(sql: string): string {
  let out = "";
  let inQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (inQuote) {
      out += ch;
      if (ch === "'") inQuote = false;
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      out += ch;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

/** Text between the parenthesis at `open` and its match. */
function parenBody(sql: string, open: number): string {
  let depth = 0;
  let inQuote = false;
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i]!;
    if (inQuote) {
      if (ch === "'") inQuote = false;
      continue;
    }
    if (ch === "'") inQuote = true;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return sql.slice(open + 1, i);
  }
  throw new Error("unbalanced parentheses");
}

/** Splits on commas outside parentheses and string literals. */
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inQuote) {
      if (ch === "'") inQuote = false;
      continue;
    }
    if (ch === "'") inQuote = true;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(s.slice(start).trim());
  return parts.filter(Boolean);
}

/** Every `col IN ('a', 'b')` list in a CHECK expression. */
function inLists(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const re =
    /(\w+)\s+IN\s*\(\s*('(?:[^']|'')*'(?:\s*,\s*'(?:[^']|'')*')*)\s*\)/gi;
  for (const m of text.matchAll(re)) {
    out.set(
      m[1]!,
      [...m[2]!.matchAll(/'((?:[^']|'')*)'/g)].map((v) =>
        v[1]!.replace(/''/g, "'"),
      ),
    );
  }
  return out;
}

function parseColumn(def: string): Column | null {
  const m = def.trim().match(/^"?(\w+)"?\s+([\s\S]*)$/);
  if (!m) return null;
  const rest = m[2]!;
  const type = (
    rest.match(/^([a-zA-Z_.]+(?:\s*\(\s*\d+\s*(?:,\s*\d+\s*)?\))?)/)?.[1] ?? ""
  )
    .toLowerCase()
    .replace(/\s+/g, "");
  const ref = rest.match(
    /REFERENCES\s+(?:public\.)?"?(\w+)"?\s*\(\s*"?(\w+)"?\s*\)/i,
  );
  const col: Column = {
    name: m[1]!,
    type,
    notNull: /\bNOT\s+NULL\b/i.test(rest) || /\bPRIMARY\s+KEY\b/i.test(rest),
    hasDefault: /\bDEFAULT\b/i.test(rest),
  };
  if (ref) col.references = { table: ref[1]!, column: ref[2]! };
  const checkAt = rest.search(/\bCHECK\b/i);
  if (checkAt >= 0) {
    const values = inLists(rest.slice(checkAt)).get(col.name);
    if (values) col.enumValues = values;
  }
  return col;
}

const CONSTRAINT_START =
  /^(CONSTRAINT|CHECK|UNIQUE|PRIMARY\s+KEY|FOREIGN\s+KEY|EXCLUDE)\b/i;

function loadSchema(files: string[]): Map<string, Table> {
  const tables = new Map<string, Table>();
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, { columns: new Map() });
    return tables.get(name)!;
  };
  const applyEnums = (t: Table, text: string) => {
    for (const [col, values] of inLists(text)) {
      const c = t.columns.get(col);
      if (c) c.enumValues = values;
    }
  };
  for (const file of files) {
    const sql = stripComments(
      fs.readFileSync(path.join(MIGRATIONS, file), "utf-8"),
    );
    for (const m of sql.matchAll(
      /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi,
    )) {
      if (tables.has(m[1]!) && tables.get(m[1]!)!.columns.size > 0) continue; // IF NOT EXISTS: first wins
      const t = table(m[1]!);
      const body = parenBody(sql, m.index! + m[0].length - 1);
      const items = splitTopLevel(body);
      for (const item of items) {
        if (CONSTRAINT_START.test(item)) continue;
        const col = parseColumn(item);
        if (col) t.columns.set(col.name, col);
      }
      for (const item of items)
        if (CONSTRAINT_START.test(item)) applyEnums(t, item);
    }
    for (const m of sql.matchAll(
      /ALTER TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?"?(\w+)"?\s+([^;]*);/gi,
    )) {
      const t = table(m[1]!);
      for (const clause of splitTopLevel(m[2]!)) {
        const add = clause.match(
          /^ADD COLUMN\s+(?:IF NOT EXISTS\s+)?([\s\S]*)$/i,
        );
        if (add) {
          const col = parseColumn(add[1]!);
          if (col) t.columns.set(col.name, col);
          continue;
        }
        if (/^ADD CONSTRAINT\s+\w+\s+CHECK/i.test(clause)) {
          applyEnums(t, clause);
          continue;
        }
        const alter = clause.match(
          /^ALTER COLUMN\s+"?(\w+)"?\s+SET\s+(NOT NULL|DEFAULT)/i,
        );
        if (alter) {
          const c = t.columns.get(alter[1]!);
          if (c && /NOT NULL/i.test(alter[2]!)) c.notNull = true;
          if (c && /DEFAULT/i.test(alter[2]!)) c.hasDefault = true;
        }
      }
    }
  }
  return tables;
}

const SCHEMA = loadSchema([
  "0000_attendance_phase1.sql",
  "0003_leave_approval_workflow.sql",
  "0005_notifications.sql",
  "0012_operational_readiness.sql",
  "0025_work_sessions_and_shift_settings.sql",
  "0026_work_breaks.sql",
  "0043_teams_department.sql",
  "0048_employee_master_data_expansion.sql",
  "0049_granular_timekeeping_and_attendance.sql",
  "0050_income_tax_and_tds_engine.sql",
  "0089_tax_declarations_server_writes.sql",
  "0090_employee_documents.sql",
  "0091_asset_register.sql",
  "0093_hr_letters.sql",
  "0094_onboarding_checklist.sql",
  "0095_locations_holiday_calendars.sql",
  "0096_reimbursements.sql",
]);

const migrationText = (file: string) =>
  fs.readFileSync(path.join(MIGRATIONS, file), "utf-8");

/** The app_role enum: 0000 plus the values added later (0073). */
const APP_ROLES = (() => {
  const base = migrationText("0000_attendance_phase1.sql").match(
    /CREATE TYPE public\.app_role AS ENUM \(([^)]*)\)/,
  )![1]!;
  const values = [...base.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
  for (const m of migrationText("0073_app_role_admin.sql").matchAll(
    /ALTER TYPE public\.app_role ADD VALUE IF NOT EXISTS '(\w+)'/g,
  ))
    values.push(m[1]!);
  return values;
})();

/** Rows a migration INSERTs into a catalogue table (between its INSERT and ON CONFLICT). */
function catalogueTuples(file: string, tableName: string): string[] {
  const sql = migrationText(file);
  const start = sql.indexOf(`INSERT INTO public.${tableName}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("ON CONFLICT", start);
  return [sql.slice(start, end)];
}

// =============================================================================
// Row validation against the schema
// =============================================================================

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function typeProblem(type: string, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const base = type.replace(/\(.*\)$/, "");
  switch (base) {
    case "uuid":
      return typeof value === "string" && UUID.test(value)
        ? null
        : "not a uuid";
    case "text":
      return typeof value === "string" ? null : "not text";
    case "date":
      return typeof value === "string" &&
        ISO_DATE.test(value) &&
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
        ? null
        : "not a date";
    case "timestamptz":
      return typeof value === "string" && !Number.isNaN(Date.parse(value))
        ? null
        : "not a timestamp";
    case "integer":
      return Number.isInteger(value) ? null : "not an integer";
    case "numeric":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : "not numeric";
    case "boolean":
      return typeof value === "boolean" ? null : "not boolean";
    case "jsonb":
      return typeof value === "object" ? null : "not jsonb";
    case "public.app_role":
      return APP_ROLES.includes(String(value)) ? null : "not an app_role";
    default:
      return `unhandled column type ${type}`;
  }
}

function validateRows(
  tableName: string,
  rows: Record<string, unknown>[],
  known: Record<string, Set<string>>,
): string[] {
  const table = SCHEMA.get(tableName);
  if (!table || table.columns.size === 0)
    return [`${tableName}: no schema found`];
  const problems: string[] = [];
  const columnSets = new Set(rows.map((r) => Object.keys(r).sort().join(",")));
  if (columnSets.size > 1)
    problems.push(
      `${tableName}: rows send different column sets (bulk upsert would null the gaps)`,
    );
  rows.forEach((row, i) => {
    const where = `${tableName}[${i}]`;
    for (const key of Object.keys(row)) {
      if (!table.columns.has(key))
        problems.push(`${where}: unknown column ${key}`);
    }
    for (const col of table.columns.values()) {
      const value = row[col.name];
      const provided = Object.prototype.hasOwnProperty.call(row, col.name);
      if (
        col.notNull &&
        !col.hasDefault &&
        (!provided || value === null || value === undefined)
      )
        problems.push(`${where}: NOT NULL column ${col.name} missing`);
      if (col.notNull && provided && (value === null || value === undefined))
        problems.push(`${where}: NOT NULL column ${col.name} is null`);
      if (!provided || value === null || value === undefined) continue;
      const typeIssue = typeProblem(col.type, value);
      if (typeIssue) problems.push(`${where}.${col.name}: ${typeIssue}`);
      if (col.enumValues && !col.enumValues.includes(String(value)))
        problems.push(
          `${where}.${col.name}: ${String(value)} not in (${col.enumValues.join(", ")})`,
        );
      if (col.references) {
        const target = known[col.references.table];
        if (!target)
          problems.push(
            `${where}.${col.name}: no known rows for ${col.references.table}`,
          );
        else if (!target.has(String(value)))
          problems.push(
            `${where}.${col.name}: ${String(value)} not found in ${col.references.table}.${col.references.column}`,
          );
      }
    }
  });
  return problems;
}

const idsOf = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));

function knownRows(data: Phase6SeedData): Record<string, Set<string>> {
  const payroll = getDemoPayrollData();
  return {
    employees: new Set(getEmployeesSeedSpecs().map((e) => e.id)),
    attendance_codes: idsOf(getAttendanceCodesData()),
    leave_requests: new Set(Object.values(SEED_IDS.requests)),
    payroll_runs: idsOf(payroll.payrollRuns),
    payslips: idsOf(payroll.payslips),
    locations: idsOf(data.locations),
    document_types: idsOf(data.documentTypes),
    employee_documents: idsOf(data.documents),
    // letter_templates rows come from 0093; its CHECK lists exactly the keys it inserts
    letter_templates: new Set(
      SCHEMA.get("letter_templates")!.columns.get("key")!.enumValues,
    ),
    assets: idsOf(data.assets),
    asset_assignments: idsOf(data.assetAssignments),
    reimbursement_categories: idsOf(data.reimbursementCategories),
    reimbursement_claims: idsOf(data.reimbursementClaims),
    work_sessions: idsOf(data.workSessions),
  };
}

function rowsByTable(
  data: Phase6SeedData,
): Record<string, Record<string, unknown>[]> {
  return {
    locations: data.locations,
    company_holidays: data.locationHolidays,
    document_types: data.documentTypes,
    employee_documents: data.documents,
    letter_counters: data.letterCounters,
    issued_letters: data.issuedLetters,
    assets: data.assets,
    asset_assignments: data.assetAssignments,
    reimbursement_categories: data.reimbursementCategories,
    reimbursement_claims: data.reimbursementClaims,
    reimbursement_events: data.reimbursementEvents,
    employee_tax_declarations: data.taxDeclarations,
    onboarding_tasks: data.onboardingTasks,
    work_sessions: data.workSessions,
    work_breaks: data.workBreaks,
    attendance_entries: data.sessionAttendance,
    notifications: data.notifications,
    employee_salary_history: data.salaryHistory,
  };
}

// =============================================================================
// 1. Schema requirements (NOT NULL, enums, types, foreign keys by id)
// =============================================================================

describe("BE-007 Phase 6 rows meet the migration schema (0090-0096 and the tables they join)", () => {
  const data = getPhase6SeedData(TODAY);

  it("the schema reader found the tables, NOT NULL columns, enums and references it needs", () => {
    const docs = SCHEMA.get("employee_documents")!;
    expect(docs.columns.get("storage_path")!.notNull).toBe(true);
    expect(docs.columns.get("type_id")!.references).toEqual({
      table: "document_types",
      column: "id",
    });
    expect(docs.columns.get("content_type")!.enumValues).toEqual([
      "application/pdf",
      "image/png",
      "image/jpeg",
    ]);
    expect(SCHEMA.get("assets")!.columns.get("status")!.enumValues).toEqual([
      "available",
      "assigned",
      "lost",
      "retired",
    ]);
    expect(
      SCHEMA.get("reimbursement_claims")!.columns.get("status")!.enumValues,
    ).toContain("approved");
    expect(
      SCHEMA.get("reimbursement_events")!.columns.get("action")!.enumValues,
    ).toContain("submitted");
    expect(
      SCHEMA.get("onboarding_tasks")!.columns.get("owner")!.enumValues,
    ).toEqual(["hr", "manager", "employee"]);
    expect(
      SCHEMA.get("employees")!.columns.get("probation_status")!.enumValues,
    ).toEqual(["on_probation", "confirmed", "extended"]);
    expect(
      SCHEMA.get("company_holidays")!.columns.get("location_id")!.references!
        .table,
    ).toBe("locations");
    expect(SCHEMA.get("work_sessions")!.columns.has("break_minutes")).toBe(
      true,
    );
    expect(
      SCHEMA.get("attendance_entries")!.columns.has("approval_state"),
    ).toBe(true);
    expect(SCHEMA.get("teams")!.columns.has("department")).toBe(true);
    expect(APP_ROLES).toEqual(
      expect.arrayContaining([
        "employee",
        "team_lead",
        "manager",
        "hr_admin",
        "admin",
      ]),
    );
  });

  for (const [tableName, rows] of Object.entries(rowsByTable(data))) {
    it(`${tableName}: known columns only, NOT NULL filled, enums, types and foreign keys hold`, () => {
      expect(rows.length).toBeGreaterThan(0);
      expect(validateRows(tableName, rows, knownRows(data))).toEqual([]);
    });
  }

  it("every table the seed writes has a registered upsert key, and ids are unique per table", () => {
    for (const [tableName, rows] of Object.entries(rowsByTable(data))) {
      expect(UPSERT_CONFLICT_TARGETS[tableName]).toBeTruthy();
      const ids = rows.map((r) => r.id).filter(Boolean);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("documents: one per type at least, path layout, size, content and expiry rules of 0090", () => {
    const keyOf = new Map(data.documentTypes.map((t) => [t.id, t]));
    const used = new Set(data.documents.map((d) => keyOf.get(d.type_id)!.key));
    expect([...used].sort()).toEqual(
      data.documentTypes.map((t) => t.key).sort(),
    );
    expect(new Set(data.documents.map((d) => d.storage_path)).size).toBe(
      data.documents.length,
    );
    for (const d of data.documents) {
      expect(d.title.trim().length).toBeGreaterThan(0);
      expect(d.storage_path.startsWith(`${d.employee_id}/`)).toBe(true);
      expect(d.size_bytes).toBeGreaterThan(0);
      expect(d.size_bytes).toBeLessThanOrEqual(10485760);
      if (d.issued_on && d.expires_on)
        expect(d.expires_on >= d.issued_on).toBe(true);
      // guard_employee_document: a type that requires expiry cannot be filed without one
      if (keyOf.get(d.type_id)!.requires_expiry)
        expect(d.expires_on).toBeTruthy();
    }
    for (const f of data.documentFiles) {
      const row = data.documents.find((d) => d.id === f.document_id)!;
      expect(f.storage_path).toBe(row.storage_path);
      expect(f.bytes.byteLength).toBe(row.size_bytes);
      expect(sniffContentType(f.bytes)).toBe("application/pdf");
      expect(
        validateDocumentFile({
          contentType: f.content_type,
          size: f.bytes.byteLength,
          bytes: f.bytes,
        }),
      ).toEqual({ ok: true });
      const text = new TextDecoder().decode(f.bytes);
      const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)![1]);
      expect(text.slice(startxref, startxref + 4)).toBe("xref");
    }
  });

  it("document types and categories mirror the catalogues the migrations insert", () => {
    const docSql =
      catalogueTuples("0090_employee_documents.sql", "document_types").join(
        "",
      ) + catalogueTuples("0096_reimbursements.sql", "document_types").join("");
    const docTypes = [
      ...docSql.matchAll(/\('([a-z_]+)', '([^']*)', (true|false), (\d+)\)/g),
    ].map((m) => ({
      key: m[1],
      label: m[2],
      requires_expiry: m[3] === "true",
      sort_order: Number(m[4]),
    }));
    expect(data.documentTypes.map(({ id: _id, ...t }) => t)).toEqual(docTypes);

    const catSql = catalogueTuples(
      "0096_reimbursements.sql",
      "reimbursement_categories",
    ).join("");
    const categories = [
      ...catSql.matchAll(/\('([a-z_]+)', '([^']*)', (\d+)\)/g),
    ].map((m) => ({
      key: m[1],
      label: m[2],
      sort_order: Number(m[3]),
    }));
    expect(data.reimbursementCategories.map(({ id: _id, ...c }) => c)).toEqual(
      categories,
    );
  });

  it("assets and assignments: insertable under the 0091 guards, one open assignment per asset", () => {
    expect(new Set(data.assets.map((a) => a.tag.toLowerCase())).size).toBe(
      data.assets.length,
    );
    for (const a of data.assets) {
      expect(a.status).not.toBe("assigned"); // guard_asset_status refuses 'assigned' on insert
      expect((ASSET_CATEGORIES as readonly string[]).includes(a.category)).toBe(
        true,
      );
      expect(a.tag.trim() && a.name.trim()).toBeTruthy();
    }
    const openPerAsset = new Map<string, number>();
    for (const a of data.assetAssignments) {
      const probe = a as Record<string, unknown>;
      expect(probe.returned_on ?? null).toBeNull(); // a new assignment starts open
      expect(probe.recovered_on ?? null).toBeNull();
      openPerAsset.set(a.asset_id, (openPerAsset.get(a.asset_id) ?? 0) + 1);
    }
    expect([...openPerAsset.values()].every((n) => n === 1)).toBe(true);
    const tanya = data.assetAssignments.find(
      (a) => a.employee_id === SEED_IDS.employees.pdMembers[2],
    );
    expect(tanya?.id).toBe(SEED_IDS.phase6.assetAssignments.tanyaLaptop);
    const tanyaSpec = getEmployeesSeedSpecs().find(
      (e) => e.id === tanya!.employee_id,
    )!;
    expect(tanyaSpec.name).toBe("Tanya Kapoor");
    expect(tanyaSpec.offboardingStatus).toBe("clearance_pending");
    expect(data.assetAssignments.length - 1).toBeGreaterThanOrEqual(1); // plus at least one other active assignment
  });

  it("the issued letter: number format, reserved counter, eligible template, no salary values", () => {
    const [letter] = data.issuedLetters;
    expect(letter!.letter_number).toMatch(/^[A-Z]{3}\/[0-9]{4}\/[0-9]{4,}$/);
    const [, year, seq] = letter!.letter_number.split("/");
    const counter = data.letterCounters.find(
      (c) => c.letter_type === letter!.template_key && c.year === Number(year),
    )!;
    expect(counter.last_number).toBeGreaterThanOrEqual(Number(seq));
    // guard_issued_letter: experience / relieving only for someone who has started leaving
    expect(["offer", "appointment"]).toContain(letter!.template_key);
    expect(letter!.salary_included).toBe(false);
    expect(Object.keys(letter!.variables)).not.toContain("monthly_salary");
    expect(Object.keys(letter!.variables)).not.toContain("annual_salary");
    const doc = data.documents.find((d) => d.id === letter!.document_id)!;
    expect(doc.employee_id).toBe(letter!.employee_id);
    expect(data.documentTypes.find((t) => t.id === doc.type_id)!.key).toBe(
      "appointment_letter",
    );
  });

  it("claims: one submitted and one approved, valid input, receipts of the claimant, paid fields empty", () => {
    const pending = data.reimbursementClaims.filter(
      (c) => c.status === "pending",
    );
    const approved = data.reimbursementClaims.filter(
      (c) => c.status === "approved",
    );
    expect(pending.length).toBe(1);
    expect(approved.length).toBe(1);
    for (const c of data.reimbursementClaims) {
      expect(
        claimInputError(
          {
            categoryId: c.category_id,
            amount: c.amount,
            expenseDate: c.expense_date,
            description: c.description,
          },
          TODAY,
        ),
      ).toBeNull();
      expect(c.amount).toBeGreaterThan(0);
      expect(c.amount).toBeLessThanOrEqual(10000000);
      const unpaid = c as Record<string, unknown>;
      expect(unpaid.payroll_run_id ?? null).toBeNull();
      expect(unpaid.payslip_id ?? null).toBeNull();
      expect(unpaid.paid_on ?? null).toBeNull();
      const receipt = data.documents.find(
        (d) => d.id === c.receipt_document_id,
      )!;
      expect(receipt.employee_id).toBe(c.employee_id);
      expect(
        data.documentTypes.find((t) => t.id === receipt.type_id)!.key,
      ).toBe("receipt");
      if (c.decided_by) expect(c.decided_by).not.toBe(c.employee_id); // nobody decides their own claim
      const history = data.reimbursementEvents
        .filter((e) => e.claim_id === c.id)
        .map((e) => e.action);
      expect(history[0]).toBe("submitted");
      if (c.status === "approved") expect(history).toContain("approved");
    }
    // older than five minutes, so the 0096 filing trigger adds no second 'submitted' event
    for (const c of pending)
      expect(Date.parse(c.created_at) < Date.parse(`${TODAY}T00:00:00Z`)).toBe(
        true,
      );
  });

  it("tax declarations: at least two employees, caps of 0050, PAN and financial-year formats of 0089", () => {
    const people = new Set(
      data.taxDeclarations.map((t) => (t as Row).employee_id),
    );
    expect(people.size).toBeGreaterThanOrEqual(2);
    expect(
      new Set(
        data.taxDeclarations.map(
          (t) => `${(t as Row).employee_id}|${t.financial_year}`,
        ),
      ).size,
    ).toBe(data.taxDeclarations.length);
    for (const t of data.taxDeclarations) {
      expect(isFinancialYear(t.financial_year)).toBe(true);
      expect(t.financial_year).toMatch(/^[0-9]{4}-[0-9]{2}$/);
      expect(t.section_80c).toBeLessThanOrEqual(150000);
      expect(t.section_80d).toBeLessThanOrEqual(100000);
      expect(t.section_80ccd_1b).toBeLessThanOrEqual(50000);
      expect(t.section_80tta).toBeLessThanOrEqual(10000);
      expect(t.section_24b).toBeLessThanOrEqual(200000);
      if (t.landlord_pan)
        expect(t.landlord_pan).toMatch(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/);
      if ((t as Record<string, unknown>).status === "verified")
        expect(t.verified_by && t.verified_at).toBeTruthy();
    }
  });

  it("onboarding tasks: the 0094 templates for Meenakshi Sundaram, closed tasks carry a time", () => {
    const sql = migrationText("0094_onboarding_checklist.sql");
    const templates = [
      ...sql.matchAll(
        /\('([a-z_]+)', '([^']*)',\s*'[^']*', '(\w+)', '(\w+)', \d+, (?:true|false), \d+\)/g,
      ),
    ].map((m) => ({
      template_key: m[1],
      title: m[2],
      category: m[3],
      owner: m[4],
    }));
    expect(templates.length).toBe(7);
    expect(
      data.onboardingTasks.map((t) => ({
        template_key: t.template_key,
        title: t.title,
        category: t.category,
        owner: t.owner,
      })),
    ).toEqual(templates);
    for (const t of data.onboardingTasks) {
      expect(t.employee_id).toBe(SEED_IDS.employees.tlProduct);
      expect(t.status === "pending").toBe(t.completed_at === null); // onboarding_tasks_closed_has_time
      if (t.note) expect(t.note.length).toBeLessThanOrEqual(500);
    }
    expect(
      SCHEMA.get("employees")!.columns.get("probation_status")!.enumValues,
    ).toContain(data.probation.probation_status);
  });

  it("work sessions: check-out after check-in, the break inside the session, net minutes add up", () => {
    expect(
      new Set(data.workSessions.map((s) => `${s.employee_id}|${s.date}`)).size,
    ).toBe(data.workSessions.length);
    for (const s of data.workSessions) {
      const inAt = Date.parse(s.check_in_at);
      const outAt = Date.parse(s.check_out_at);
      expect(outAt).toBeGreaterThan(inAt);
      const breaks = data.workBreaks.filter((b) => b.session_id === s.id);
      expect(breaks.length).toBe(1);
      for (const b of breaks) {
        expect(b.employee_id).toBe(s.employee_id);
        expect(Date.parse(b.ended_at)).toBeGreaterThan(
          Date.parse(b.started_at),
        );
        expect(Date.parse(b.started_at)).toBeGreaterThan(inAt);
        expect(Date.parse(b.ended_at)).toBeLessThan(outAt);
        expect(
          (Date.parse(b.ended_at) - Date.parse(b.started_at)) / 60000,
        ).toBe(b.minutes);
      }
      expect(s.break_minutes).toBe(breaks.reduce((n, b) => n + b.minutes, 0));
      expect(s.worked_minutes).toBe((outAt - inAt) / 60000 - s.break_minutes);
      expect(s.worked_minutes).toBeLessThanOrEqual(10 * 60); // work_shift_settings.max_daily_hours default
    }
  });

  it("notifications and salary history point at seeded people and records", () => {
    const users = new Set(getEmployeesSeedSpecs().map((e) => e.userId));
    const linkable = new Set([
      ...Object.values(SEED_IDS.requests),
      ...Object.values(SEED_IDS.phase6.claims),
    ]);
    const bellTypes = [
      ...fs
        .readFileSync(
          path.join(
            (import.meta as ImportMeta & { dir: string }).dir,
            "..",
            "..",
            "src",
            "lib",
            "notifications.ts",
          ),
          "utf-8",
        )
        .matchAll(/^\s{2}(\w+): "\//gm),
    ].map((m) => m[1]);
    for (const n of data.notifications as Row[]) {
      expect(users.has(n.user_id as string)).toBe(true);
      expect(bellTypes).toContain(n.type);
      expect(linkable.has(n.related_entity_id as string)).toBe(true);
    }
    const specs = getEmployeesSeedSpecs();
    for (const e of specs) {
      const rows = data.salaryHistory.filter((h) => h.employee_id === e.id);
      expect(rows.length).toBe(2);
      const open = rows.filter((r) => r.effective_to === null);
      expect(open.length).toBe(1);
      expect(open[0]!.base_salary).toBe(e.baseSalary); // the open row is today's salary
      for (const r of rows)
        if (r.effective_to)
          expect(r.effective_to >= r.effective_from).toBe(true);
    }
  });

  it("departments for all four teams and the second location's code format (0043, 0095)", () => {
    for (const t of getTeamsData())
      expect(["Engineering", "Product & Design"]).toContain(t.department);
    expect(data.locations[0]!.code).toMatch(/^[A-Z0-9_-]{1,20}$/);
    expect(data.locations[0]!.name.trim().length).toBeGreaterThan(0);
    const allLocationDates = new Set(data.locationHolidays.map((h) => h.date));
    expect(allLocationDates.size).toBe(data.locationHolidays.length); // unique (date, location_id)
    for (const h of data.locationHolidays)
      expect(h.location_id).toBe(SEED_IDS.phase6.locationChennai);
    expect(SECOND_LOCATION_EMPLOYEE_IDS.length).toBeGreaterThan(0);
  });
});

// =============================================================================
// 2. Dates relative to the seed day
// =============================================================================

describe("BE-007 dates that flows read as 'today' are relative to the seed day", () => {
  it("work sessions cover the last 5 working days before the seed day, never the seed day itself", () => {
    expect(lastWorkingDays(TODAY, 5)).toEqual([
      "2026-10-30",
      "2026-10-29",
      "2026-10-28",
      "2026-10-27",
      "2026-10-26",
    ]);
    // 2026-10-20 (Dussehra) is a holiday and 17/18 October a weekend
    expect(lastWorkingDays("2026-10-22", 5)).toEqual([
      "2026-10-21",
      "2026-10-19",
      "2026-10-16",
      "2026-10-15",
      "2026-10-14",
    ]);
    const mandatory = new Set(
      getCompanyHolidaysData()
        .filter((h) => !h.is_optional)
        .map((h) => h.date),
    );
    for (const today of [TODAY, "2026-10-22", "2026-11-02"]) {
      const data = getPhase6SeedData(today);
      const days = new Set(data.workSessions.map((s) => s.date));
      expect([...days].sort()).toEqual([...lastWorkingDays(today, 5)].sort());
      for (const d of days) {
        expect(d < today).toBe(true);
        const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
        expect(dow === 0 || dow === 6).toBe(false);
        expect(mandatory.has(d)).toBe(false);
      }
      const team = new Set([
        SEED_IDS.employees.tlFrontend,
        ...SEED_IDS.employees.feMembers,
      ]);
      expect(new Set(data.workSessions.map((s) => s.employee_id))).toEqual(
        team,
      );
    }
  });

  it("a day someone is on leave (or has a demo entry) gets no session", () => {
    const data = getPhase6SeedData(TODAY);
    const demo = getDemoAttendanceAndRequests(TODAY);
    const busy = new Set(
      demo.attendanceEntries.map((a) => `${a.employee_id}|${a.date}`),
    );
    for (const s of data.workSessions)
      expect(busy.has(`${s.employee_id}|${s.date}`)).toBe(false);
    // Rohan Joshi's approved leave is the day before the seed day (2026-10-30, a Friday)
    expect(
      data.workSessions.some(
        (s) =>
          s.employee_id === SEED_IDS.employees.feMembers[0] &&
          s.date === "2026-10-30",
      ),
    ).toBe(false);
    expect(data.workSessions.length).toBe(6 * 5 - 1);
  });

  it("probation ends inside the review window, the contract is expiring soon, tasks are overdue and upcoming", () => {
    const data = getPhase6SeedData(TODAY);
    expect(data.probation.probation_end_date).toBe("2026-11-07");
    expect(
      probationReminderWindow(data.probation.probation_end_date, TODAY, 7),
    ).toBe(7);
    const contract = data.documents.find(
      (d) => d.id === SEED_IDS.phase6.documents.tusharContract,
    )!;
    expect(expiryStatus(contract.expires_on, TODAY).state).toBe("expiring");
    expect(
      expiryStatus(contract.expires_on, TODAY).daysLeft,
    ).toBeLessThanOrEqual(30);
    const overdue = data.onboardingTasks.filter((t) =>
      isTaskOverdue(t as Parameters<typeof isTaskOverdue>[0], TODAY),
    );
    const upcoming = data.onboardingTasks.filter(
      (t) => t.status === "pending" && t.due_on >= TODAY,
    );
    expect(overdue.length).toBeGreaterThan(0);
    expect(upcoming.length).toBeGreaterThan(0);
  });

  it("claims, notifications and the tax year follow the seed day", () => {
    for (const today of [TODAY, "2027-02-10", "2027-04-02"]) {
      const data = getPhase6SeedData(today);
      for (const c of data.reimbursementClaims) {
        expect(c.expense_date < today).toBe(true);
        expect(c.expense_date >= addDays(today, -31)).toBe(true);
      }
      for (const n of data.notifications as Row[]) {
        const created = Date.parse(n.created_at as string);
        expect(created).toBeLessThan(Date.parse(`${today}T18:30:00Z`));
        expect(created).toBeGreaterThan(
          Date.parse(`${addDays(today, -14)}T00:00:00Z`),
        );
      }
      for (const t of data.taxDeclarations)
        expect(t.financial_year).toBe(financialYearOf(today));
    }
    expect(
      getPhase6SeedData("2027-02-10").taxDeclarations[0]!.financial_year,
    ).toBe("2026-27");
    expect(
      getPhase6SeedData("2027-04-02").taxDeclarations[0]!.financial_year,
    ).toBe("2027-28");
  });

  it("fixed rows keep fixed ids; date-keyed rows derive theirs, so another seed day never collides", () => {
    const a = getPhase6SeedData(TODAY);
    const b = getPhase6SeedData("2026-11-04");
    expect(b.documents.map((d) => d.id)).toEqual(a.documents.map((d) => d.id));
    expect(b.assets.map((x) => x.id)).toEqual(a.assets.map((x) => x.id));
    expect(b.issuedLetters[0]!.letter_number).toBe(
      a.issuedLetters[0]!.letter_number,
    );
    // the same person and day always get the same session id; different days get different ids
    const byKey = new Map(
      a.workSessions.map((s) => [`${s.employee_id}|${s.date}`, s.id]),
    );
    for (const s of b.workSessions) {
      const same = byKey.get(`${s.employee_id}|${s.date}`);
      if (same) expect(s.id).toBe(same);
      else expect(a.workSessions.some((x) => x.id === s.id)).toBe(false);
    }
    const nextYear = getPhase6SeedData("2027-04-02");
    for (const t of nextYear.taxDeclarations)
      expect(a.taxDeclarations.some((x) => x.id === t.id)).toBe(false);
    expect(phase6RowId("e7000000", "012026103000")).toBe(
      "e7000000-0000-4000-8000-012026103000",
    );
    expect(() => phase6RowId("e7", "1")).toThrow();
  });

  it("is deterministic: the same seed day gives the same rows", () => {
    expect(JSON.stringify(getPhase6SeedData(TODAY))).toBe(
      JSON.stringify(getPhase6SeedData(TODAY)),
    );
  });
});

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// =============================================================================
// 3. Client mode (recording client, no network)
// =============================================================================

type Row = Record<string, unknown>;
type WriteOptions = Record<string, unknown>;
type Filter = { op: "eq" | "in"; field: string; val: unknown };
type Result = { data: unknown; error: null };

type Call = {
  table: string;
  action: string;
  rows: Row[];
  options?: WriteOptions | undefined;
  filters: Filter[];
};

type RecordingBuilder = {
  select: () => RecordingBuilder;
  insert: (rows: Row | Row[]) => RecordingBuilder;
  update: (rows: Row | Row[]) => RecordingBuilder;
  delete: () => RecordingBuilder;
  upsert: (rows: Row | Row[], options?: WriteOptions) => RecordingBuilder;
  eq: (field: string, val: unknown) => RecordingBuilder;
  is: () => RecordingBuilder;
  in: (field: string, val: unknown) => RecordingBuilder;
  maybeSingle: () => Promise<Result>;
  then: (resolve: (v: Result) => void) => void;
};

function makeRecordingClient(seedSelects: Record<string, Row[]> = {}) {
  const calls: Call[] = [];
  const uploads: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    options: WriteOptions;
  }[] = [];
  const builder = (table: string) => {
    const state: Call = { table, action: "select", rows: [], filters: [] };
    const result = () => {
      if (state.action !== "select") return { data: null, error: null };
      const rows = seedSelects[table] ?? [];
      if (!state.options?.single) return { data: rows, error: null };
      return { data: rows[0] ?? null, error: null };
    };
    const record = (
      action: string,
      rows: Row | Row[],
      options?: WriteOptions,
    ) => {
      state.action = action;
      state.rows = Array.isArray(rows) ? rows : [rows];
      state.options = options;
      calls.push(state);
      return b;
    };
    const b: RecordingBuilder = {
      select: () => b,
      insert: (rows) => record("insert", rows),
      update: (rows) => record("update", rows),
      delete: () => record("delete", []),
      upsert: (rows, options) => record("upsert", rows, options),
      eq: (field, val) => (state.filters.push({ op: "eq", field, val }), b),
      is: () => b,
      in: (field, val) => (state.filters.push({ op: "in", field, val }), b),
      maybeSingle: async () => {
        state.options = { ...(state.options ?? {}), single: true };
        return result();
      },
      then: (resolve) => resolve(result()),
    };
    return b;
  };
  const client = {
    from: builder,
    storage: {
      from: (bucket: string) => ({
        upload: async (p: string, bytes: Uint8Array, options: WriteOptions) => {
          uploads.push({ bucket, path: p, bytes, options });
          return { data: { path: p }, error: null };
        },
      }),
    },
    auth: {
      admin: {
        createUser: async () => ({ data: { user: { id: "x" } }, error: null }),
      },
    },
  };
  const signIn = async () => ({
    client: { rpc: async () => ({ data: null, error: null }) },
  });
  return { client, calls, uploads, signIn };
}

const LIFECYCLE_TABLES = [
  "company_holidays",
  "document_types",
  "employee_documents",
  "issued_letters",
  "assets",
  "asset_assignments",
  "reimbursement_categories",
  "reimbursement_claims",
  "reimbursement_events",
  "employee_tax_declarations",
  "onboarding_tasks",
  "work_sessions",
  "work_breaks",
  "attendance_entries",
  "notifications",
  "employee_salary_history",
];

describe("BE-007 client mode writes the Phase 6 data idempotently", () => {
  it("every upsert carries its table's key; lifecycle rows are insert-only; parents before children", async () => {
    const rec = makeRecordingClient();
    const data = await seedPhase6WithSupabaseClient(rec.client, {
      today: TODAY,
    });
    const upserts = rec.calls.filter((c) => c.action === "upsert");
    for (const c of upserts) {
      expect(c.options?.onConflict).toBe(UPSERT_CONFLICT_TARGETS[c.table]);
      if (LIFECYCLE_TABLES.includes(c.table))
        expect(c.options?.ignoreDuplicates).toBe(true);
    }
    const first = (t: string) => upserts.findIndex((c) => c.table === t);
    for (const t of [...LIFECYCLE_TABLES, "locations", "letter_counters"])
      expect(first(t)).toBeGreaterThanOrEqual(0);
    expect(first("locations")).toBeLessThan(first("company_holidays"));
    expect(first("document_types")).toBeLessThan(first("employee_documents"));
    expect(first("employee_documents")).toBeLessThan(first("issued_letters"));
    expect(first("letter_counters")).toBeLessThan(first("issued_letters"));
    expect(first("employee_documents")).toBeLessThan(
      first("reimbursement_claims"),
    );
    expect(first("assets")).toBeLessThan(first("asset_assignments"));
    expect(first("reimbursement_claims")).toBeLessThan(
      first("reimbursement_events"),
    );
    expect(first("work_sessions")).toBeLessThan(first("work_breaks"));

    const rowsOf = (t: string) =>
      upserts.filter((c) => c.table === t).flatMap((c) => c.rows);
    expect(rowsOf("employee_documents").length).toBe(data.documents.length);
    expect(rowsOf("work_sessions").length).toBe(data.workSessions.length);
    expect(rowsOf("attendance_entries").length).toBe(
      data.sessionAttendance.length,
    );

    const updates = rec.calls.filter(
      (c) => c.table === "employees" && c.action === "update",
    );
    const location = updates.find((u) => "location_id" in u.rows[0])!;
    expect(location.rows[0].location_id).toBe(SEED_IDS.phase6.locationChennai);
    expect(location.filters).toContainEqual({
      op: "in",
      field: "id",
      val: SECOND_LOCATION_EMPLOYEE_IDS,
    });
    const probation = updates.find((u) => "probation_end_date" in u.rows[0])!;
    expect(probation.rows[0].probation_end_date).toBe("2026-11-07");
    expect(probation.filters).toContainEqual({
      op: "eq",
      field: "id",
      val: SEED_IDS.employees.tlProduct,
    });

    expect(rec.uploads.length).toBe(data.documents.length);
    for (const u of rec.uploads) {
      expect(u.bucket).toBe(DOCUMENT_BUCKET);
      expect(u.options).toEqual({
        contentType: "application/pdf",
        upsert: true,
      });
      expect(
        data.documents.some(
          (d) =>
            d.storage_path === u.path && d.size_bytes === u.bytes.byteLength,
        ),
      ).toBe(true);
    }
  });

  it("documents and claims point at the live catalogue ids, resolved by key", async () => {
    const liveReceipt = "f1000000-0000-4000-8000-000000000095";
    const liveTravel = "f2000000-0000-4000-8000-000000000010";
    const rec = makeRecordingClient({
      document_types: [{ id: liveReceipt, key: "receipt" }],
      reimbursement_categories: [{ id: liveTravel, key: "travel" }],
    });
    await seedPhase6WithSupabaseClient(rec.client, { today: TODAY });
    const docs = rec.calls.find(
      (c) => c.table === "employee_documents" && c.action === "upsert",
    )!.rows;
    const receipts = docs.filter((d) =>
      (d.title as string).startsWith("Receipt:"),
    );
    expect(receipts.every((d) => d.type_id === liveReceipt)).toBe(true);
    const claims = rec.calls.find(
      (c) => c.table === "reimbursement_claims",
    )!.rows;
    expect(
      claims.find((c) => c.id === SEED_IDS.phase6.claims.submitted)!
        .category_id,
    ).toBe(liveTravel);
  });

  it("a re-run inserts no assignment that exists (0091 guard) and never lowers the letter counter", async () => {
    const rec = makeRecordingClient({
      asset_assignments: Object.values(SEED_IDS.phase6.assetAssignments).map(
        (id) => ({ id }),
      ),
      letter_counters: [{ last_number: 7 }],
    });
    await seedPhase6WithSupabaseClient(rec.client, { today: TODAY });
    expect(
      rec.calls.some(
        (c) => c.table === "asset_assignments" && c.action === "upsert",
      ),
    ).toBe(false);
    expect(
      rec.calls.some(
        (c) => c.table === "letter_counters" && c.action === "upsert",
      ),
    ).toBe(false);
  });

  it("a day that already has a real check-in keeps it: no seeded session, break or attendance for it", async () => {
    const data = getPhase6SeedData(TODAY);
    const target = data.workSessions[0]!;
    const rec = makeRecordingClient({
      work_sessions: [
        {
          id: "f3000000-0000-4000-8000-000000000001",
          employee_id: target.employee_id,
          date: target.date,
        },
      ],
    });
    await seedPhase6WithSupabaseClient(rec.client, { today: TODAY });
    const rows = (t: string) =>
      rec.calls
        .filter((c) => c.table === t && c.action === "upsert")
        .flatMap((c) => c.rows);
    expect(rows("work_sessions").some((s) => s.id === target.id)).toBe(false);
    expect(rows("work_breaks").some((b) => b.session_id === target.id)).toBe(
      false,
    );
    expect(
      rows("attendance_entries").some(
        (a) => a.employee_id === target.employee_id && a.date === target.date,
      ),
    ).toBe(false);
    expect(rows("work_sessions").length).toBe(data.workSessions.length - 1);
  });

  it("the full client seed runs Phase 6 after the F&F settlements it links to", async () => {
    const rec = makeRecordingClient();
    const result = await seedWithSupabaseClient(rec.client, {
      withTestPersonas: false,
      signIn: rec.signIn,
      today: TODAY,
    });
    expect(result.phase6?.documents).toBe(expectedPhase6Counts().documents);
    const upserts = rec.calls.filter((c) => c.action === "upsert");
    const settlements = upserts.findIndex((c) => c.table === "fnf_settlements");
    const assignments = upserts.findIndex(
      (c) => c.table === "asset_assignments",
    );
    expect(settlements).toBeGreaterThanOrEqual(0);
    expect(assignments).toBeGreaterThan(settlements);
    const teams = upserts.find((c) => c.table === "teams")!;
    expect(teams.rows.map((t) => t.department)).toEqual(
      getTeamsData().map((t) => t.department),
    );
  });
});

// =============================================================================
// 4. SQL script and rollback
// =============================================================================

describe("BE-007 SQL mode and rollback", () => {
  it("the Phase 6 SQL is insert-only for lifecycle rows and guards the asset trigger", () => {
    const sql = generatePhase6Sql(getPhase6SeedData(TODAY)).join("\n");
    expect(sql).toContain("INSERT INTO public.locations");
    expect(sql).toContain("ON CONFLICT (key) DO NOTHING");
    expect(sql).toContain(
      "(SELECT id FROM public.document_types WHERE key = 'receipt')",
    );
    expect(sql).toContain(
      "(SELECT id FROM public.reimbursement_categories WHERE key = 'travel')",
    );
    expect(sql).toContain(
      "GREATEST(public.letter_counters.last_number, EXCLUDED.last_number)",
    );
    expect(sql).toMatch(
      /INSERT INTO public\.asset_assignments \([^)]*\) SELECT .* WHERE NOT EXISTS \(SELECT 1 FROM public\.asset_assignments WHERE id = /,
    );
    expect(sql).toContain(
      "ON CONFLICT (employee_id, financial_year) DO NOTHING",
    );
    expect(sql).toContain("ON CONFLICT (employee_id, template_key) DO NOTHING");
    expect(sql).toContain("INSERT INTO public.work_sessions");
    expect(sql).toContain("ON CONFLICT (employee_id, date) DO NOTHING");
    // attendance_entries is unique per (employee_id, date, slot) since 0110
    expect(sql).toContain("ON CONFLICT (employee_id, date, slot) DO NOTHING");
    expect(sql).toMatch(
      /INSERT INTO public\.work_breaks .* WHERE EXISTS \(SELECT 1 FROM public\.work_sessions WHERE id = /,
    );
    expect(sql).toContain(
      `UPDATE public.employees SET probation_end_date = '2026-11-07'`,
    );
    expect(sql).toContain(`location_id = '${SEED_IDS.phase6.locationChennai}'`);
    expect(sql).not.toContain("DO UPDATE SET status");
    expect(sql).not.toMatch(PASSWORD_VALUE);
  });

  it("the full SQL script carries departments and runs Phase 6 inside the transaction, after payroll", () => {
    const sql = generateSqlScript();
    expect(sql).toContain(
      "INSERT INTO public.teams (id, name, lead_employee_id, department)",
    );
    expect(sql).toContain("department = EXCLUDED.department");
    const payroll = sql.indexOf(
      "PERFORM set_config('request.jwt.claim.sub', '', true);",
    );
    const phase6 = sql.indexOf("-- 17. Phase 6 data (ISS-07)");
    const commit = sql.lastIndexOf("COMMIT;");
    expect(phase6).toBeGreaterThan(payroll);
    expect(commit).toBeGreaterThan(phase6);
    expect(sql).not.toMatch(PASSWORD_VALUE);
  });

  it("the rollback SQL clears every Phase 6 table of the seeded people before deleting them", () => {
    const sql = generateRollbackSql();
    const employeesDelete = sql.indexOf("DELETE FROM public.employees");
    for (const table of [
      "reimbursement_events",
      "reimbursement_claims",
      "issued_letters",
      "asset_assignments",
      "assets",
      "employee_documents",
      "onboarding_tasks",
      "employee_tax_declarations",
      "employee_salary_history",
      "work_breaks",
      "work_sessions",
      "notifications",
      "company_holidays",
    ]) {
      const at = sql.indexOf(`DELETE FROM public.${table} `);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(employeesDelete);
    }
    expect(sql.indexOf("DELETE FROM public.locations")).toBeGreaterThan(
      employeesDelete,
    );
    expect(sql).toContain(`bucket_id = '${DOCUMENT_BUCKET}'`);
    expect(sql).not.toMatch(PASSWORD_VALUE);
  });
});

// =============================================================================
// 5. In-memory seed, seed:verify counts, rollback
// =============================================================================

describe("BE-007 seed:verify checks the Phase 6 counts", () => {
  it("seeds, verifies (core 20 + Phase 6 checks), re-seeds without duplicates, and rolls back", async () => {
    const db = new InMemoryTestDatabase();
    const first = await runSeed({ dbInstance: db, today: TODAY });
    expect(first.phase6).toEqual({
      locations: 1,
      locationHolidays: 4,
      documents: 11,
      assets: 3,
      assetAssignments: 2,
      issuedLetters: 1,
      reimbursementClaims: 2,
      taxDeclarations: 3,
      onboardingTasks: 7,
      workSessions: 29,
      notifications: 6,
      salaryHistory: 52,
    });

    const core = await verifyCompanyData(db);
    expect(core.checks.length).toBe(20);
    expect(core.passed).toBe(true);
    const phase6 = await verifyPhase6Data(db);
    expect(phase6.checks.length).toBe(12);
    for (const check of phase6.checks)
      expect({ name: check.name, passed: check.passed }).toEqual({
        name: check.name,
        passed: true,
      });

    // Tanya Kapoor's laptop is out, so her open settlement has a pending "Return ..." checkpoint
    const assetCheckpoints = db.tables.fnf_clearances!.filter(
      (c) => c.asset_assignment_id,
    );
    expect(assetCheckpoints.length).toBe(1);
    expect(assetCheckpoints[0].settlement_id).toBe(
      SEED_IDS.fnf.settlementClearance,
    );
    expect(assetCheckpoints[0].checkpoint_name).toBe(
      "Return Dell Latitude 7440",
    );
    expect(
      db.tables.assets!.filter((a) => a.status === "assigned").length,
    ).toBe(2);
    const meenakshi = db.tables.employees.find(
      (e) => e.id === SEED_IDS.employees.tlProduct,
    );
    expect(meenakshi.probation_end_date).toBe("2026-11-07");

    const counts = () =>
      Object.fromEntries(
        [
          "employee_documents",
          "assets",
          "asset_assignments",
          "reimbursement_claims",
          "work_sessions",
          "notifications",
          "employee_salary_history",
          "fnf_clearances",
          "company_holidays",
          "attendance_entries",
        ].map((t) => [t, db.tables[t]!.length]),
      );
    const before = counts();
    await runSeed({ dbInstance: db, today: TODAY });
    expect(counts()).toEqual(before);
    expect((await verifyPhase6Data(db)).passed).toBe(true);

    expect(await rollbackCompanyData(db)).toBe(true);
    for (const t of [
      "employee_documents",
      "asset_assignments",
      "reimbursement_claims",
      "reimbursement_events",
      "issued_letters",
      "onboarding_tasks",
      "employee_tax_declarations",
      "work_sessions",
      "work_breaks",
      "notifications",
      "employee_salary_history",
      "locations",
    ]) {
      expect(db.tables[t]!.length).toBe(0);
    }
    expect(db.tables.assets!.length).toBe(0);
    expect(db.tables.company_holidays!.some((h) => h.location_id)).toBe(false);
  });

  it("verify fails, naming the dataset, when Phase 6 data is missing", async () => {
    const db = new InMemoryTestDatabase();
    await runSeed({ dbInstance: db, today: TODAY });
    db.tables.asset_assignments = db.tables.asset_assignments!.filter(
      (a) => a.id !== SEED_IDS.phase6.assetAssignments.tanyaLaptop,
    );
    db.tables.fnf_clearances = db.tables.fnf_clearances!.filter(
      (c) => !c.asset_assignment_id,
    );
    db.tables.notifications = [];
    const result = await verifyPhase6Data(db);
    expect(result.passed).toBe(false);
    const failed = result.checks.filter((c) => !c.passed).map((c) => c.name);
    expect(failed.some((n) => n.startsWith("Asset Register"))).toBe(true);
    expect(failed.some((n) => n.startsWith("Notifications"))).toBe(true);
    expect(failed.length).toBe(2);
  });

  it("the in-memory stand-in keeps an existing attendance entry on a session day (DO NOTHING)", () => {
    const db = new InMemoryTestDatabase();
    const data = getPhase6SeedData(TODAY);
    const day = data.sessionAttendance[0]!;
    db.tables.attendance_entries = [
      {
        id: "f4000000-0000-4000-8000-000000000001",
        employee_id: day.employee_id,
        date: day.date,
        code_id: SEED_IDS.codes.wfh,
      },
    ];
    applyPhase6InMemory(db, data);
    const entries = db.tables.attendance_entries.filter(
      (a) => a.employee_id === day.employee_id && a.date === day.date,
    );
    expect(entries.length).toBe(1);
    expect(entries[0].code_id).toBe(SEED_IDS.codes.wfh);
  });
});
