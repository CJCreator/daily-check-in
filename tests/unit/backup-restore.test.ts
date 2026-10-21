import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { ALL_DATABASE_TABLES, executeBackup } from "../../scripts/backup-db";
import { executeRestore, RESTORE_TABLE_ORDER } from "../../scripts/restore-db";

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
    expect(ALL_DATABASE_TABLES).toContain("demo_requests");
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
    expect(RESTORE_TABLE_ORDER).toContain("demo_requests");
  });

  it("executeBackup exports data, verifies count, and writes sha256 checksums", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-test-"));

    const fakeRows = [
      { id: "e1", name: "Alice" },
      { id: "e2", name: "Bob" },
    ];

    const mockClient = {
      from: (table: string) => ({
        select: (_fields: string, opts?: any) => {
          if (opts?.head) {
            return Promise.resolve({
              count: fakeRows.length,
              error: null,
            });
          }
          return {
            range: (_from: number, _to: number) =>
              Promise.resolve({
                data: fakeRows,
                error: null,
              }),
          };
        },
      }),
    } as any;

    const manifest = await executeBackup({
      client: mockClient,
      outputDir: tempDir,
      tables: ["employees"],
    });

    expect(manifest.version).toBe("1.0");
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

    // Clean up
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("executeBackup fails when exact row count differs from fetchAll", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-mismatch-"));

    const mockClient = {
      from: (_table: string) => ({
        select: (_fields: string, opts?: any) => {
          if (opts?.head) {
            // Count query claims 100 rows
            return Promise.resolve({
              count: 100,
              error: null,
            });
          }
          // But fetchAll only gets 2 rows
          return {
            range: (_from: number, _to: number) =>
              Promise.resolve({
                data: [{ id: 1 }, { id: 2 }],
                error: null,
              }),
          };
        },
      }),
    } as any;

    await expect(
      executeBackup({
        client: mockClient,
        outputDir: tempDir,
        tables: ["attendance_entries"],
      }),
    ).rejects.toThrow("Row count mismatch");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("executeRestore verifies sha256 checksums and aborts if tampered", async () => {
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
      version: "1.0",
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

    const mockClient = {
      from: () => ({
        upsert: () => Promise.resolve({ error: null }),
        select: () => Promise.resolve({ count: 1, error: null }),
      }),
    } as any;

    await expect(
      executeRestore({
        client: mockClient,
        backupDir: tempDir,
      }),
    ).rejects.toThrow("Checksum mismatch");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("executeRestore successfully processes valid backup", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-valid-"));

    const rows = [{ id: "c1", code: "P" }];
    const fileName = "attendance_codes.json";
    const content = JSON.stringify(rows, null, 2);
    fs.writeFileSync(path.join(tempDir, fileName), content, "utf-8");

    const hash = crypto
      .createHash("sha256")
      .update(content, "utf-8")
      .digest("hex");

    const manifest = {
      version: "1.0",
      timestamp: new Date().toISOString(),
      totalTables: 1,
      tables: {
        attendance_codes: {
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

    const upsertedRows: any[] = [];
    const mockClient = {
      from: (table: string) => ({
        upsert: (batch: any[]) => {
          upsertedRows.push(...batch);
          return Promise.resolve({ error: null });
        },
        select: () => Promise.resolve({ count: 1, error: null }),
      }),
    } as any;

    const result = await executeRestore({
      client: mockClient,
      backupDir: tempDir,
    });

    expect(result.tablesRestored).toBe(1);
    expect(result.totalRowsRestored).toBe(1);
    expect(upsertedRows).toHaveLength(1);
    expect(upsertedRows[0].id).toBe("c1");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });
});
