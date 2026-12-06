/** audit_logs is append-only (migration 0097): restore must insert it, never update it. */
import { describe, expect, it } from "bun:test";
import type postgres from "postgres";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  executeReplicaRestore,
  INSERT_ONLY_TABLES,
} from "../../scripts/restore-db";

describe("restore: audit_logs is insert-only", () => {
  it("lists audit_logs as insert-only", () => {
    expect(INSERT_ONLY_TABLES.has("audit_logs")).toBe(true);
    expect(INSERT_ONLY_TABLES.has("employees")).toBe(false);
  });

  it("inserts audit rows with ON CONFLICT DO NOTHING and never updates or deletes them", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-audit-"));
    const rows = [{ id: "a1", action: "x", entity_type: "y" }];
    const content = JSON.stringify(rows);
    fs.writeFileSync(path.join(dir, "audit_logs.json"), content, "utf-8");
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        version: "2.0",
        timestamp: "t",
        totalTables: 1,
        tables: {
          audit_logs: {
            count: 1,
            sha256: crypto.createHash("sha256").update(content).digest("hex"),
            bytes: Buffer.byteLength(content),
            file: "audit_logs.json",
          },
        },
      }),
      "utf-8",
    );

    const statements: string[] = [];
    let role = "origin";
    let inserted = 0;
    const tx = {
      json: (value: unknown) => JSON.stringify(value),
      unsafe: async (text: string) => {
        statements.push(text);
        if (text.includes("session_replication_role = replica"))
          role = "replica";
        if (text.includes("session_replication_role = origin")) role = "origin";
        if (text.includes("SET LOCAL")) return [];
        if (text.includes("current_setting")) return [{ role }];
        if (text.includes("pg_constraint")) return [];
        if (text.includes("pg_index")) return [{ col: "id" }];
        if (text.includes("count(*)")) return [{ n: inserted }];
        if (text.startsWith("INSERT INTO")) {
          inserted = 1;
          return [];
        }
        return [];
      },
    };
    // The fake only implements begin() and the tagged-query helpers the restore uses.
    const sql = {
      begin: async (cb: (t: typeof tx) => unknown) => cb(tx),
    } as unknown as postgres.Sql<Record<string, unknown>>;

    await executeReplicaRestore({ sql, backupDir: dir });

    const auditWrites = statements.filter(
      (s) =>
        /^(INSERT INTO|UPDATE|DELETE FROM)/.test(s) && s.includes("audit_logs"),
    );
    expect(auditWrites).toHaveLength(1);
    expect(auditWrites[0]!.startsWith("INSERT INTO")).toBe(true);
    expect(auditWrites[0]!).toContain('ON CONFLICT ("id") DO NOTHING');
    expect(auditWrites[0]!).not.toContain("DO UPDATE");
    expect(
      statements.some((s) => s.startsWith('UPDATE public."audit_logs"')),
    ).toBe(false);
    expect(
      statements.some((s) => s.startsWith('DELETE FROM public."audit_logs"')),
    ).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
