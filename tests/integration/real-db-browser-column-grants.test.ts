/**
 * Browser column grants (migration 0113): issue inventory UIS-01, UIS-02 and UIS-21, REQ-029.
 *
 * `authenticated` reads public.employees and public.company_profile column by column (0029, 0033,
 * 0094, 0095). Columns added after those grants were unreadable by the browser role, so
 * companyProfileQuery failed on every screen (UIS-01) and HR Reports failed with "permission denied
 * for table employees" (UIS-02). No test caught the drift (UIS-21).
 *
 * 1. Catalog: the six columns 0113 grants are readable by `authenticated`; the salary, bank, tax,
 *    statutory and personal columns are still not, and 0113 adds no write or anon access.
 * 2. Source scan: every read of the two tables made with the browser client, or with the caller's
 *    own JWT inside a server function, names only columns `authenticated` can read. A read that
 *    starts naming a column without a grant fails here with its file and line.
 * 3. The reads behind UIS-01 and UIS-02 run as the browser role, with the columns taken from src.
 *
 * The database parts run only when TEST_DATABASE_URL points at a database with every migration
 * applied (see tests/README.md). Each database call runs in its own rolled-back transaction.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Table = "employees" | "company_profile";
const TABLES: readonly Table[] = ["employees", "company_profile"];
const isTable = (name: string | undefined): name is Table =>
  TABLES.includes(name as Table);

/** What 0113 grants SELECT on. */
const GRANTED_BY_0099: Record<Table, readonly string[]> = {
  company_profile: ["logo_pdf_url", "optional_holiday_quota"],
  employees: [
    "classification",
    "deleted_at",
    "is_archived",
    "alumni_access_until",
  ],
};

/** Salary, bank, tax and statutory identifiers, and personal data: never readable by the browser role. */
const NEVER_READABLE: Record<Table, readonly string[]> = {
  employees: [
    "base_salary",
    "pay_frequency",
    "bank_name",
    "bank_account_number",
    "bank_ifsc",
    "bank_account_holder_name",
    "pan",
    "uan",
    "esi_number",
    "monthly_tds",
    "tax_regime",
    "tax_regime_declared_at",
    "dob",
    "gender",
    "current_address",
    "permanent_address",
    "emergency_contact_name",
    "emergency_contact_phone",
  ],
  company_profile: ["cin", "gstin", "pan", "tan"],
};

// ---------------------------------------------------------------------------------------------
// Source scan
// ---------------------------------------------------------------------------------------------

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const relPath = (file: string) => relative(root, file).split(sep).join("/");

/**
 * Server-only modules (*.server.ts) that hold caller-JWT reads moved out of a *.functions.ts file
 * (the handler body now lives in a Core function taking `{ supabase }` from the server context).
 */
const CALLER_JWT_SERVER_MODULES = new Set(["src/lib/payroll.server.ts"]);

/** Everything under src except other server-only modules (*.server.ts) and the generated types. */
const sourceFiles: string[] = (function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) &&
      (!/\.server\.tsx?$/.test(name) ||
        CALLER_JWT_SERVER_MODULES.has(
          relative(root, path).split(sep).join("/"),
        ))
      ? [path]
      : [];
  });
})(join(root, "src")).filter(
  (file) => relPath(file) !== "src/integrations/supabase/types.ts",
);

const texts = new Map<string, string>();
const sourceText = (file: string): string => {
  let text = texts.get(file);
  if (text === undefined) {
    text = readFileSync(file, "utf8");
    texts.set(file, text);
  }
  return text;
};

const lineAt = (text: string, index: number) =>
  text.slice(0, index).split("\n").length;

/** Index of the quote that closes the string literal opening at `start`. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (quote === "`" && c === "$" && text[i + 1] === "{")
      i = bracketEnd(text, i + 1) - 1;
    else if (c === quote) return i;
  }
  return text.length;
}

/** Index just past the bracket that closes the one at `open`. Strings and comments are skipped. */
function bracketEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") i = stringEnd(text, i);
    else if (c === "/" && text[i + 1] === "/") {
      const eol = text.indexOf("\n", i);
      i = eol === -1 ? text.length : eol;
    } else if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close === -1 ? text.length : close + 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Splits on `separator` where it is outside brackets and string literals. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") i = stringEnd(text, i);
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(last, i));
      last = i + 1;
    }
  }
  parts.push(text.slice(last));
  return parts;
}

