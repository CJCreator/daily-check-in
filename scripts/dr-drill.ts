/**
 * Disaster-recovery drill.
 *
 * Backs up a SOURCE database, restores it into an empty, fully migrated TARGET database, and
 * compares the row count of every table. It uses the same backup and restore code as production, so
 * a green drill is evidence that a real restore works, and a red one is the thing to find out now
 * rather than during an incident.
 *
 *   DRILL_SOURCE_URL   DRILL_SOURCE_KEY   Supabase URL and service-role key of the source
 *   DRILL_TARGET_URL   DRILL_TARGET_KEY   the same for the target (must be empty and migrated)
 *   DRILL_BARE_POSTGREST=1                the URLs are plain PostgREST servers (a local rehearsal);
 *                                         a small proxy adds the /rest/v1 prefix supabase-js expects
 *
 *   bun scripts/dr-drill.ts
 *
 * The target must be disposable and already hold the auth users the source refers to: a restore
 * assumes Supabase Auth survived. The restore refuses to run over a target that already has data.
 * See docs/runbooks/backup-restore.md for a local rehearsal recipe.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { ALL_DATABASE_TABLES, executeBackup } from "./backup-db";
import { executeRestore } from "./restore-db";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `Missing environment variable ${name}. See the header of scripts/dr-drill.ts.`,
    );
    process.exit(2);
  }
  return value;
}

/** supabase-js talks to <url>/rest/v1/...; a bare PostgREST serves from its root. Strip the prefix. */
function restPrefixProxy(target: string): { url: string; stop: () => void } {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const forwardPath = url.pathname.replace(/^\/rest\/v1/, "") + url.search;
      const res = await fetch(new URL(forwardPath, target), {
        method: req.method,
        headers: req.headers,
        body:
          req.method === "GET" || req.method === "HEAD"
            ? undefined
            : await req.arrayBuffer(),
      });
      return new Response(res.body, {
        status: res.status,
        headers: res.headers,
      });
    },
  });
  return {
    url: `http://localhost:${server.port}`,
    stop: () => server.stop(true),
  };
}

async function countRows(
  client: SupabaseClient<any, any, any>,
  table: string,
): Promise<number> {
  const res = await client
    .from(table)
    .select("*", { count: "exact", head: true });
  if (res.error)
    throw new Error(`Could not count ${table}: ${res.error.message}`);
  return res.count ?? 0;
}

async function main() {
  const sourceUrl = requireEnv("DRILL_SOURCE_URL");
  const targetUrl = requireEnv("DRILL_TARGET_URL");
  const sourceKey = requireEnv("DRILL_SOURCE_KEY");
  const targetKey = requireEnv("DRILL_TARGET_KEY");

  if (sourceUrl === targetUrl) {
    console.error(
      "Source and target are the same database. A drill restores into a separate, empty target.",
    );
    process.exit(2);
  }

  const proxies: { stop: () => void }[] = [];
  const connect = (url: string, key: string) => {
    let effective = url;
    if (process.env["DRILL_BARE_POSTGREST"] === "1") {
      const proxy = restPrefixProxy(url);
      proxies.push(proxy);
      effective = proxy.url;
    }
    return createClient(effective, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  };
  const source = connect(sourceUrl, sourceKey);
  const target = connect(targetUrl, targetKey);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dr-drill-"));
  let failed = false;
  try {
    console.log(`[drill] backing up source to ${dir}`);
    const manifest = await executeBackup({ client: source, outputDir: dir });
    console.log(`[drill] backup: ${manifest.totalTables} tables`);

    console.log("[drill] restoring into target");
    const restored = await executeRestore({ client: target, backupDir: dir });
    console.log(
      `[drill] restore: ${restored.tablesRestored} tables, ${restored.totalRowsRestored} rows`,
    );

    const mismatches: string[] = [];
    for (const table of ALL_DATABASE_TABLES) {
      const [a, b] = await Promise.all([
        countRows(source, table),
        countRows(target, table),
      ]);
      if (a !== b) mismatches.push(`${table}: source ${a}, restored ${b}`);
    }
    if (mismatches.length > 0) {
      failed = true;
      console.error("[drill] FAILED: row counts differ after restore:");
      for (const m of mismatches) console.error(`  ${m}`);
    } else {
      console.log(
        `[drill] PASSED: all ${ALL_DATABASE_TABLES.length} tables match row for row.`,
      );
    }
  } catch (err: any) {
    failed = true;
    console.error(`[drill] FAILED: ${err?.message ?? err}`);
  } finally {
    for (const proxy of proxies) proxy.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
}

main();
