/**
 * Audit N10. A real restore (scripts/dr-drill.ts) into a migrated database failed at the third table
 * and left eighteen tables empty. These pin what the fixes rely on, without needing a database.
 */
import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { BackupManifest } from "../../scripts/backup-db";
import {
  DEFERRED_RESTORE_COLUMNS,
  SEEDED_CONFIG_TABLES,
  executeReplicaRestore,
  firstPassRow,
  needsSecondPass,
} from "../../scripts/restore-db";

describe("restore: two-pass rows", () => {
  it("writes cyclic and self-referencing foreign keys as NULL first", () => {
    const team = { id: "t1", name: "A", lead_employee_id: "e1" };
    expect(firstPassRow("teams", team)).toEqual({
      ...team,
      lead_employee_id: null,
    });

    const emp = {
      id: "e1",
      reporting_manager_id: "e2",
      skip_level_manager_id: "e3",
      hr_contact_id: null,
      name: "X",
    };
    expect(firstPassRow("employees", emp)).toEqual({
      ...emp,
      reporting_manager_id: null,
      skip_level_manager_id: null,
      hr_contact_id: null,
    });
  });

  it("leaves rows without deferred columns alone", () => {
    const payslip = { id: "p", net_pay: 1, status: "published" };
    expect(firstPassRow("payslips", payslip)).toEqual(payslip);
    expect(needsSecondPass("payslips", payslip)).toBe(false);
  });

  it("marks exactly the rows that need completing", () => {
    expect(needsSecondPass("teams", { id: "t", lead_employee_id: "e" })).toBe(
      true,
    );
    expect(needsSecondPass("teams", { id: "t", lead_employee_id: null })).toBe(
      false,
    );
    expect(
      needsSecondPass("employees", { id: "e", reporting_manager_id: "m" }),
    ).toBe(true);
    expect(
      needsSecondPass("employees", {
        id: "e",
        reporting_manager_id: null,
        skip_level_manager_id: null,
      }),
    ).toBe(false);
  });

  it("declares its deferred columns and seeded tables", () => {
    expect(Object.keys(DEFERRED_RESTORE_COLUMNS).sort()).toEqual([
      "employee_documents",
      "employees",
      "teams",
    ]);
    expect(Object.keys(SEEDED_CONFIG_TABLES)).toContain("attendance_codes");
    expect(Object.keys(SEEDED_CONFIG_TABLES)).toContain("salary_rules");
  });
});

type Row = Record<string, unknown>;
type ReplicaSql = Parameters<typeof executeReplicaRestore>[0]["sql"];
type Write = {
  table: string;
  op: "insert" | "update" | "delete";
  sql: string;
  rows: Row[];
};

/**
 * A transaction fake for executeReplicaRestore. It answers the catalog and count queries the restore
 * makes, and records every write with its SQL text and the backup rows it carries. The row counts
 * model an upsert on the primary key: after a write a table holds at least the rows written to it.
 */
function replicaRecorder(
  existing: Record<string, number> = {},
  opts: { updateCount?: number } = {},
) {
  const writes: Write[] = [];
  const counts: Record<string, number> = { ...existing };
  let role = "origin";
  const tableOf = (text: string) => /public\."([^"]+)"/.exec(text)?.[1] ?? "";
  const unsafe = async (
    text: string,
    params: unknown[] = [],
  ): Promise<Row[]> => {
    const rowsOf = () => JSON.parse(String(params[0])) as Row[];
    if (text.includes("session_replication_role = replica")) role = "replica";
    if (text.includes("session_replication_role = origin")) role = "origin";
    if (text.includes("SET LOCAL")) return [];
    if (text.includes("current_setting")) return [{ role }];
    if (text.includes("pg_constraint")) return [];
    if (text.includes("pg_index")) return [{ col: "id" }];
    if (text.includes("information_schema.columns")) {
      return [{ column_name: "id" }, { column_name: "code" }];
    }
    if (text.includes("count(*)")) return [{ n: counts[tableOf(text)] ?? 0 }];
    if (text.startsWith("INSERT INTO")) {
      const table = tableOf(text);
      const rows = rowsOf();
      writes.push({ table, op: "insert", sql: text, rows });
      counts[table] = Math.max(counts[table] ?? 0, rows.length);
      return [];
    }
    if (text.startsWith("DELETE FROM")) {
      const reconciles = text.includes("NOT EXISTS");
      writes.push({
        table: tableOf(text) || "app_config",
        op: "delete",
        sql: text,
        rows: reconciles ? rowsOf() : [],
      });
      return [];
    }
    if (text.startsWith('UPDATE public."')) {
      const rows = rowsOf();
      writes.push({ table: tableOf(text), op: "update", sql: text, rows });
      return Object.assign([], { count: opts.updateCount ?? rows.length });
    }
    if (text.startsWith("UPDATE public.cron_secrets")) return [];
    throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
  };
  const tx = { unsafe, json: (value: unknown) => JSON.stringify(value) };
  const sql = { begin: async (cb: (t: typeof tx) => unknown) => cb(tx) };
  // The recording fake implements only begin/unsafe/json; the cast is confined to this return.
  return { sql: sql as unknown as ReplicaSql, writes };
}