/** The initializer of `const name = ...` in `text`, up to the closing semicolon. */
function constantInitializer(name: string, text: string): string | null {
  const m = new RegExp(`\\b(?:const|let)\\s+${name}\\s*(?::[^=]+)?=\\s*`).exec(
    text,
  );
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") i = stringEnd(text, i);
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) return text.slice(start, i);
      depth--;
    } else if (c === ";" && depth === 0) return text.slice(start, i);
  }
  return text.slice(start);
}

/** A constant declared in `text`, or exported by another source file. */
function findConstant(
  name: string,
  text: string,
): { expr: string; text: string } | null {
  const local = constantInitializer(name, text);
  if (local !== null) return { expr: local, text };
  for (const file of sourceFiles) {
    const other = sourceText(file);
    if (!new RegExp(`\\bexport\\s+const\\s+${name}\\b`).test(other)) continue;
    const init = constantInitializer(name, other);
    if (init !== null) return { expr: init, text: other };
  }
  return null;
}

/**
 * The string value of a select argument: string and template literals, constants and `+`
 * concatenations of them. Null when it is built at run time.
 */
function resolveString(expr: string, text: string, depth = 0): string | null {
  if (depth > 5) return null;
  let out = "";
  for (const raw of splitTopLevel(expr.trim(), "+")) {
    const part = raw.trim().replace(/\s+as\s+const$/, "");
    if (/^"[\s\S]*"$/.test(part) || /^'[\s\S]*'$/.test(part)) {
      out += part.slice(1, -1);
    } else if (/^`[\s\S]*`$/.test(part)) {
      let resolved = true;
      out += part.slice(1, -1).replace(/\$\{([^}]*)\}/g, (_, inner: string) => {
        const value = resolveString(inner, text, depth + 1);
        if (value === null) resolved = false;
        return value ?? "";
      });
      if (!resolved) return null;
    } else if (/^[A-Za-z_$][\w$]*$/.test(part)) {
      const found = findConstant(part, text);
      const value = found && resolveString(found.expr, found.text, depth + 1);
      if (value === null || value === undefined) return null;
      out += value;
    } else {
      return null;
    }
  }
  return out;
}

type ColumnRef = { table: Table; column: string };

/** Columns a PostgREST select string names in the two tables, following embedded resources. */
function selectColumns(select: string, table: string, refs: ColumnRef[]) {
  for (const raw of splitTopLevel(select, ",")) {
    const item = raw.trim().replace(/^\.\.\./, "");
    if (!item) continue;
    // alias:resource!hint(columns), e.g. employee:employees!reimbursement_claims_employee_id_fkey(id, name)
    const embed =
      /^(?:[\w$]+\s*:\s*)?([\w$]+)(?:\s*!\s*[\w$]+)*\s*\(([\s\S]*)\)$/.exec(
        item,
      );
    if (embed) {
      selectColumns(embed[2]!, embed[1]!, refs);
      continue;
    }
    const column = item
      .replace(/^[\w$]+\s*:(?!:)\s*/, "") // alias:
      .split("::")[0]! // ::cast
      .split("->")[0]! // json path
      .trim();
    if (isTable(table)) refs.push({ table, column });
  }
}

/** supabase-js filter and order methods whose first argument is a column name. */
const COLUMN_METHODS = new Set([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "ilike",
  "is",
  "in",
  "contains",
  "containedBy",
  "overlaps",
  "textSearch",
  "not",
  "filter",
  "order",
]);

/** Columns in a PostgREST `or` string such as "offboarding_status.neq.active,exit_date.not.is.null". */
function orColumns(expr: string, table: string, refs: ColumnRef[]) {
  for (const raw of splitTopLevel(expr, ",")) {
    const item = raw.trim();
    const nested = /^(?:not\.)?(?:and|or)\(([\s\S]*)\)$/.exec(item);
    if (nested) orColumns(nested[1]!, table, refs);
    else if (isTable(table) && /^[\w$]+\./.test(item))
      refs.push({ table, column: item.split(".")[0]! });
  }
}

