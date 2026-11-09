import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import postgres from "postgres";

import * as backupModule from "../../scripts/backup-db";
import { ALL_DATABASE_TABLES, writeSnapshot } from "../../scripts/backup-db";
import * as restoreModule from "../../scripts/restore-db";
import {
  assertRestoreTargetHosts,
  executeReplicaRestore,
  RESTORE_TABLE_ORDER,
} from "../../scripts/restore-db";
import {
  assertLoopbackUrl,
  runDrill,
  seedDrillFixture,
} from "../../scripts/dr-drill";

/** A snapshot database whose count, pk and body queries answer for one table. */
function fakeSnapshotDb(rows: unknown[], count: number) {
  return {
    unsafe: async (text: string) => {
      if (text.includes("json_agg")) return [{ body: JSON.stringify(rows) }];
      if (text.includes("pg_index")) return [{ col: "id" }];
      if (text.includes("count(*)")) return [{ n: count }];
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  } as any;
}

/** A transaction-capable fake for executeReplicaRestore that accepts any statement it knows. */
function fakeReplicaSql() {
  let role = "origin";
  const inserted: Record<string, unknown>[][] = [];
  const tx: any = {
    json: (value: unknown) => JSON.stringify(value),
    unsafe: async (text: string, params: unknown[] = []) => {
      if (text.includes("session_replication_role = replica")) role = "replica";
      if (text.includes("session_replication_role = origin")) role = "origin";
      if (text.includes("SET LOCAL")) return [];
      if (text.includes("current_setting")) return [{ role }];
      if (text.includes("pg_constraint")) return [];
      if (text.includes("pg_index")) return [{ col: "id" }];
      if (text.includes("count(*)")) {
        const n = inserted.reduce((sum, batch) => sum + batch.length, 0);
        return [{ n }];
      }
      if (text.startsWith("INSERT INTO")) {
        inserted.push(JSON.parse(String(params[0])));
        return [];
      }
      if (text.startsWith("DELETE FROM") || text.startsWith("UPDATE")) {
        return [];
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
  const sql: any = { begin: async (cb: (t: any) => unknown) => cb(tx) };
  return { sql, inserted };
}

describe("WP6 / F19: Database Backup & Restore Engine", () => {
  it("ALL_DATABASE_TABLES covers all core domain entities", () => {
    expect(ALL_DATABASE_TABLES).toContain("employees");
    expect(ALL_DATABASE_TABLES).toContain("attendance_entries");
    expect(ALL_DATABASE_TABLES).toContain("payroll_runs");
    expect(ALL_DATABASE_TABLES).toContain("payslips");
    expect(ALL_DATABASE_TABLES).toContain("leave_balances");
    expect(ALL_DATABASE_TABLES).toContain("audit_logs");
    expect(ALL_DATABASE_TABLES).toContain("fnf_settlements");
    expect(ALL_DATABASE_TABLES).toContain("company_profile");
    expect(ALL_DATABASE_TABLES).toContain("work_sessions");
    expect(ALL_DATABASE_TABLES).toContain("work_breaks");
    expect(ALL_DATABASE_TABLES.length).toBeGreaterThanOrEqual(30);
  });

  it("RESTORE_TABLE_ORDER preserves foreign key hierarchy", () => {
    const teamsIndex = RESTORE_TABLE_ORDER.indexOf("teams");
    const employeesIndex = RESTORE_TABLE_ORDER.indexOf("employees");
    const payrollRunsIndex = RESTORE_TABLE_ORDER.indexOf("payroll_runs");
    const payslipsIndex = RESTORE_TABLE_ORDER.indexOf("payslips");

    expect(teamsIndex).toBeLessThan(employeesIndex);
    expect(employeesIndex).toBeLessThan(payrollRunsIndex);
    expect(payrollRunsIndex).toBeLessThan(payslipsIndex);
  });

  it("the legacy PostgREST backup and restore are gone; only the snapshot and replica paths remain", () => {
    expect((backupModule as any).executeBackup).toBeUndefined();
    expect((restoreModule as any).executeRestore).toBeUndefined();
  });

  it("writeSnapshot exports data, verifies count, and writes sha256 checksums", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
    const fakeRows = [
      { id: "e1", name: "Alice" },
      { id: "e2", name: "Bob" },
    ];

    const manifest = await writeSnapshot(fakeSnapshotDb(fakeRows, 2), tempDir, [
      "employees",
    ]);

    expect(manifest.version).toBe("2.0");
    expect(manifest.tables.employees).toBeDefined();
    expect(manifest.tables.employees.count).toBe(2);

    const exportedFile = path.join(tempDir, "employees.json");
    expect(fs.existsSync(exportedFile)).toBe(true);

    const content = fs.readFileSync(exportedFile, "utf-8");
    const computedHash = crypto
      .createHash("sha256")
      .update(content, "utf-8")
      .digest("hex");
    expect(manifest.tables.employees.sha256).toBe(computedHash);

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("writeSnapshot fails when exact row count differs from the rows read", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-mismatch-"));

    await expect(
      writeSnapshot(fakeSnapshotDb([{ id: 1 }, { id: 2 }], 100), tempDir, [
        "attendance_entries",
      ]),
    ).rejects.toThrow("Row count mismatch");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("the restore verifies sha256 checksums and writes nothing if a file was tampered", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-test-"));

    const rows = [{ id: "1", code: "P" }];
    const fileName = "attendance_codes.json";
    fs.writeFileSync(
      path.join(tempDir, fileName),
      JSON.stringify(rows),
      "utf-8",
    );

    // Write manifest with a DIFFERENT hash (simulating tampering or corruption)
    const manifest = {
      version: "2.0",
      timestamp: new Date().toISOString(),
      totalTables: 1,
      tables: {
        attendance_codes: {
          count: 1,
          sha256: "tampered-hash-00000000000000000000000000000000000000000",
          bytes: 100,
          file: fileName,
        },
      },
    };
    fs.writeFileSync(
      path.join(tempDir, "manifest.json"),
      JSON.stringify(manifest),
      "utf-8",
    );

    // Checksums are verified before the transaction opens, so begin() must never run.
    const sql: any = {
      begin: () => {
        throw new Error("begin must not run for a tampered backup");
      },
    };

    await expect(
      executeReplicaRestore({ sql, backupDir: tempDir }),
    ).rejects.toThrow("Checksum mismatch");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("the replica restore writes a valid backup in one transaction and reports its rows", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-valid-"));

    const rows = [{ id: "c1", name: "P" }];
    const fileName = "employees.json";
    const content = JSON.stringify(rows, null, 2);
    fs.writeFileSync(path.join(tempDir, fileName), content, "utf-8");

    const hash = crypto
      .createHash("sha256")
      .update(content, "utf-8")
      .digest("hex");

    const manifest = {
      version: "2.0",
      timestamp: new Date().toISOString(),
      totalTables: 1,
      tables: {
        employees: {
          count: 1,
          sha256: hash,
          bytes: Buffer.byteLength(content),
          file: fileName,
        },
      },
    };
    fs.writeFileSync(
      path.join(tempDir, "manifest.json"),
      JSON.stringify(manifest),
      "utf-8",
    );

    const { sql, inserted } = fakeReplicaSql();
    const result = await executeReplicaRestore({ sql, backupDir: tempDir });

    expect(result.tablesRestored).toBe(1);
    expect(result.totalRowsRestored).toBe(1);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]![0]!.id).toBe("c1");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });
});

describe("REM-010 review: restore target guard", () => {
  /** The hosts postgres.js would connect to for this URL; no connection is made. */
  async function hostsOf(url: string): Promise<string[]> {
    const sql = postgres(url, { max: 1, connect_timeout: 1 });
    const hosts = [...sql.options.host];
    await sql.end({ timeout: 0 });
    return hosts;
  }

  it("a loopback target needs no flag", async () => {
    for (const url of [
      "postgresql://u:p@127.0.0.1:5432/db",
      "postgresql://u:p@localhost:5432/db",
    ]) {
      const hosts = await hostsOf(url);
      expect(() => assertRestoreTargetHosts(hosts, undefined)).not.toThrow();
    }
    expect(() =>
      assertRestoreTargetHosts(["/var/run/postgresql"], undefined),
    ).not.toThrow();
  });

  it("a remote target is refused without the flag, and the refusal names no credential", async () => {
    const hosts = await hostsOf(
      "postgresql://restore_role:s3cr3t-pass@db.example.supabase.co:5432/postgres",
    );
    let message = "";
    try {
      assertRestoreTargetHosts(hosts, undefined);
    } catch (err: any) {
      message = String(err?.message ?? err);
    }
    expect(message).toContain("RESTORE_ALLOW_REMOTE_HOST");
    expect(message).toContain("db.example.supabase.co");
    expect(message).not.toContain("s3cr3t-pass");
    expect(message).not.toContain("restore_role");
  });

  it("the flag must name exactly that remote host", async () => {
    const hosts = await hostsOf(
      "postgresql://u:p@db.example.supabase.co:5432/postgres",
    );
    expect(() =>
      assertRestoreTargetHosts(hosts, "db.example.supabase.com"),
    ).toThrow(/RESTORE_ALLOW_REMOTE_HOST/);
    expect(() => assertRestoreTargetHosts(hosts, "other.example.test")).toThrow(
      /RESTORE_ALLOW_REMOTE_HOST/,
    );
    expect(() =>
      assertRestoreTargetHosts(hosts, "DB.example.supabase.co"),
    ).not.toThrow();
  });

  it("a host query parameter cannot whitelist a remote host", async () => {
    // The check is on the host the driver connects to, so a loopback value in the query does not
    // make a remote URL acceptable.
    const url =
      "postgresql://u:p@db.example.supabase.co:5432/postgres?host=127.0.0.1";
    const hosts = await hostsOf(url);
    expect(() => assertRestoreTargetHosts(hosts, undefined)).toThrow(
      /RESTORE_ALLOW_REMOTE_HOST/,
    );
    expect(() => assertLoopbackUrl(url)).toThrow(/loopback/);
  });
});

describe("REM-010 review: drill checks the loopback target in every entry point", () => {
  it("runDrill refuses a remote source before it creates any working directory", async () => {
    const source = postgres(
      "postgresql://u:p@db.example.supabase.co:5432/postgres",
      { max: 1, connect_timeout: 1 },
    );
    const target = postgres("postgresql://u:p@127.0.0.1:5432/drill_target", {
      max: 1,
      connect_timeout: 1,
    });
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "drill-guard-"));
    const workRoot = path.join(scratch, "backups");
    try {
      await expect(runDrill({ source, target, workRoot })).rejects.toThrow(
        /loopback/,
      );
      expect(fs.existsSync(workRoot)).toBe(false);
    } finally {
      await source.end({ timeout: 0 });
      await target.end({ timeout: 0 });
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("runDrill refuses a remote target before it creates any working directory", async () => {
    const source = postgres("postgresql://u:p@127.0.0.1:5432/drill_source", {
      max: 1,
      connect_timeout: 1,
    });
    const target = postgres(
      "postgresql://u:p@db.example.supabase.co:5432/postgres",
      { max: 1, connect_timeout: 1 },
    );
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "drill-guard-"));
    const workRoot = path.join(scratch, "backups");
    try {
      await expect(runDrill({ source, target, workRoot })).rejects.toThrow(
        /loopback/,
      );
      expect(fs.existsSync(workRoot)).toBe(false);
    } finally {
      await source.end({ timeout: 0 });
      await target.end({ timeout: 0 });
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("seedDrillFixture refuses a remote database before it runs any statement", async () => {
    const remote = postgres(
      "postgresql://u:p@db.example.supabase.co:5432/postgres",
      { max: 1, connect_timeout: 1 },
    );
    try {
      await expect(seedDrillFixture(remote)).rejects.toThrow(/loopback/);
    } finally {
      await remote.end({ timeout: 0 });
    }
  });
});
