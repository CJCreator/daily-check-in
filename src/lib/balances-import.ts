/**
 * Phase 7 step 2: opening leave balances loaded from one CSV.
 *
 * Pure parsing, validation and report helpers. No database access here: the server module hands
 * in the employees, leave codes and current balances as a ValidationContext, so every rule can be
 * tested on its own. The import SETS the accrued balance to `opening_days`, so uploading the same
 * file twice changes nothing the second time.
 */

import { sanitizeCsvField } from "@/lib/csv";

export const DEFAULT_REASON = "Opening balance, migration to CheckInDaily";
export const COMMIT_CHUNK_SIZE = 50;
export const MAX_IMPORT_ROWS = 5000;
export const MAX_DAYS = 366;
export const MAX_REASON_LENGTH = 500;

/** One data row as read from the file: everything is still text. */
export type RawImportRow = {
  /** 1-based line number of the data row in the file, counting the header as line 1. */
  line: number;
  employeeCode: string;
  email: string;
  leaveCode: string;
  year: string;
  openingDays: string;
  carriedForwardDays: string;
  reason: string;
};

export type ParsedImportFile = {
  rows: RawImportRow[];
  /** Data lines with content, including rows ignored because both day columns are blank. */
  fileRowCount: number;
  /** Rows with an employee and a leave code but no days typed yet (an untouched template row). */
  ignoredBlank: number;
  missingColumns: string[];
  unknownColumns: string[];
};

const HEADER_ALIASES: Record<string, keyof RawImportRow | "ignored"> = {
  employee_code: "employeeCode",
  employee_id: "employeeCode",
  emp_code: "employeeCode",
  employee_no: "employeeCode",
  employee_number: "employeeCode",
  email: "email",
  email_address: "email",
  work_email: "email",
  leave_code: "leaveCode",
  leave_type_code: "leaveCode",
  leave_type: "leaveCode",
  leave: "leaveCode",
  short_code: "leaveCode",
  year: "year",
  opening_days: "openingDays",
  opening_balance: "openingDays",
  opening: "openingDays",
  accrued_days: "openingDays",
  carried_forward_days: "carriedForwardDays",
  carried_forward: "carriedForwardDays",
  carry_forward: "carriedForwardDays",
  carry_forward_days: "carriedForwardDays",
  reason: "reason",
  employee_name: "ignored",
  name: "ignored",
};

export function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** RFC 4180 style reader: quoted commas, doubled quotes, CRLF or LF or CR, leading BOM. */
export function parseCsvText(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ",") {
      endCell();
      i += 1;
    } else if (ch === "\r") {
      endRow();
      i += text[i + 1] === "\n" ? 2 : 1;
    } else if (ch === "\n") {
      endRow();
      i += 1;
    } else {
      cell += ch;
      i += 1;
    }
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/** Reads the file into raw rows. Values are trimmed; completely empty lines are dropped. */
export function parseBalancesCsv(text: string): ParsedImportFile {
  const table = parseCsvText(text);
  const headerIndex = table.findIndex((r) => r.some((c) => c.trim() !== ""));
  if (headerIndex < 0) {
    return {
      rows: [],
      fileRowCount: 0,
      ignoredBlank: 0,
      missingColumns: [
        "employee_code or email",
        "leave_code",
        "year",
        "opening_days",
      ],
      unknownColumns: [],
    };
  }
  const header = table[headerIndex]!.map(normalizeHeader);
  const columnOf = new Map<keyof RawImportRow, number>();
  const unknownColumns: string[] = [];
  header.forEach((h, idx) => {
    if (h === "") return;
    const target = HEADER_ALIASES[h];
    if (target === undefined) {
      unknownColumns.push(table[headerIndex]![idx]!.trim());
    } else if (target !== "ignored" && !columnOf.has(target)) {
      columnOf.set(target, idx);
    }
  });

  const missingColumns: string[] = [];
  if (!columnOf.has("employeeCode") && !columnOf.has("email")) {
    missingColumns.push("employee_code or email");
  }
  if (!columnOf.has("leaveCode")) missingColumns.push("leave_code");
  if (!columnOf.has("year")) missingColumns.push("year");
  if (!columnOf.has("openingDays")) missingColumns.push("opening_days");

  const rows: RawImportRow[] = [];
  let fileRowCount = 0;
  let ignoredBlank = 0;
  for (let r = headerIndex + 1; r < table.length; r++) {
    const cells = table[r]!;
    if (cells.every((c) => c.trim() === "")) continue;
    fileRowCount += 1;
    const get = (key: keyof RawImportRow): string => {
      const idx = columnOf.get(key);
      return idx === undefined ? "" : (cells[idx] ?? "").trim();
    };
    const row: RawImportRow = {
      line: r + 1,
      employeeCode: get("employeeCode"),
      email: get("email"),
      leaveCode: get("leaveCode"),
      year: get("year"),
      openingDays: get("openingDays"),
      carriedForwardDays: get("carriedForwardDays"),
      reason: get("reason"),
    };
    if (row.openingDays === "" && row.carriedForwardDays === "") {
      ignoredBlank += 1;
      continue;
    }
    rows.push(row);
  }
  return { rows, fileRowCount, ignoredBlank, missingColumns, unknownColumns };
}