function filterColumns(
  call: { method: string; args: string },
  table: string,
  text: string,
  refs: ColumnRef[],
) {
  const first = splitTopLevel(call.args, ",")[0] ?? "";
  if (call.method === "or") {
    const value = resolveString(first, text);
    if (value !== null) orColumns(value, table, refs);
    return;
  }
  if (!COLUMN_METHODS.has(call.method)) return;
  const name = resolveString(first, text);
  if (!name) return;
  // "employees.team_id" filters an embedded resource
  const [owner, column] = name.includes(".")
    ? (name.split(".", 2) as [string, string])
    : [table, name];
  if (isTable(owner)) refs.push({ table: owner, column });
}

/** The `.method(args)` calls chained from `at`. */
function readChain(
  text: string,
  at: number,
): { method: string; args: string }[] {
  const calls: { method: string; args: string }[] = [];
  const step = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>\s*)?\(/;
  for (let i = at; ;) {
    const m = step.exec(text.slice(i, i + 400));
    if (!m) return calls;
    const open = i + m[0].length - 1;
    const close = bracketEnd(text, open);
    calls.push({ method: m[1]!, args: text.slice(open + 1, close - 1) });
    i = close;
  }
}

/** The expression `.from(` is called on, read backwards from the dot. */
function receiverBefore(text: string, dot: number): string {
  let i = dot - 1;
  while (i >= 0 && /\s/.test(text[i]!)) i--;
  if (text[i] === ")") {
    // (supabase as any).from(...) or (await admin()).from(...)
    let depth = 0;
    for (let j = i; j >= 0; j--) {
      if (text[j] === ")") depth++;
      else if (text[j] === "(" && --depth === 0) return text.slice(j + 1, i);
    }
    return "";
  }
  // an identifier chain such as `context.supabase`, possibly split across lines
  let start = i + 1;
  for (;;) {
    let j = start - 1;
    while (j >= 0 && /[\w$]/.test(text[j]!)) j--;
    start = j + 1;
    let k = j;
    while (k >= 0 && /\s/.test(text[k]!)) k--;
    if (text[k] !== ".") break;
    let p = k - 1;
    while (p >= 0 && /\s/.test(text[p]!)) p--;
    if (!/[\w$]/.test(text[p] ?? "")) break;
    start = p + 1;
  }
  return text.slice(start, i + 1);
}

/**
 * Whether the client a `.from(` is called on is subject to the column grants. The codebase names
 * clients consistently:
 *   - `supabase` is the browser client (src/integrations/supabase/client), or in a server function
 *     the caller's JWT client taken from `context` or handed to a helper as `supabase`;
 *   - `context.supabase` is the caller's JWT client;
 *   - `db` is the service-role client (`await admin()`), except where a handler assigns
 *     `const db = context.supabase` (getHrReportsFn, getPilotReconciliationFn);
 *   - `admin`, `supabaseAdmin` and `adminDb` are the service role.
 * Service-role reads bypass the grants and are not checked.
 */
