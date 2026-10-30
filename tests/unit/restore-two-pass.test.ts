/**
 * Audit N10. A real restore (scripts/dr-drill.ts) into a migrated database failed at the third table
 * and left eighteen tables empty. These pin what the fixes rely on, without needing a database.
 */
import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  DEFERRED_RESTORE_COLUMNS,
  SEEDED_CONFIG_TABLES,
  executeRestore,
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

describe("executeRestore against a recording client", () => {
  type Call = { table: string; op: string; arg?: unknown; filter?: unknown };

  function backupOf(tables: Record<string, Record<string, unknown>[]>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-rec-"));
    const manifest: any = {
      version: "1.0",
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

  function recorder(
    existing: Record<string, unknown[]> = {},
    counts: Record<string, number> = {},
  ) {
    const calls: Call[] = [];
    const client = {
      from: (table: string) => ({
        select: (_columns: string, opts?: { head?: boolean }) => {
          if (opts?.head) {
            // Both the empty-target guard and the post-restore verification ask for a head count.
            return Promise.resolve({ count: counts[table] ?? 0, error: null });
          }
          return Promise.resolve({ data: existing[table] ?? [], error: null });
        },
        upsert: (batch: unknown[]) => {
          calls.push({ table, op: "upsert", arg: batch });
          counts[table] = Math.max(counts[table] ?? 0, batch.length);
          return Promise.resolve({ error: null });
        },
        update: (patch: unknown) => ({
          eq: (col: string, val: unknown) => {
            calls.push({
              table,
              op: "update",
              arg: patch,
              filter: { [col]: val },
            });
            return Promise.resolve({ error: null });
          },
        }),
        delete: () => ({
          in: (col: string, vals: unknown[]) => {
            calls.push({ table, op: "delete", filter: { [col]: vals } });
            return Promise.resolve({ error: null });
          },
        }),
      }),
    } as any;
    return { client, calls };
  }

  const cleanup = (dir: string) =>
    fs.rmSync(dir, { recursive: true, force: true });

  it("refuses to restore over a database that already holds business data", async () => {
    const dir = backupOf({ employees: [{ id: "e1" }] });
    const { client, calls } = recorder({}, { employees: 3 });
    await expect(executeRestore({ client, backupDir: dir })).rejects.toThrow(
      /Refusing to restore over existing data in: employees \(3\)/,
    );
    expect(calls).toEqual([]); // nothing was written
    cleanup(dir);
  });

  it("restores over existing data only when explicitly allowed", async () => {
    const dir = backupOf({ employees: [{ id: "e1" }] });
    const { client, calls } = recorder({}, { employees: 3 });
    await executeRestore({ client, backupDir: dir, allowNonEmpty: true });
    expect(
      calls.some((c) => c.op === "upsert" && c.table === "employees"),
    ).toBe(true);
    cleanup(dir);
  });

  it("replaces migration-seeded rows the backup does not contain, and keeps the ones it does", async () => {
    const dir = backupOf({
      attendance_codes: [{ id: "keep", short_code: "P" }],
    });
    const { client, calls } = recorder({
      attendance_codes: [{ id: "seeded-other" }, { id: "keep" }],
    });
    await executeRestore({ client, backupDir: dir });
    const del = calls.find((c) => c.op === "delete");
    expect(del).toEqual({
      table: "attendance_codes",
      op: "delete",
      filter: { id: ["seeded-other"] },
    });
    cleanup(dir);
  });

  it("leaves seeded rows alone when the backup has none for that table", async () => {
    const dir = backupOf({ salary_rules: [] });
    const { client, calls } = recorder({ salary_rules: [{ id: "seeded" }] });
    await executeRestore({ client, backupDir: dir });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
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
    const { client, calls } = recorder({ teams: [] });
    await executeRestore({ client, backupDir: dir });

    const firstUpdate = calls.findIndex((c) => c.op === "update");
    const lastUpsert = calls.map((c) => c.op).lastIndexOf("upsert");
    expect(firstUpdate).toBeGreaterThan(lastUpsert); // all inserts happen before any completion

    const teamInsert = calls.find(
      (c) => c.op === "upsert" && c.table === "teams",
    )!;
    expect((teamInsert.arg as any[])[0].lead_employee_id).toBeNull();

    const updates = calls.filter((c) => c.op === "update");
    expect(updates).toContainEqual({
      table: "teams",
      op: "update",
      arg: { lead_employee_id: "e1" },
      filter: { id: "t1" },
    });
    expect(updates).toContainEqual({
      table: "employees",
      op: "update",
      arg: { reporting_manager_id: "e2" },
      filter: { id: "e1" },
    });
    // The employee with no manager needs no completion.
    expect(updates.some((u) => (u.filter as any).id === "e2")).toBe(false);
    cleanup(dir);
  });
});