describe("executeReplicaRestore against a recording transaction", () => {
  function backupOf(tables: Record<string, Row[]>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-rec-"));
    const manifest: BackupManifest = {
      version: "2.0",
      timestamp: "t",
      totalTables: 0,
      tables: {},
    };
    for (const [table, rows] of Object.entries(tables)) {
      const content = JSON.stringify(rows, null, 2);
      fs.writeFileSync(path.join(dir, `${table}.json`), content, "utf-8");
      manifest.tables[table] = {
        count: rows.length,
        sha256: crypto
          .createHash("sha256")
          .update(content, "utf-8")
          .digest("hex"),
        bytes: Buffer.byteLength(content),
        file: `${table}.json`,
      };
      manifest.totalTables++;
    }
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify(manifest),
      "utf-8",
    );
    return dir;
  }

  const cleanup = (dir: string) =>
    fs.rmSync(dir, { recursive: true, force: true });

  it("refuses to restore over a database that already holds business data", async () => {
    const dir = backupOf({ employees: [{ id: "e1" }] });
    const { sql, writes } = replicaRecorder({ employees: 3 });
    await expect(
      executeReplicaRestore({ sql, backupDir: dir }),
    ).rejects.toThrow(
      /Refusing to restore over existing data in: employees \(3\)/,
    );
    expect(writes).toEqual([]); // nothing was written
    cleanup(dir);
  });

  it("restores over existing data only when explicitly allowed", async () => {
    // The target already holds one employee row, which the backup's row replaces (same id).
    const dir = backupOf({ employees: [{ id: "e1" }] });
    const { sql, writes } = replicaRecorder({ employees: 1 });
    await executeReplicaRestore({ sql, backupDir: dir, allowNonEmpty: true });
    expect(
      writes.some((w) => w.op === "insert" && w.table === "employees"),
    ).toBe(true);
    cleanup(dir);
  });

  it("replaces migration-seeded rows the backup does not contain, and keeps the ones it does", async () => {
    const dir = backupOf({
      attendance_codes: [{ id: "keep", short_code: "P" }],
    });
    const { sql, writes } = replicaRecorder();
    await executeReplicaRestore({ sql, backupDir: dir });
    // The reconcile deletes seeded rows NOT EXISTS in the backup, so its input is the backup's rows.
    const del = writes.find(
      (w) => w.op === "delete" && w.table === "attendance_codes",
    );
    expect(del).toBeDefined();
    expect(del!.sql).toContain("NOT EXISTS");
    expect(del!.rows).toEqual([{ id: "keep", short_code: "P" }]);
    cleanup(dir);
  });

  it("leaves seeded rows alone when the backup has none for that table", async () => {
    const dir = backupOf({ salary_rules: [] });
    const { sql, writes } = replicaRecorder({ salary_rules: 1 });
    await executeReplicaRestore({ sql, backupDir: dir });
    expect(
      writes.some((w) => w.op === "delete" && w.table === "salary_rules"),
    ).toBe(false);
    cleanup(dir);
  });

  it("inserts every table before completing deferred columns, and completes them with an UPDATE of only those columns", async () => {
    const dir = backupOf({
      teams: [{ id: "t1", name: "A", lead_employee_id: "e1" }],
      employees: [
        { id: "e1", team_id: "t1", reporting_manager_id: "e2", name: "X" },
        { id: "e2", team_id: "t1", reporting_manager_id: null, name: "Y" },
      ],
    });
    const { sql, writes } = replicaRecorder();
    await executeReplicaRestore({ sql, backupDir: dir });

    const firstUpdate = writes.findIndex((w) => w.op === "update");
    const lastInsert = writes.map((w) => w.op).lastIndexOf("insert");
    expect(firstUpdate).toBeGreaterThan(lastInsert); // all inserts happen before any completion

    const teamInsert = writes.find(
      (w) => w.op === "insert" && w.table === "teams",
    )!;
    expect(teamInsert.rows[0]!.lead_employee_id).toBeNull();

    const teamUpdate = writes.find(
      (w) => w.op === "update" && w.table === "teams",
    )!;
    expect(teamUpdate.sql).toContain(
      '"lead_employee_id" = r."lead_employee_id"',
    );
    expect(teamUpdate.sql).not.toContain('"name" = r."name"');
    expect(teamUpdate.rows).toEqual([
      { id: "t1", name: "A", lead_employee_id: "e1" },
    ]);

    const employeeUpdate = writes.find(
      (w) => w.op === "update" && w.table === "employees",
    )!;
    expect(employeeUpdate.sql).toContain(
      '"reporting_manager_id" = r."reporting_manager_id"',
    );
    expect(employeeUpdate.sql).not.toContain('"name" = r."name"');
    // The employee with no manager needs no completion.
    expect(employeeUpdate.rows.map((r) => r.id)).toEqual(["e1"]);
    expect(employeeUpdate.rows[0]!.reporting_manager_id).toBe("e2");
    cleanup(dir);
  });

  it("fails the restore when a deferred-column UPDATE completes fewer rows than it should", async () => {
    const dir = backupOf({
      teams: [{ id: "t1", name: "A", lead_employee_id: "e1" }],
    });
    // The UPDATE reports zero affected rows although one row needs completing.
    const { sql } = replicaRecorder({}, { updateCount: 0 });
    await expect(
      executeReplicaRestore({ sql, backupDir: dir }),
    ).rejects.toThrow(/Could not complete the deferred columns of teams/);
    cleanup(dir);
  });
});