// ---------------------------------------------------------------------------
// Validation

export type EmployeeRef = {
  id: string;
  name: string;
  employee_code: string | null;
  email: string;
  active: boolean;
  is_archived: boolean;
  deleted_at: string | null;
};

export type CodeRef = {
  id: string;
  short_code: string;
  label: string;
  archived: boolean;
  /** True when the code has a leave rule or any balance row, so it is a balance-tracked leave. */
  hasBalance: boolean;
};

export type BalanceRef = {
  id: string;
  employee_id: string;
  code_id: string;
  year: number;
  carried_forward_days: number;
  accrued_days: number;
  used_days: number;
};

export type ValidationContext = {
  employees: EmployeeRef[];
  codes: CodeRef[];
  balances: BalanceRef[];
  currentYear: number;
};

export type BalanceSnapshot = {
  exists: boolean;
  accrued: number;
  carriedForward: number;
  used: number;
  closing: number;
};

export type RowStatus = "change" | "no_change" | "error";

export type ValidatedRow = {
  line: number;
  status: RowStatus;
  message: string;
  employeeId: string | null;
  employeeName: string;
  employeeCode: string;
  email: string;
  codeId: string | null;
  leaveCode: string;
  year: number | null;
  openingDays: number | null;
  /** null when the file gave no carried-forward value (the existing one is kept). */
  carriedForwardDays: number | null;
  reason: string;
  current: BalanceSnapshot | null;
  resulting: BalanceSnapshot | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const cents = (n: number) => Math.round(n * 100);

/** Parses one day value. Blank is allowed only where the caller says so. */
export function parseDays(
  raw: string,
  label: string,
): { value: number } | { error: string } {
  const text = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    return { error: `${label} must be a number, got "${text}".` };
  }
  if (text.startsWith("-")) {
    return { error: `${label} cannot be negative.` };
  }
  const decimals = text.split(".")[1];
  if (decimals && decimals.length > 2) {
    return { error: `${label} can have at most 2 decimal places.` };
  }
  const value = Number(text);
  if (value > MAX_DAYS) {
    return { error: `${label} cannot be more than ${MAX_DAYS}.` };
  }
  return { value };
}

function snapshot(
  b: Pick<
    BalanceRef,
    "accrued_days" | "carried_forward_days" | "used_days"
  > | null,
): BalanceSnapshot {
  if (!b) {
    return {
      exists: false,
      accrued: 0,
      carriedForward: 0,
      used: 0,
      closing: 0,
    };
  }
  const accrued = Number(b.accrued_days);
  const carriedForward = Number(b.carried_forward_days);
  const used = Number(b.used_days);
  return {
    exists: true,
    accrued,
    carriedForward,
    used,
    closing: round2(carriedForward + accrued - used),
  };
}

export function balanceKey(employeeId: string, codeId: string, year: number) {
  return `${employeeId}|${codeId}|${year}`;
}

/** What the balance would hold after the import row is applied. */
export function resultingSnapshot(
  current: BalanceSnapshot,
  openingDays: number,
  carriedForwardDays: number | null,
): BalanceSnapshot {
  const carriedForward = carriedForwardDays ?? current.carriedForward;
  return {
    exists: true,
    accrued: openingDays,
    carriedForward,
    used: current.used,
    closing: round2(carriedForward + openingDays - current.used),
  };
}

/** True when applying the row would change the stored values. */
export function rowChangesBalance(
  current: BalanceSnapshot,
  openingDays: number,
  carriedForwardDays: number | null,
): boolean {
  if (!current.exists) return true;
  if (cents(current.accrued) !== cents(openingDays)) return true;
  return (
    carriedForwardDays !== null &&
    cents(current.carriedForward) !== cents(carriedForwardDays)
  );
}

function emptyRow(raw: RawImportRow): ValidatedRow {
  return {
    line: raw.line,
    status: "error",
    message: "",
    employeeId: null,
    employeeName: "",
    employeeCode: raw.employeeCode,
    email: raw.email,
    codeId: null,
    leaveCode: raw.leaveCode,
    year: null,
    openingDays: null,
    carriedForwardDays: null,
    reason: raw.reason || DEFAULT_REASON,
    current: null,
    resulting: null,
  };
}

