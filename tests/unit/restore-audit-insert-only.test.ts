/** audit_logs is append-only (migration 0097): restore must insert it, never update it. */
import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { INSERT_ONLY_TABLES, executeRestore } from "../../scripts/restore-db";

describe("restore: audit_logs is insert-only", () => {
  it("lists audit_logs as insert-only", () => {
    expect(INSERT_ONLY_TABLES.has("audit_logs")).toBe(true);
    expect(INSERT_ONLY_TABLES.has("employees")).toBe(false);
  });

  it("upserts audit rows with ignoreDuplicates and never updates them", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-audit-"));
    const rows = [{ id: "a1", action: "x", entity_type: "y" }];
    const content = JSON.stringify(rows);
    fs.writeFileSync(path.join(dir, "audit_logs.json"), content, "utf-8");
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        version: "1.0",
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
    const seen: { opts: unknown; updated: boolean }[] = [];
    let count = 0;
    const client = {
      from: () => ({
        select: () => Promise.resolve({ count, error: null }),
        upsert: (_b: unknown[], opts?: unknown) => {
          seen.push({ opts, updated: false });
          count = 1;
          return Promise.resolve({ error: null });
        },
        update: () => {
          throw new Error("audit_logs must never be updated");
        },
      }),
    } as any;
    await executeRestore({ client, backupDir: dir });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.opts).toEqual({ onConflict: "id", ignoreDuplicates: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
