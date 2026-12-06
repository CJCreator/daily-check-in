import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import postgres from "postgres";

import * as backupModule from "../../scripts/backup-db";
import {
  ALL_DATABASE_TABLES,
  decryptBytes,
  encryptBytes,
  executeCompleteBackup,
  folderDestination,
  parseEncryptionKey,
  REQUIRED_STORAGE_BUCKETS,
  uploadEncryptedBackup,
  writeSnapshot,
  type BackupDestination,
  type Db,
} from "../../scripts/backup-db";
import * as restoreModule from "../../scripts/restore-db";
import {
  assertRestoreTargetHosts,
  assertStorageRestoreTarget,
  executeReplicaRestore,
  fetchEncryptedBackup,
  restoreStorageFiles,
  RESTORE_TABLE_ORDER,
  verifyBackup,
} from "../../scripts/restore-db";
import {
  assertLoopbackStorageUrl,
  assertLoopbackUrl,
  runDrill,
  seedDrillFixture,
} from "../../scripts/dr-drill";

/** The recording sql handle executeReplicaRestore takes. */
type ReplicaSql = Parameters<typeof executeReplicaRestore>[0]["sql"];

/** A snapshot database whose count, pk and body queries answer for one table. */
function fakeSnapshotDb(rows: unknown[], count: number) {
  return {
    unsafe: async (text: string) => {
      if (text.includes("json_agg")) return [{ body: JSON.stringify(rows) }];
      if (text.includes("pg_index")) return [{ col: "id" }];
      if (text.includes("count(*)")) return [{ n: count }];
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  } as unknown as Db;
}

/** A transaction-capable fake for executeReplicaRestore that accepts any statement it knows. */
function fakeReplicaSql() {
  let role = "origin";
  const inserted: Record<string, unknown>[][] = [];
  const tx = {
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
  const sql = {
    begin: async (cb: (t: typeof tx) => unknown) => cb(tx),
  } as unknown as ReplicaSql;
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
    expect(
      (backupModule as Record<string, unknown>).executeBackup,
    ).toBeUndefined();
    expect(
      (restoreModule as Record<string, unknown>).executeRestore,
    ).toBeUndefined();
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
    const sql = {
      begin: () => {
        throw new Error("begin must not run for a tampered backup");
      },
    } as unknown as ReplicaSql;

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
    } catch (err) {
      message = String(err instanceof Error ? err.message : err);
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

// ---------------------------------------------------------------------------------------------
// Wave 6 item 3: Complete Backup (tables, logins, files), encrypted, to a private bucket.
// ---------------------------------------------------------------------------------------------

const SAMPLE_USERS = [
  {
    id: "u1",
    email: "hr@example.test",
    encrypted_password: "$2a$10$fakehashfakehashfakehash",
  },
];

/**
 * A snapshot transaction that knows a few public tables, auth.users, auth.identities (empty) and
 * the storage schema. auth.mfa_factors is absent, as on a bare Postgres image.
 */
function fakeCompleteSql(options: { buckets?: string[] } = {}) {
  const tables: Record<string, unknown[]> = {
    'public."employees"': [{ id: "e1", pan: "ABCDE1234F" }],
    'auth."users"': SAMPLE_USERS,
    'auth."identities"': [],
  };
  const buckets = options.buckets ?? [...REQUIRED_STORAGE_BUCKETS];
  const objects = [
    {
      bucket_id: "payslips",
      name: "e1/2039-07.pdf",
      content_type: "application/pdf",
    },
    {
      bucket_id: "employee-documents",
      name: "e1/pan.pdf",
      content_type: "application/pdf",
    },
    {
      bucket_id: "employee-documents",
      name: "e1/deleted.pdf",
      content_type: null,
    },
    { bucket_id: "branding", name: "logo.png", content_type: "image/png" },
  ].filter((o) => buckets.includes(o.bucket_id));
  const present = new Set([
    'auth."users"',
    'auth."identities"',
    "storage.objects",
  ]);
  const tableOf = (text: string) => {
    const m = text.match(/FROM ((?:public|auth)\."[a-z_]+")/);
    if (!m) throw new Error(`no table in: ${text.slice(0, 60)}`);
    return m[1]!;
  };
  const tx = {
    unsafe: async (text: string, params: unknown[] = []) => {
      if (text.startsWith("SET LOCAL")) return [];
      if (text.includes("IS NOT NULL AS present")) {
        return [{ present: present.has(String(params[0])) }];
      }
      if (text.includes("pg_index")) return [{ col: "id" }];
      if (text.includes("FROM storage.buckets")) {
        return buckets.map((id) => ({ id, public: id === "branding" }));
      }
      if (text.includes("FROM storage.objects")) return objects;
      if (text.includes("json_agg")) {
        return [{ body: JSON.stringify(tables[tableOf(text)]) }];
      }
      if (text.includes("count(*)")) {
        return [{ n: tables[tableOf(text)]!.length }];
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
  const sql = {
    begin: async (_mode: string, cb: (t: typeof tx) => unknown) => cb(tx),
  } as unknown as ReplicaSql;
  return sql;
}

/** File bytes by bucket/name; "e1/deleted.pdf" was removed after the listing (404). */
const FILE_BYTES: Record<string, Buffer> = {
  "payslips/e1/2039-07.pdf": Buffer.from("%PDF payslip"),
  "employee-documents/e1/pan.pdf": Buffer.from("%PDF pan card"),
  "branding/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
};
const fakeFetch = async (bucket: string, name: string) =>
  FILE_BYTES[`${bucket}/${name}`] ?? null;

function tempDir(label: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
}

describe("Complete Backup: tables, logins and files in one manifest", () => {
  it("the manifest holds the payslips, documents and logo buckets and the auth users", async () => {
    const dir = tempDir("complete-backup");
    try {
      const manifest = await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });

      expect(manifest.version).toBe("3.0");
      expect(manifest.tables.employees!.count).toBe(1);

      // Logins: users (with the password hash) and identities; mfa_factors absent here, so skipped.
      expect(manifest.auth!.users!.count).toBe(1);
      expect(manifest.auth!.users!.file).toBe("auth/users.json");
      expect(manifest.auth!.identities!.count).toBe(0);
      expect(manifest.auth!.mfa_factors).toBeUndefined();
      const users = JSON.parse(
        fs.readFileSync(path.join(dir, "auth/users.json"), "utf-8"),
      );
      expect(users[0].encrypted_password).toBe(
        SAMPLE_USERS[0]!.encrypted_password,
      );

      // Files: every required bucket, the public flag kept, checksums of the real bytes.
      const buckets = manifest.storage!.buckets;
      for (const b of REQUIRED_STORAGE_BUCKETS)
        expect(buckets[b]).toBeDefined();
      expect(buckets.branding!.public).toBe(true);
      expect(buckets.payslips!.public).toBe(false);
      expect(buckets.payslips!.count).toBe(1);
      expect(buckets["employee-documents"]!.count).toBe(1);
      expect(buckets["employee-documents"]!.missing).toBe(1);
      const pan = buckets["employee-documents"]!.objects["e1/pan.pdf"]!;
      expect(pan.contentType).toBe("application/pdf");
      expect(pan.file.startsWith("storage/employee-documents/")).toBe(true);
      expect(pan.file).not.toContain("pan.pdf");
      const bytes = fs.readFileSync(path.join(dir, pan.file));
      expect(bytes.equals(FILE_BYTES["employee-documents/e1/pan.pdf"]!)).toBe(
        true,
      );
      expect(pan.sha256).toBe(
        crypto.createHash("sha256").update(bytes).digest("hex"),
      );

      // The manifest on disk is the complete one, and the restore's verifier accepts it.
      const onDisk = JSON.parse(
        fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"),
      );
      expect(Object.keys(onDisk.storage.buckets).sort()).toEqual(
        [...REQUIRED_STORAGE_BUCKETS].sort(),
      );
      expect(onDisk.auth.users.count).toBe(1);
      expect(() => verifyBackup(dir)).not.toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a backup without the payslips bucket fails instead of passing silently", async () => {
    const dir = tempDir("complete-backup-nobucket");
    try {
      await expect(
        executeCompleteBackup({
          sql: fakeCompleteSql({ buckets: ["employee-documents", "branding"] }),
          outputDir: dir,
          fetchObject: fakeFetch,
          tables: ["employees"],
        }),
      ).rejects.toThrow(/payslips/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a night where the stored files cannot be downloaded fails instead of going green", async () => {
    const dir = tempDir("complete-backup-nofiles");
    try {
      await expect(
        executeCompleteBackup({
          sql: fakeCompleteSql(),
          outputDir: dir,
          fetchObject: async () => null,
          tables: ["employees"],
        }),
      ).rejects.toThrow(/could not be downloaded/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a changed stored file fails the restore's checksum check", async () => {
    const dir = tempDir("complete-backup-tamper");
    try {
      const manifest = await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });
      const logo = manifest.storage!.buckets.branding!.objects["logo.png"]!;
      fs.writeFileSync(path.join(dir, logo.file), "not the logo");
      expect(() => verifyBackup(dir)).toThrow(/Checksum mismatch/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Complete Backup: encryption", () => {
  const key = crypto.randomBytes(32);

  it("encrypts and decrypts back to the same bytes, and hides the content", () => {
    const plain = Buffer.from(
      JSON.stringify([{ pan: "ABCDE1234F", ifsc: "HDFC0000001" }]),
    );
    const sealed = encryptBytes(plain, key, "employees.json");
    expect(sealed.includes(Buffer.from("ABCDE1234F"))).toBe(false);
    expect(decryptBytes(sealed, key, "employees.json").equals(plain)).toBe(
      true,
    );
  });

  it("rejects a wrong key, a changed byte and a file moved to another name", () => {
    const sealed = encryptBytes(
      Buffer.from("salary 90000"),
      key,
      "payslips.json",
    );
    expect(() =>
      decryptBytes(sealed, crypto.randomBytes(32), "payslips.json"),
    ).toThrow(/key is wrong or the file was changed/);
    const flipped = Buffer.from(sealed);
    flipped[flipped.length - 1] = flipped[flipped.length - 1]! ^ 1;
    expect(() => decryptBytes(flipped, key, "payslips.json")).toThrow(
      /key is wrong or the file was changed/,
    );
    expect(() => decryptBytes(sealed, key, "employees.json")).toThrow(
      /key is wrong or the file was changed/,
    );
  });

  it("refuses to run without a proper key, and never repeats the value it was given", () => {
    expect(() => parseEncryptionKey(undefined)).toThrow(/not set/);
    expect(() => parseEncryptionKey("   ")).toThrow(/not set/);
    let message = "";
    try {
      parseEncryptionKey("hunter2-too-short");
    } catch (err) {
      message = String(err instanceof Error ? err.message : err);
    }
    expect(message).toContain("32 random bytes");
    expect(message).not.toContain("hunter2");
    expect(parseEncryptionKey(key.toString("base64")).equals(key)).toBe(true);
    expect(parseEncryptionKey(key.toString("hex")).equals(key)).toBe(true);
  });
});

describe("Complete Backup: upload to a private bucket and fetch back", () => {
  it("refuses a public destination before uploading anything", async () => {
    const dir = tempDir("complete-backup-public");
    const puts: string[] = [];
    const publicBucket: BackupDestination = {
      assertPrivate: async () => {
        throw new Error(
          "Refusing to upload: the backup bucket backups is public.",
        );
      },
      put: async (name) => {
        puts.push(name);
      },
      get: async () => Buffer.alloc(0),
    };
    try {
      const manifest = await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });
      await expect(
        uploadEncryptedBackup({
          dir,
          manifest,
          destination: publicBucket,
          key: crypto.randomBytes(32),
          prefix: "complete-backup-test",
        }),
      ).rejects.toThrow(/public/);
      expect(puts).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uploads only encrypted files, manifest last, and fetches them back intact", async () => {
    const dir = tempDir("complete-backup-up");
    const remote = tempDir("complete-backup-remote");
    const openRoot = tempDir("complete-backup-open");
    const opened = path.join(openRoot, "out");
    const key = crypto.randomBytes(32);
    try {
      const manifest = await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });
      const order: string[] = [];
      const folder = folderDestination(remote);
      const recording: BackupDestination = {
        assertPrivate: folder.assertPrivate,
        put: async (name, body) => {
          order.push(name);
          await folder.put(name, body);
        },
        get: folder.get,
      };
      const sent = await uploadEncryptedBackup({
        dir,
        manifest,
        destination: recording,
        key,
        prefix: "complete-backup-test",
      });
      expect(sent.files).toBe(order.length);
      expect(order.every((n) => n.endsWith(".enc"))).toBe(true);
      expect(order[order.length - 1]).toBe(
        "complete-backup-test/manifest.json.enc",
      );
      expect(order).toContain("complete-backup-test/auth/users.json.enc");
      for (const name of order) {
        const body = fs.readFileSync(path.join(remote, name));
        expect(body.includes(Buffer.from("ABCDE1234F"))).toBe(false);
        expect(body.includes(Buffer.from("fakehash"))).toBe(false);
      }

      const back = await fetchEncryptedBackup({
        destination: folder,
        prefix: "complete-backup-test",
        key,
        outDir: opened,
      });
      expect(back.auth!.users!.count).toBe(1);
      const pan =
        back.storage!.buckets["employee-documents"]!.objects["e1/pan.pdf"]!;
      expect(
        fs
          .readFileSync(path.join(opened, pan.file))
          .equals(FILE_BYTES["employee-documents/e1/pan.pdf"]!),
      ).toBe(true);

      await expect(
        fetchEncryptedBackup({
          destination: folder,
          prefix: "complete-backup-test",
          key: crypto.randomBytes(32),
          outDir: path.join(openRoot, "wrong-key"),
        }),
      ).rejects.toThrow(/key is wrong/);
    } finally {
      for (const d of [dir, remote, openRoot]) {
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
  });
});

describe("Complete Backup: restoring logins and files", () => {
  it("restores auth users before the application tables, without generated columns", async () => {
    const dir = tempDir("complete-restore-auth");
    try {
      await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });
      const statements: string[] = [];
      let role = "origin";
      let employees = 0;
      const tx = {
        json: (v: unknown) => JSON.stringify(v),
        unsafe: async (text: string, params: unknown[] = []) => {
          statements.push(text);
          if (text.includes("session_replication_role = replica"))
            role = "replica";
          if (text.includes("session_replication_role = origin"))
            role = "origin";
          if (text.includes("SET LOCAL")) return [];
          if (text.includes("current_setting")) return [{ role }];
          if (text.includes("IS NOT NULL AS present"))
            return [{ present: true }];
          if (text.includes("information_schema.columns")) {
            return ["id", "email", "encrypted_password"].map((c) => ({
              column_name: c,
            }));
          }
          if (text.includes("pg_constraint")) return [];
          if (text.includes("pg_index")) return [{ col: "id" }];
          if (text.includes("count(*)")) return [{ n: employees }];
          if (text.startsWith("INSERT INTO public")) {
            employees += JSON.parse(String(params[0])).length;
            return [];
          }
          if (text.startsWith("INSERT INTO auth")) return [];
          if (text.startsWith("UPDATE") || text.startsWith("DELETE FROM"))
            return [];
          throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
        },
      };
      const sql = {
        begin: async (cb: (t: typeof tx) => unknown) => cb(tx),
      } as unknown as ReplicaSql;
      const result = await executeReplicaRestore({ sql, backupDir: dir });

      const authInsert = statements.findIndex((s) =>
        s.startsWith('INSERT INTO auth."users"'),
      );
      const employeesInsert = statements.findIndex((s) =>
        s.startsWith('INSERT INTO public."employees"'),
      );
      const replicaOn = statements.findIndex((s) => s.includes("= replica"));
      expect(authInsert).toBeGreaterThan(replicaOn);
      expect(authInsert).toBeLessThan(employeesInsert);
      expect(statements[authInsert]).toContain(
        '("id", "email", "encrypted_password")',
      );
      expect(statements[authInsert]).toContain('ON CONFLICT ("id") DO UPDATE');
      expect(result.summary["auth.users"]).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("puts every file back under its original name, with the bucket's public setting", async () => {
    const dir = tempDir("complete-restore-files");
    try {
      const manifest = await executeCompleteBackup({
        sql: fakeCompleteSql(),
        outputDir: dir,
        fetchObject: fakeFetch,
        tables: ["employees"],
      });
      const bucketsMade: [string, boolean][] = [];
      const uploads: Record<string, Buffer> = {};
      const written = await restoreStorageFiles(dir, manifest, {
        ensureBucket: async (id, isPublic) => {
          bucketsMade.push([id, isPublic]);
        },
        upload: async (bucket, name, body) => {
          uploads[`${bucket}/${name}`] = body;
        },
      });
      expect(written).toBe(3);
      expect(bucketsMade).toContainEqual(["branding", true]);
      expect(bucketsMade).toContainEqual(["payslips", false]);
      for (const [name, bytes] of Object.entries(FILE_BYTES)) {
        expect(uploads[name]!.equals(bytes)).toBe(true);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the files restore and the drill refuse a remote Storage API", () => {
    expect(() =>
      assertStorageRestoreTarget("https://abcd.supabase.co", undefined),
    ).toThrow(/RESTORE_ALLOW_REMOTE_STORAGE_HOST/);
    expect(() =>
      assertStorageRestoreTarget(
        "https://abcd.supabase.co",
        "other.supabase.co",
      ),
    ).toThrow(/RESTORE_ALLOW_REMOTE_STORAGE_HOST/);
    expect(() =>
      assertStorageRestoreTarget(
        "https://abcd.supabase.co",
        "ABCD.supabase.co",
      ),
    ).not.toThrow();
    expect(() =>
      assertStorageRestoreTarget("http://127.0.0.1:54321", undefined),
    ).not.toThrow();
    expect(() =>
      assertStorageRestoreTarget("http://abcd.supabase.co", "abcd.supabase.co"),
    ).toThrow(/https/);

    expect(() => assertLoopbackStorageUrl("https://abcd.supabase.co")).toThrow(
      /loopback/,
    );
    expect(() =>
      assertLoopbackStorageUrl("http://localhost:54321"),
    ).not.toThrow();
  });
});
