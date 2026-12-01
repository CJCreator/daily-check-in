/**
 * Guard for audit finding N1. Migration 0049 once seeded Sick and Annual Leave with the
 * treatment 'paid_leave', which payroll does not recognise; `summarize` sends any unknown
 * treatment to the "other" category, which is not payable, so those codes would have docked pay.
 * Nothing caught it because the value only ever appeared inside an SQL string.
 *
 * This reads every migration and requires each value written to attendance_codes.payroll_treatment
 * to be one the engine understands (PAYROLL_TREATMENTS in src/lib/attendance.ts).
 */
import { setDefaultTimeout } from "bun:test";

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PAYROLL_TREATMENTS } from "../../src/lib/attendance";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const migrationsDir = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
);

type Use = { value: string; how: string };

function stripComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

/** Split one `(...)` VALUES row on commas that are outside single-quoted strings. */
function splitRow(row: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inString = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i]!;
    if (ch === "'") {
      if (inString && row[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inString = !inString;
    } else if (ch === "," && !inString) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** Every literal written to payroll_treatment by the given SQL. */
export function payrollTreatmentWrites(rawSql: string): Use[] {
  const sql = stripComments(rawSql);
  const uses: Use[] = [];

  for (const m of sql.matchAll(/payroll_treatment\s*=\s*'([^']*)'/gi)) {
    uses.push({ value: m[1]!, how: "assignment" });
  }
  // Only words between the column name and DEFAULT (e.g. `TEXT NOT NULL`, `SET`), so the match
  // cannot run on into a neighbouring column's default.
  for (const m of sql.matchAll(
    /payroll_treatment\s+(?:[A-Za-z]+\s+)*?DEFAULT\s+'([^']*)'/gi,
  )) {
    uses.push({ value: m[1]!, how: "default" });
  }

  const insert =
    /INSERT\s+INTO\s+(?:public\.)?attendance_codes\s*\(([^)]*)\)\s*VALUES([\s\S]*?)(?:ON\s+CONFLICT|;)/gi;
  for (const m of sql.matchAll(insert)) {
    const columns = m[1]!.split(",").map((c) => c.trim());
    // Also the bare name `treatment`: that is how 0049 first went wrong.
    const at = columns.findIndex(
      (c) => c === "payroll_treatment" || c === "treatment",
    );
    if (at === -1) continue;
    for (const row of m[2]!.matchAll(/\(([^()]*)\)/g)) {
      const cell = splitRow(row[1]!)[at];
      const literal = cell && /^'(.*)'$/.exec(cell);
      if (literal) uses.push({ value: literal[1]!, how: "insert" });
    }
  }
  return uses;
}

const migrations = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
  .map((file) => ({
    file,
    uses: payrollTreatmentWrites(
      readFileSync(join(migrationsDir, file), "utf8"),
    ),
  }));

describe("migrations only write payroll treatments the engine understands", () => {
  test("every value is one of PAYROLL_TREATMENTS", () => {
    const allowed = new Set<string>(PAYROLL_TREATMENTS);
    const bad = migrations.flatMap((m) =>
      m.uses
        .filter((u) => !allowed.has(u.value))
        .map((u) => `${m.file}: '${u.value}' (${u.how})`),
    );
    expect(bad).toEqual([]);
  });

  test("the scan is not vacuous: it finds real writes in the migrations", () => {
    const found = migrations.reduce((n, m) => n + m.uses.length, 0);
    expect(found).toBeGreaterThanOrEqual(5);
    // 0049 seeds SL/AL/UL/ABS, so its inserts must have been seen.
    const m0049 = migrations.find((m) => m.file.startsWith("0049_"))!;
    expect(m0049.uses.filter((u) => u.how === "insert").length).toBe(4);
  });
});

describe("the scan itself", () => {
  const allowed = new Set<string>(PAYROLL_TREATMENTS);
  const unknown = (sql: string) =>
    payrollTreatmentWrites(sql)
      .map((u) => u.value)
      .filter((v) => !allowed.has(v));

  test("catches the original defect: 'paid_leave' in an INSERT", () => {
    const sql = `INSERT INTO public.attendance_codes (short_code, label, payroll_treatment, color)
      VALUES ('SL', 'Sick Leave, paid', 'paid_leave', '#ef4444'), ('UL', 'Unpaid', 'unpaid_loss_of_pay', '#6b7280')
      ON CONFLICT (short_code) DO NOTHING;`;
    expect(unknown(sql)).toEqual(["paid_leave"]);
  });

  test("catches an UPDATE and a column DEFAULT", () => {
    expect(
      unknown(
        `UPDATE public.attendance_codes SET payroll_treatment = 'bogus' WHERE short_code = 'X';`,
      ),
    ).toEqual(["bogus"]);
    expect(
      unknown(
        `ALTER TABLE public.attendance_codes ADD COLUMN payroll_treatment TEXT DEFAULT 'nope';`,
      ),
    ).toEqual(["nope"]);
  });

  test("ignores mentions in comments", () => {
    expect(unknown(`-- 'paid_leave' is not a treatment\nSELECT 1;`)).toEqual(
      [],
    );
  });

  test("accepts every allowed value", () => {
    for (const t of PAYROLL_TREATMENTS) {
      expect(
        unknown(`UPDATE attendance_codes SET payroll_treatment = '${t}';`),
      ).toEqual([]);
    }
  });
});