/**
 * Validates every row against the context. Returns one result per input row, in order. A row with
 * any problem is "error" with the first problem as its message; nothing is written here.
 */
export function validateImportRows(
  rows: RawImportRow[],
  ctx: ValidationContext,
): ValidatedRow[] {
  const byCode = new Map<string, EmployeeRef>();
  const byEmail = new Map<string, EmployeeRef>();
  for (const e of ctx.employees) {
    if (e.employee_code) byCode.set(e.employee_code.trim().toLowerCase(), e);
    byEmail.set(e.email.trim().toLowerCase(), e);
  }
  const codeByShort = new Map<string, CodeRef>();
  for (const c of ctx.codes)
    codeByShort.set(c.short_code.trim().toLowerCase(), c);
  const balanceByKey = new Map<string, BalanceRef>();
  for (const b of ctx.balances) {
    balanceByKey.set(balanceKey(b.employee_id, b.code_id, b.year), b);
  }

  const results = rows.map((raw): ValidatedRow => {
    const out = emptyRow(raw);
    const fail = (message: string): ValidatedRow => ({
      ...out,
      status: "error",
      message,
    });

    // Employee
    if (!raw.employeeCode && !raw.email) {
      return fail("Give an employee_code or an email.");
    }
    const viaCode = raw.employeeCode
      ? byCode.get(raw.employeeCode.toLowerCase())
      : undefined;
    const viaEmail = raw.email
      ? byEmail.get(raw.email.toLowerCase())
      : undefined;
    if (raw.employeeCode && !viaCode && !raw.email) {
      return fail(`Unknown employee code "${raw.employeeCode}".`);
    }
    if (raw.email && !viaEmail && !raw.employeeCode) {
      return fail(`Unknown employee email "${raw.email}".`);
    }
    if (raw.employeeCode && raw.email) {
      if (!viaCode && !viaEmail) {
        return fail(
          `Unknown employee: code "${raw.employeeCode}" and email "${raw.email}" match nobody.`,
        );
      }
      if (viaCode && viaEmail && viaCode.id !== viaEmail.id) {
        return fail(
          "The employee_code and the email belong to different people.",
        );
      }
      if (!viaCode) {
        return fail(`Unknown employee code "${raw.employeeCode}".`);
      }
      if (!viaEmail) {
        return fail(`Unknown employee email "${raw.email}".`);
      }
    }
    const employee = (viaCode ?? viaEmail)!;
    out.employeeId = employee.id;
    out.employeeName = employee.name;
    out.employeeCode = employee.employee_code ?? raw.employeeCode;
    out.email = employee.email;
    if (!employee.active || employee.is_archived || employee.deleted_at) {
      return fail(`${employee.name} is inactive or archived.`);
    }

    // Leave code
    if (!raw.leaveCode) return fail("leave_code is required.");
    const code = codeByShort.get(raw.leaveCode.toLowerCase());
    if (!code) return fail(`Unknown leave code "${raw.leaveCode}".`);
    out.codeId = code.id;
    out.leaveCode = code.short_code;
    if (code.archived)
      return fail(`Leave code ${code.short_code} is archived.`);
    if (!code.hasBalance) {
      return fail(`${code.short_code} does not keep a leave balance.`);
    }

    // Year
    if (!/^\d{4}$/.test(raw.year)) {
      return fail(`year must be a 4-digit year, got "${raw.year}".`);
    }
    const year = Number(raw.year);
    if (year < ctx.currentYear - 1 || year > ctx.currentYear + 1) {
      return fail(
        `year ${year} is outside ${ctx.currentYear - 1} to ${ctx.currentYear + 1}.`,
      );
    }
    out.year = year;

    // Days
    if (raw.openingDays === "") return fail("opening_days is required.");
    const opening = parseDays(raw.openingDays, "opening_days");
    if ("error" in opening) return fail(opening.error);
    out.openingDays = opening.value;
    if (raw.carriedForwardDays !== "") {
      const cf = parseDays(raw.carriedForwardDays, "carried_forward_days");
      if ("error" in cf) return fail(cf.error);
      out.carriedForwardDays = cf.value;
    }

    if (out.reason.length > MAX_REASON_LENGTH) {
      return fail(`reason must be ${MAX_REASON_LENGTH} characters or fewer.`);
    }

    const existing = balanceByKey.get(balanceKey(employee.id, code.id, year));
    const current = snapshot(existing ?? null);
    out.current = current;
    out.resulting = resultingSnapshot(
      current,
      opening.value,
      out.carriedForwardDays,
    );
    if (rowChangesBalance(current, opening.value, out.carriedForwardDays)) {
      out.status = "change";
      out.message = current.exists
        ? "Will update the balance."
        : "Will create the balance.";
    } else {
      out.status = "no_change";
      out.message = "No change.";
    }
    return out;
  });

  // Duplicate employee + code + year rows in the file: every copy is refused.
  const firstLineOf = new Map<string, number>();
  for (const r of results) {
    if (r.employeeId && r.codeId && r.year !== null && r.status !== "error") {
      const key = balanceKey(r.employeeId, r.codeId, r.year);
      const seen = firstLineOf.get(key);
      if (seen === undefined) firstLineOf.set(key, r.line);
    }
  }
  const counts = new Map<string, number>();
  for (const r of results) {
    if (r.employeeId && r.codeId && r.year !== null && r.status !== "error") {
      const key = balanceKey(r.employeeId, r.codeId, r.year);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return results.map((r) => {
    if (!r.employeeId || !r.codeId || r.year === null || r.status === "error") {
      return r;
    }
    const key = balanceKey(r.employeeId, r.codeId, r.year);
    if ((counts.get(key) ?? 0) < 2) return r;
    const first = firstLineOf.get(key)!;
    return {
      ...r,
      status: "error" as const,
      message:
        first === r.line
          ? "Duplicate employee, leave code and year elsewhere in the file."
          : `Duplicate of line ${first}: same employee, leave code and year.`,
    };
  });
}

export function summarizeValidated(rows: ValidatedRow[]) {
  return {
    total: rows.length,
    toChange: rows.filter((r) => r.status === "change").length,
    noChange: rows.filter((r) => r.status === "no_change").length,
    errors: rows.filter((r) => r.status === "error").length,
  };
}

export function chunkRows<T>(items: T[], size = COMMIT_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Commit results and CSV output

/** What the client saw in the preview for a row; the commit refuses the row if it moved. */
export type ExpectedCurrent = {
  exists: boolean;
  accrued: number;
  carriedForward: number;
};

export type CommitInputRow = RawImportRow & { expected: ExpectedCurrent };

export type CommitOutcome = "written" | "skipped" | "failed" | "changed";

export type CommitRowResult = {
  line: number;
  employeeCode: string;
  employeeName: string;
  leaveCode: string;
  year: number | null;
  outcome: CommitOutcome;
  message: string;
};

export function summarizeCommit(results: CommitRowResult[]) {
  return {
    written: results.filter((r) => r.outcome === "written").length,
    skipped: results.filter((r) => r.outcome === "skipped").length,
    failed: results.filter((r) => r.outcome === "failed").length,
    changed: results.filter((r) => r.outcome === "changed").length,
  };
}

export const TEMPLATE_HEADERS = [
  "employee_code",
  "email",
  "employee_name",
  "leave_code",
  "year",
  "opening_days",
  "carried_forward_days",
  "reason",
] as const;

export function toCsv(headers: readonly string[], rows: (string | number)[][]) {
  const lines = [headers.map(sanitizeCsvField).join(",")];
  for (const r of rows) lines.push(r.map(sanitizeCsvField).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** The template: one row per active employee and balance code, days left for HR to type. */
export function buildTemplateCsv(
  employees: { employee_code: string | null; email: string; name: string }[],
  leaveCodes: string[],
  year: number,
): string {
  const rows: (string | number)[][] = [];
  for (const e of employees) {
    for (const code of leaveCodes) {
      rows.push([
        e.employee_code ?? "",
        e.email,
        e.name,
        code,
        year,
        "",
        "",
        "",
      ]);
    }
  }
  return toCsv(TEMPLATE_HEADERS, rows);
}

export function buildPreviewCsv(rows: ValidatedRow[]): string {
  return toCsv(
    [
      "line",
      "employee_code",
      "employee",
      "leave_code",
      "year",
      "status",
      "current_closing",
      "resulting_closing",
      "message",
    ],
    rows.map((r) => [
      r.line,
      r.employeeCode,
      r.employeeName,
      r.leaveCode,
      r.year ?? "",
      r.status,
      r.current?.closing ?? "",
      r.resulting?.closing ?? "",
      r.message,
    ]),
  );
}

export function buildResultCsv(results: CommitRowResult[]): string {
  return toCsv(
    [
      "line",
      "employee_code",
      "employee",
      "leave_code",
      "year",
      "result",
      "message",
    ],
    results.map((r) => [
      r.line,
      r.employeeCode,
      r.employeeName,
      r.leaveCode,
      r.year ?? "",
      r.outcome,
      r.message,
    ]),
  );
}