function usesCallerClient(text: string, dot: number): boolean {
  const receiver = receiverBefore(text, dot)
    .replace(/^\s*await\s+/, "")
    .replace(/\s+as\s+[\s\S]*$/, "")
    .replace(/\s+/g, "");
  if (receiver === "supabase" || receiver === "context.supabase") return true;
  if (receiver !== "db") return false;
  // the nearest declaration of `db` above the call: `const db = ...` or a typed parameter `db: ...`
  const declarations = [
    ...text
      .slice(0, dot)
      .matchAll(
        /\b(?:const|let)\s+db\b[^=;]*=\s*([^;]*)|[(,]\s*db\s*\??\s*:(?!:)/g,
      ),
  ];
  return /^context\.supabase\b/.test(declarations.at(-1)?.[1]?.trim() ?? "");
}

type Read = { where: string; file: string; refs: ColumnRef[] };

function scanReads(): { reads: Read[]; unresolved: string[] } {
  const reads: Read[] = [];
  const unresolved: string[] = [];
  for (const file of sourceFiles) {
    const text = sourceText(file);
    for (const m of text.matchAll(/\.\s*from\(\s*(["'])(\w+)\1/g)) {
      const dot = m.index!;
      if (!usesCallerClient(text, dot)) continue;
      const fromTable = m[2]!;
      const chain = readChain(text, bracketEnd(text, text.indexOf("(", dot)));
      const select = chain.find((c) => c.method === "select");
      if (!select) continue;
      const where = `${relPath(file)}:${lineAt(text, dot)}`;
      const firstArg = (splitTopLevel(select.args, ",")[0] ?? "").trim();
      const columns = firstArg === "" ? "*" : resolveString(firstArg, text);
      if (columns === null) {
        if (isTable(fromTable)) unresolved.push(where);
        continue;
      }
      const refs: ColumnRef[] = [];
      selectColumns(columns, fromTable, refs);
      for (const call of chain) filterColumns(call, fromTable, text, refs);
      const unique = new Map(refs.map((r) => [`${r.table}.${r.column}`, r]));
      if (unique.size > 0)
        reads.push({ where, file: relPath(file), refs: [...unique.values()] });
    }
  }
  return { reads, unresolved };
}

const scan = scanReads();

/**
 * Reads that exist to prove columns are NOT readable: the database health check selects the
 * company tax identifiers with the caller's client and reports a pass when that is refused.
 */
const DENIAL_PROBES: readonly {
  file: string;
  table: Table;
  columns: string[];
}[] = [
  {
    file: "src/lib/database-health.functions.ts",
    table: "company_profile",
    columns: ["gstin", "pan", "cin"],
  },
];
const isDenialProbe = (read: Read) =>
  DENIAL_PROBES.some(
    (p) =>
      p.file === read.file &&
      read.refs.every(
        (r) => r.table === p.table && p.columns.includes(r.column),
      ),
  );

/** Reads the scan must find, so that it cannot pass by finding nothing. */
const MUST_FIND: readonly { file: string; table: Table; columns: string[] }[] =
  [
    // UIS-01: companyProfileQuery
    {
      file: "src/lib/employees.queries.ts",
      table: "company_profile",
      columns: ["logo_pdf_url", "display_aliases"],
    },
    // meQuery / employeesQuery through the EMPLOYEE_COLUMNS constant
    {
      file: "src/lib/employees.queries.ts",
      table: "employees",
      columns: ["location_id", "user_id"],
    },
    // UIS-02: getHrReportsFn (`const db = context.supabase`), filtered on deleted_at
    {
      file: "src/lib/hr-reports.functions.ts",
      table: "employees",
      columns: ["classification", "deleted_at"],
    },
    {
      file: "src/lib/pilot-reconciliation.functions.ts",
      table: "employees",
      columns: ["deleted_at", "is_archived"],
    },
    // payslipDownloadUrl
    {
      file: "src/lib/payroll.server.ts",
      table: "employees",
      columns: ["alumni_access_until"],
    },
    // listProbation
    {
      file: "src/lib/onboarding-checklist.functions.ts",
      table: "employees",
      columns: ["probation_end_date", "probation_status"],
    },
  ];

function findRead(
  file: string,
  table: Table,
  columns: readonly string[],
): Read {
  const read = scan.reads.find(
    (r) =>
      r.file === file &&
      columns.every((c) =>
        r.refs.some((x) => x.table === table && x.column === c),
      ),
  );
  if (!read)
    throw new Error(
      `no read of ${table} (${columns.join(", ")}) found in ${file}`,
    );
  return read;
}

const PLAIN_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/** A quoted column list for one table of a read; names come from src, so they are checked first. */
function columnList(read: Read, table: Table): string {
  const columns = [
    ...new Set(read.refs.filter((r) => r.table === table).map((r) => r.column)),
  ];
  for (const c of columns)
    if (!PLAIN_IDENTIFIER.test(c))
      throw new Error(`unexpected column name ${c} in ${read.where}`);
  return columns.map((c) => `"${c}"`).join(", ");
}

describe("source scan of browser and caller-JWT reads (UIS-21)", () => {
  test("every read on the two tables has a select list the scan can resolve", () => {
    expect(scan.unresolved).toEqual([]);
  });

  // The claims read goes through a helper (readClaims) that takes the caller's client and a column
  // string built at run time, so the scan cannot resolve it. Pin the embedded employees columns
  // here; employee_code is browser-granted (it is in EMPLOYEE_COLUMNS, covered above).
  test("reimbursement claims embed granted employees columns, read with the caller's client", () => {
    const text = sourceText(join(root, "src/lib/reimbursements.functions.ts"));
    expect(text).toContain(
      "employees!reimbursement_claims_employee_id_fkey(id, name, employee_code)",
    );
    const calls = [...text.matchAll(/await readClaims\(([^,]*),/g)].map(
      (m) => m[1],
    );
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c === "context.supabase")).toBe(true);
  });

  for (const expected of MUST_FIND) {
    test(`finds the ${expected.table} read in ${expected.file} (${expected.columns.join(", ")})`, () => {
      expect(() =>
        findRead(expected.file, expected.table, expected.columns),
      ).not.toThrow();
    });
  }

  test("finds the database health masking probe", () => {
    expect(scan.reads.filter(isDenialProbe).map((r) => r.file)).toEqual(
      DENIAL_PROBES.map((p) => p.file),
    );
  });

  test("leaves service-role reads out (salary and bank columns are read only through admin())", () => {
    const leaked = scan.reads.filter((r) =>
      r.refs.some(
        (x) => x.column === "base_salary" || x.column === "bank_account_number",
      ),
    );
    expect(leaked.map((r) => r.where)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------------------------

type GrantRow = {
  table_name: string;
  column_name: string;
  readable: boolean;
  insertable: boolean;
  updatable: boolean;
  anon_readable: boolean;
};

type ColumnAccess = {
  readable: boolean;
  insertable: boolean;
  updatable: boolean;
  anonReadable: boolean;
};

let accessPromise: Promise<Map<string, ColumnAccess>> | undefined;

/** Column privileges on the two tables, keyed "table.column". has_column_privilege sees every grant. */
function columnAccess(): Promise<Map<string, ColumnAccess>> {
  accessPromise ??= asRole<GrantRow[]>(
    "service_role",
    (tx) => tx`
      SELECT c.relname AS table_name, a.attname AS column_name,
             has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT') AS readable,
             has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT') AS insertable,
             has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE') AS updatable,
             has_column_privilege('anon', c.oid, a.attnum, 'SELECT') AS anon_readable
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY(${[...TABLES]}::text[])
        AND a.attnum > 0 AND NOT a.attisdropped`,
  ).then(
    (rows) =>
      new Map(
        rows.map((r) => [
          `${r.table_name}.${r.column_name}`,
          {
            readable: r.readable,
            insertable: r.insertable,
            updatable: r.updatable,
            anonReadable: r.anon_readable,
          },
        ]),
      ),
  );
  return accessPromise;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: browser column grants (0113)",
  () => {
    for (const table of TABLES) {
      for (const column of GRANTED_BY_0099[table]) {
        test(`authenticated can read ${table}.${column}`, async () => {
          const access = await columnAccess();
          expect(access.get(`${table}.${column}`)?.readable).toBe(true);
        });
      }
    }

    for (const table of TABLES) {
      test(`the sensitive ${table} columns exist and stay unreadable by authenticated`, async () => {
        const access = await columnAccess();
        const missing = NEVER_READABLE[table].filter(
          (c) => !access.has(`${table}.${c}`),
        );
        const readable = NEVER_READABLE[table].filter(
          (c) => access.get(`${table}.${c}`)?.readable,
        );
        expect({ missing, readable }).toEqual({ missing: [], readable: [] });
      });
    }

    test("0113 grants reads only: no browser write and no anon read on the employees columns", async () => {
      const access = await columnAccess();
      const extra = GRANTED_BY_0099.employees.flatMap((c) => {
        const a = access.get(`employees.${c}`);
        return [
          a?.insertable ? `authenticated INSERT ${c}` : null,
          a?.updatable ? `authenticated UPDATE ${c}` : null,
          a?.anonReadable ? `anon SELECT ${c}` : null,
        ].filter((x) => x !== null);
      });
      expect(extra).toEqual([]);
    });

    test("every column a browser or caller-JWT read names on employees/company_profile is readable by authenticated", async () => {
      const access = await columnAccess();
      const failures: string[] = [];
      for (const read of scan.reads.filter((r) => !isDenialProbe(r))) {
        for (const { table, column } of read.refs) {
          if (column === "*") {
            const unreadable = [...access.entries()].filter(
              ([key, a]) => key.startsWith(`${table}.`) && !a.readable,
            );
            if (unreadable.length > 0)
              failures.push(
                `${read.where} selects ${table}.* (unreadable columns exist)`,
              );
            continue;
          }
          const a = access.get(`${table}.${column}`);
          if (!a)
            failures.push(
              `${read.where} names ${table}.${column}, which does not exist`,
            );
          else if (!a.readable)
            failures.push(
              `${read.where} names ${table}.${column}, which authenticated cannot read`,
            );
        }
      }
      expect(failures).toEqual([]);
    });

    test("the database health masking probe still finds the company tax identifiers unreadable", async () => {
      const access = await columnAccess();
      const probes = scan.reads.filter(isDenialProbe);
      expect(probes.length).toBe(DENIAL_PROBES.length);
      const readable = probes.flatMap((p) =>
        p.refs
          .filter(
            (r) => access.get(`${r.table}.${r.column}`)?.readable !== false,
          )
          .map((r) => `${p.where} ${r.table}.${r.column}`),
      );
      expect(readable).toEqual([]);
    });

    test("UIS-01: a signed-in employee can run companyProfileQuery's select and gets the row", async () => {
      const read = findRead("src/lib/employees.queries.ts", "company_profile", [
        "logo_pdf_url",
      ]);
      const { visible, total } = await asRole("authenticated", async (tx) => {
        const rows = await tx.unsafe(
          `SELECT ${columnList(read, "company_profile")} FROM public.company_profile WHERE id = 1`,
        );
        await tx.unsafe("RESET ROLE");
        const [{ total }] =
          await tx`SELECT count(*)::int AS total FROM public.company_profile WHERE id = 1`;
        return { visible: rows.length, total };
      });
      expect(visible).toBe(total);
    });

    test("UIS-02: HR Reports' employee read runs for an HR admin and leaves out deleted people", async () => {
      const read = findRead("src/lib/hr-reports.functions.ts", "employees", [
        "classification",
        "deleted_at",
      ]);
      let deletedId = "";
      const { rows, f } = await asRole(
        "authenticated",
        async (tx, f: Fixture) => ({
          // PostgREST's query for .select(...).is("deleted_at", null).order("id")
          rows: await tx.unsafe(
            `SELECT ${columnList(read, "employees")} FROM public.employees WHERE deleted_at IS NULL ORDER BY id`,
          ),
          f,
        }),
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            const [row] = await tx`
            INSERT INTO public.employees (name, email, team_id, deleted_at, is_archived)
            VALUES ('Fixture Deleted', ${`deleted-${f.userId}@example.test`}, ${f.teamId}, now(), true)
            RETURNING id`;
            deletedId = row.id;
          },
        },
      );
      const ids = rows.map((r: { id: string }) => r.id);
      expect(ids).toEqual(
        expect.arrayContaining([
          f.employeeId,
          f.colleagueEmployeeId,
          f.teammateEmployeeId,
        ]),
      );
      expect(deletedId).not.toBe("");
      expect(ids).not.toContain(deletedId);
      expect(
        rows.find(
          (r: { id: string; classification: string }) => r.id === f.employeeId,
        )?.classification,
      ).toBe("full_time");
    });

    test("the new columns do not widen row access: an employee reads their own row, not another team's", async () => {
      const { ids, f } = await asRole(
        "authenticated",
        async (tx, f: Fixture) => ({
          ids: (
            await tx`SELECT id, classification, deleted_at, is_archived, alumni_access_until FROM public.employees`
          ).map((r: { id: string }) => r.id),
          f,
        }),
      );
      expect(ids).toContain(f.employeeId);
      expect(ids).not.toContain(f.colleagueEmployeeId);
    });
  },
);
