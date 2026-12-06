/**
 * Disaster-recovery drill (REM-010).
 *
 * Rehearses the whole Complete Backup path on throwaway local databases:
 *   1. one consistent snapshot of a SOURCE database: tables, logins (auth.users and friends) and
 *      the storage listing;
 *   2. the stored files: downloaded from DRILL_STORAGE_URL when set, otherwise a built-in set of
 *      sample files, one per required bucket;
 *   3. every file encrypted and "uploaded" to a local folder with a fresh random key, exactly as the
 *      nightly job does, then fetched back, decrypted and checksum-verified;
 *   4. restored into an empty, migrated TARGET database with the replica-mode restore
 *      (scripts/restore-db.ts), logins included;
 *   5. every table, and every login table, compared by content digest: the row count plus a hash
 *      of every row, with numeric scale and timestamps canonicalised. Matching auth.users digests
 *      mean every password hash came back, so every account can sign in with its old password.
 * It also checks the restore's post-conditions: no source cron token reached the target, and
 * app_base_url is blank there.
 *
 *   DRILL_SOURCE_DB_URL          direct Postgres connection to the source   (loopback only)
 *   DRILL_TARGET_DB_URL          direct Postgres connection to the target   (loopback only, empty, migrated)
 *   DRILL_SEED_FIXTURE=1         also seed the source with the 0098 drill fixture, if it is not seeded yet
 *   DRILL_STORAGE_URL            optional: the source's local Storage API     (loopback only)
 *   DRILL_STORAGE_SERVICE_KEY    its local service key (required with DRILL_STORAGE_URL)
 *
 *   bun scripts/dr-drill.ts
 *
 * The drill refuses any host other than localhost, 127.0.0.1 or ::1. It never runs against a hosted
 * or production database. The working directory is backups/dr-drill-*, created owner-only and
 * removed in a finally block. Output holds counts, digests and pass/fail lines, never row data.
 * See docs/runbooks/backup-and-restore.md for the local rehearsal recipe.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import postgres from "postgres";

import {
  ALL_DATABASE_TABLES,
  assertLoopbackHosts,
  assertStorageBaseUrl,
  buildCompleteManifest,
  connectionHosts,
  folderDestination,
  listStorageObjects,
  primaryKeyColumns,
  quoteIdent,
  REQUIRED_STORAGE_BUCKETS,
  supabaseObjectFetcher,
  uploadEncryptedBackup,
  writeAuthSnapshot,
  writeManifest,
  writeSnapshot,
  writeStorageBackup,
  type Db,
  type ObjectFetcher,
  type StorageListing,
  type TableManifestEntry,
} from "./backup-db";
import {
  executeReplicaRestore,
  fetchEncryptedBackup,
  type RestoreResult,
} from "./restore-db";

/**
 * The sample files used when the drill has no local Storage API: one per required bucket, with
 * nested names like the app uses. Contents are made up; they hold no real data.
 */
export function drillFileFixture(): {
  listing: StorageListing;
  fetchObject: ObjectFetcher;
} {
  const files = new Map<string, Uint8Array>();
  const listing: StorageListing = { buckets: [] };
  for (const bucket of REQUIRED_STORAGE_BUCKETS) {
    const name = `drill/${bucket}-sample.bin`;
    files.set(`${bucket}/${name}`, crypto.randomBytes(2048));
    listing.buckets.push({
      id: bucket,
      public: bucket === "branding",
      objects: [{ name, contentType: "application/octet-stream" }],
    });
  }
  return {
    listing,
    fetchObject: async (bucket, name) => files.get(`${bucket}/${name}`) ?? null,
  };
}

/** Throws unless the Storage API URL is this machine. */
export function assertLoopbackStorageUrl(url: string): void {
  assertLoopbackHosts([
    assertStorageBaseUrl(url, "DRILL_STORAGE_URL").hostname,
  ]);
}

/**
 * Throws unless the URL connects only to a loopback host. The hosts are taken from postgres.js's own
 * parse of the URL, so a `host` query parameter or a host list cannot point the drill elsewhere.
 * The drill is for throwaway local databases only.
 */
export function assertLoopbackUrl(url: string): void {
  let probe: postgres.Sql<any>;
  try {
    probe = postgres(url, { max: 1, connect_timeout: 1 });
  } catch {
    throw new Error("The drill database URL is not a valid URL.");
  }
  const hosts = connectionHosts(probe);
  probe.end({ timeout: 0 }).catch(() => {});
  assertLoopbackHosts(hosts);
}

/**
 * The 0098-schema drill fixture. Each state is reached through the same triggers the app relies on,
 * as an HR user with a real auth.uid() where a guard checks one:
 *   finalized run     draft run and payslips, finalized by HR user one (preparer recorded)
 *   assigned asset    an open assignment (the laptop becomes 'assigned')
 *   returned asset    an assignment closed by return (the phone is 'available' again)
 *   settled F&F       draft, prepared by HR user one, confirmed by HR user two
 * Fixed ids: the fixture is applied once per source. Local rehearsal only.
 */
export const DRILL_FIXTURE_SQL = `
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'drill-hr-1@example.test'),
  ('d0000000-0000-4000-8000-000000000002', 'drill-hr-2@example.test'),
  ('d0000000-0000-4000-8000-000000000003', 'drill-staff@example.test'),
  ('d0000000-0000-4000-8000-000000000004', 'drill-leaver@example.test');
SET LOCAL session_replication_role = origin;
INSERT INTO public.teams (id, name) VALUES ('d0000000-0000-4000-8000-0000000000a0', 'Drill Team');
INSERT INTO public.employees (id, user_id, name, email, team_id, join_date, active, status, employee_code,
  base_salary, classification, pay_frequency, tax_regime, location_id)
SELECT v.id, v.uid, v.name, v.email, 'd0000000-0000-4000-8000-0000000000a0', '2029-04-01', true, 'active', v.code,
  v.salary, 'full_time', 'monthly', 'new', (SELECT id FROM public.locations ORDER BY created_at LIMIT 1)
FROM (VALUES
  ('d0000000-0000-4000-8000-000000000011'::uuid, 'd0000000-0000-4000-8000-000000000001'::uuid, 'Drill HR One',   'drill-hr-1@example.test', 'D001', 90000),
  ('d0000000-0000-4000-8000-000000000012'::uuid, 'd0000000-0000-4000-8000-000000000002'::uuid, 'Drill HR Two',   'drill-hr-2@example.test', 'D002', 90000),
  ('d0000000-0000-4000-8000-000000000013'::uuid, 'd0000000-0000-4000-8000-000000000003'::uuid, 'Drill Staff',    'drill-staff@example.test', 'D003', 70000),
  ('d0000000-0000-4000-8000-000000000014'::uuid, 'd0000000-0000-4000-8000-000000000004'::uuid, 'Drill Leaver',   'drill-leaver@example.test', 'D004', 60000)
) AS v(id, uid, name, email, code, salary);
INSERT INTO public.user_roles (user_id, role) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'hr_admin'),
  ('d0000000-0000-4000-8000-000000000002', 'hr_admin');
INSERT INTO public.payroll_runs (id, period_start, period_end, status, rule_snapshot, items_requiring_attention)
VALUES ('d0000000-0000-4000-8000-0000000000b0', '2039-07-01', '2039-07-31', 'draft', '{}'::jsonb, '[]'::jsonb);
INSERT INTO public.payslips (id, payroll_run_id, employee_id, employee_name, period_start, period_end,
  present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days, casual_leave_days, late_arrivals,
  loss_of_pay_days, payable_days, base_salary, gross_pay, deductions, net_pay,
  deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, total_deductions, basic_wage, reimbursements, reimbursement_items)
VALUES
  ('d0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000b0', 'd0000000-0000-4000-8000-000000000013', 'Drill Staff',
   '2039-07-01', '2039-07-31', 20, 0, 4, 0, 0, 0, 0, 0, 24, 70000, 70000, 0, 70000, 0, 0, 0, 0, 0, 0, 70000, 0, '[]'::jsonb),
  ('d0000000-0000-4000-8000-0000000000c2', 'd0000000-0000-4000-8000-0000000000b0', 'd0000000-0000-4000-8000-000000000014', 'Drill Leaver',
   '2039-07-01', '2039-07-31', 20, 0, 4, 0, 0, 0, 0, 0, 24, 60000, 60000, 0, 60000, 0, 0, 0, 0, 0, 0, 60000, 0, '[]'::jsonb);
INSERT INTO public.assets (id, tag, name) VALUES
  ('d0000000-0000-4000-8000-0000000000e1', 'DRILL-LAPTOP-1', 'Drill Laptop'),
  ('d0000000-0000-4000-8000-0000000000e2', 'DRILL-PHONE-1', 'Drill Phone');
INSERT INTO public.asset_assignments (id, asset_id, employee_id, assigned_on) VALUES
  ('d0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-000000000013', '2031-01-02'),
  ('d0000000-0000-4000-8000-0000000000f2', 'd0000000-0000-4000-8000-0000000000e2', 'd0000000-0000-4000-8000-000000000014', '2031-01-02');
INSERT INTO public.fnf_settlements (id, employee_id, status, resignation_date, last_working_day)
VALUES ('d0000000-0000-4000-8000-0000000000d1', 'd0000000-0000-4000-8000-000000000014', 'draft', '2031-01-05', '2031-01-10');
INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://drill.example.test')
  ON CONFLICT (key) DO UPDATE SET value = excluded.value;
UPDATE public.asset_assignments SET returned_on = '2031-01-09', returned_condition = 'good'
 WHERE id = 'd0000000-0000-4000-8000-0000000000f2';
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);
UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now()
 WHERE id = 'd0000000-0000-4000-8000-0000000000b0';
UPDATE public.fnf_settlements SET prepared_by_user_id = 'd0000000-0000-4000-8000-000000000001', notes = 'drill'
 WHERE id = 'd0000000-0000-4000-8000-0000000000d1';
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000002', true);
UPDATE public.fnf_settlements SET status = 'settled', settled_at = now()
 WHERE id = 'd0000000-0000-4000-8000-0000000000d1';
`;

/**
 * Applies the fixture to a source database, in one transaction. Returns false, and changes nothing,
 * if the fixture is already present. Call only on a loopback database (see assertLoopbackUrl).
 */
export async function seedDrillFixture(
  sql: postgres.Sql<any>,
): Promise<boolean> {
  assertLoopbackHosts(connectionHosts(sql));
  const [{ n }] = await sql.unsafe(
    "SELECT count(*)::int AS n FROM public.employees WHERE id = 'd0000000-0000-4000-8000-000000000011'",
  );
  if (n > 0) return false;
  await sql.begin(async (tx) => {
    await tx.unsafe(DRILL_FIXTURE_SQL);
  });
  return true;
}

interface ColumnInfo {
  name: string;
  dataType: string;
}

/**
 * Per-table digest options. cron_secrets compares by name only, because its tokens are rotated by
 * design. app_config is compared without app_base_url, which is blanked on restore.
 */
const DIGEST_OPTIONS: Record<string, { columns?: string[]; where?: string }> = {
  cron_secrets: { columns: ["name"] },
  app_config: { where: `t."key" <> 'app_base_url'` },
};

/**
 * The SQL that digests one table: the row count and an md5 over every row, ordered by primary key.
 * Each column is canonicalised first, so that equal data compares equal across a JSON round trip:
 * numeric scale is trimmed (2.00 and 2 are equal), timestamps are compared in UTC at microsecond
 * precision, and NULL is a sentinel, not a dropped value.
 */
export function buildDigestSql(
  table: string,
  columns: ColumnInfo[],
  pk: string[],
  options: { columns?: string[]; where?: string; schema?: string } = {},
): { sql: string } {
  const selected = options.columns
    ? columns.filter((c) => options.columns!.includes(c.name))
    : columns;
  const canon = (c: ColumnInfo): string => {
    const ref = `t.${quoteIdent(c.name)}`;
    switch (c.dataType) {
      case "numeric":
        return `coalesce(trim_scale(${ref})::text, '\\N')`;
      case "timestamp with time zone":
        return `coalesce(to_char(${ref} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '\\N')`;
      case "timestamp without time zone":
        return `coalesce(to_char(${ref}, 'YYYY-MM-DD"T"HH24:MI:SS.US'), '\\N')`;
      case "json":
        return `coalesce(${ref}::jsonb::text, '\\N')`;
      default:
        return `coalesce(${ref}::text, '\\N')`;
    }
  };
  const pkSelect = pk.map((c, i) => `t.${quoteIdent(c)} AS pk_${i}`);
  const rowExprs = selected.map(canon);
  const orderBy = pk.length
    ? pk.map((_, i) => `x.pk_${i}`).join(", ")
    : "x.row_txt";
  const where = options.where ? ` WHERE ${options.where}` : "";
  const select = [
    ...pkSelect,
    `concat_ws(chr(31), ${rowExprs.join(", ")}) AS row_txt`,
  ].join(", ");
  const sql =
    `SELECT count(*)::int AS n, ` +
    `md5(coalesce(string_agg(x.row_txt, chr(30) ORDER BY ${orderBy}), '')) AS digest ` +
    `FROM (SELECT ${select} FROM ${options.schema ?? "public"}.${quoteIdent(table)} AS t${where}) x`;
  return { sql };
}

export interface TableDigest {
  count: number;
  digest: string;
}

/** Content digests of the named tables, read through `db` (a connection or a snapshot transaction). */
export async function tableDigests(
  db: Db,
  tables: readonly string[],
  schema = "public",
): Promise<Record<string, TableDigest>> {
  const out: Record<string, TableDigest> = {};
  for (const table of tables) {
    const columns: ColumnInfo[] = (
      await db.unsafe(
        `SELECT column_name AS name, data_type AS "dataType" FROM information_schema.columns
          WHERE table_schema = $2 AND table_name = $1 ORDER BY ordinal_position`,
        [table, schema],
      )
    ).map((r) => ({ name: String(r.name), dataType: String(r.dataType) }));
    const pk = await primaryKeyColumns(db, table, schema);
    const { sql } = buildDigestSql(table, columns, pk, {
      ...(schema === "public" ? DIGEST_OPTIONS[table] : {}),
      schema,
    });
    const [{ n, digest }] = await db.unsafe(sql);
    out[table] = { count: Number(n), digest: String(digest) };
  }
  return out;
}

export interface DrillReport {
  passed: boolean;
  tablesCompared: number;
  mismatches: string[];
  failedChecks: string[];
  restore: RestoreResult;
  /** Sign-in accounts compared by digest (auth.users rows). */
  loginsCompared: number;
  /** Stored files that came back byte for byte through encrypt, fetch and decrypt. */
  filesVerified: number;
}

/**
 * Runs the drill: snapshot the source (tables, logins, storage listing and their digests, in the
 * same transaction), back up the files, encrypt and fetch the whole backup back, restore into the
 * target, digest the target, and compare. The working directory is removed in all cases.
 *
 * `files.fetchObject` downloads the source's stored files (listed from the source database);
 * without it the drill uses drillFileFixture().
 */
export async function runDrill(options: {
  source: postgres.Sql<any>;
  target: postgres.Sql<any>;
  workRoot: string;
  files?: { fetchObject: ObjectFetcher } | undefined;
}): Promise<DrillReport> {
  const { source, target, workRoot, files } = options;
  // Before any query or directory is created: the drill writes to both databases.
  assertLoopbackHosts(connectionHosts(source));
  assertLoopbackHosts(connectionHosts(target));

  // The server address tells two local containers apart (both answer as port 5432 inside).
  const identity =
    "SELECT current_database() AS db, inet_server_port() AS port, host(inet_server_addr()) AS addr";
  const [srcId] = await source.unsafe(identity);
  const [tgtId] = await target.unsafe(identity);
  if (
    srcId.db === tgtId.db &&
    srcId.port === tgtId.port &&
    srcId.addr === tgtId.addr
  ) {
    throw new Error(
      "Source and target are the same database. A drill restores into a separate, empty target.",
    );
  }

  fs.mkdirSync(workRoot, { recursive: true, mode: 0o700 });
  const workDir = fs.mkdtempSync(path.join(workRoot, "dr-drill-"));
  const plainDir = path.join(workDir, "plain");
  const sealedDir = path.join(workDir, "sealed");
  const openedDir = path.join(workDir, "opened");
  try {
    const fixture = files ? null : drillFileFixture();
    const snapshot = (await source.begin(
      "isolation level repeatable read read only",
      async (tx) => {
        await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
        const manifest = await writeSnapshot(tx, plainDir, ALL_DATABASE_TABLES);
        const auth = await writeAuthSnapshot(tx, plainDir);
        const listing = files ? await listStorageObjects(tx) : fixture!.listing;
        const digests = await tableDigests(tx, ALL_DATABASE_TABLES);
        const authDigests = await tableDigests(tx, Object.keys(auth), "auth");
        const sourceTokens: string[] = (
          await tx`SELECT token FROM public.cron_secrets`
        ).map((r) => String(r.token));
        return { manifest, auth, listing, digests, authDigests, sourceTokens };
      },
    )) as unknown as {
      manifest: Awaited<ReturnType<typeof writeSnapshot>>;
      auth: Record<string, TableManifestEntry>;
      listing: StorageListing;
      digests: Record<string, TableDigest>;
      authDigests: Record<string, TableDigest>;
      sourceTokens: string[];
    };

    // The files, then the same encrypt-upload-fetch-decrypt path as the nightly job, with a
    // throwaway key and a local folder in place of the private bucket.
    const buckets = await writeStorageBackup(
      snapshot.listing,
      files ? files.fetchObject : fixture!.fetchObject,
      plainDir,
    );
    const complete = buildCompleteManifest(
      snapshot.manifest,
      snapshot.auth,
      buckets,
    );
    writeManifest(plainDir, complete);
    const key = crypto.randomBytes(32);
    const destination = folderDestination(sealedDir);
    await uploadEncryptedBackup({
      dir: plainDir,
      manifest: complete,
      destination,
      key,
      prefix: "drill",
    });
    fs.rmSync(plainDir, { recursive: true, force: true });
    const opened = await fetchEncryptedBackup({
      destination,
      prefix: "drill",
      key,
      outDir: openedDir,
    });
    const filesVerified = Object.values(opened.storage?.buckets ?? {}).reduce(
      (n, b) => n + Object.keys(b.objects).length,
      0,
    );

    const restore = await executeReplicaRestore({
      sql: target,
      backupDir: openedDir,
    });

    const restored = await tableDigests(target, ALL_DATABASE_TABLES);
    const restoredAuth = await tableDigests(
      target,
      Object.keys(snapshot.auth),
      "auth",
    );
    const mismatches: string[] = [];
    for (const table of Object.keys(snapshot.auth)) {
      const a = snapshot.authDigests[table]!;
      const b = restoredAuth[table]!;
      if (a.count !== b.count || a.digest !== b.digest) {
        mismatches.push(
          `auth.${table}: source ${a.count} rows (digest ${a.digest.slice(0, 12)}), restored ${b.count} rows (digest ${b.digest.slice(0, 12)})`,
        );
      }
    }
    for (const table of ALL_DATABASE_TABLES) {
      const a = snapshot.digests[table]!;
      const b = restored[table]!;
      if (a.count !== b.count || a.digest !== b.digest) {
        mismatches.push(
          `${table}: source ${a.count} rows (digest ${a.digest.slice(0, 12)}), restored ${b.count} rows (digest ${b.digest.slice(0, 12)})`,
        );
      }
    }

    const failedChecks: string[] = [];
    const targetTokens: string[] = (
      await target`SELECT token FROM public.cron_secrets`
    ).map((r) => String(r.token));
    if (targetTokens.some((t) => snapshot.sourceTokens.includes(t))) {
      failedChecks.push("a source cron token reached the target");
    }
    const [{ n: blankedLeft }] = await target`
      SELECT count(*)::int AS n FROM public.app_config WHERE key = 'app_base_url'`;
    if (blankedLeft !== 0)
      failedChecks.push("app_base_url is not blank in the target");
    const expectedFiles = Object.values(buckets).reduce(
      (n, b) => n + b.count,
      0,
    );
    if (filesVerified !== expectedFiles) {
      failedChecks.push(
        `${expectedFiles} files were backed up but ${filesVerified} came back`,
      );
    }
    for (const bucket of REQUIRED_STORAGE_BUCKETS) {
      if (!opened.storage?.buckets[bucket]) {
        failedChecks.push(`the ${bucket} bucket is missing from the backup`);
      }
    }

    return {
      passed: mismatches.length === 0 && failedChecks.length === 0,
      tablesCompared: ALL_DATABASE_TABLES.length,
      mismatches,
      failedChecks,
      restore,
      loginsCompared: snapshot.authDigests["users"]?.count ?? 0,
      filesVerified,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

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

async function main() {
  const sourceUrl = requireEnv("DRILL_SOURCE_DB_URL");
  const targetUrl = requireEnv("DRILL_TARGET_DB_URL");
  const storageUrl = process.env["DRILL_STORAGE_URL"];
  let files: { fetchObject: ObjectFetcher } | undefined;
  try {
    assertLoopbackUrl(sourceUrl);
    assertLoopbackUrl(targetUrl);
    if (storageUrl) {
      assertLoopbackStorageUrl(storageUrl);
      files = {
        fetchObject: supabaseObjectFetcher(
          storageUrl,
          requireEnv("DRILL_STORAGE_SERVICE_KEY"),
        ),
      };
    }
  } catch (err) {
    console.error(`[drill] ${(err as { message?: string }).message}`);
    process.exit(2);
  }
  if (sourceUrl === targetUrl) {
    console.error(
      "Source and target are the same database. A drill restores into a separate, empty target.",
    );
    process.exit(2);
  }

  const source = postgres(sourceUrl, { max: 2, onnotice: () => {} });
  const target = postgres(targetUrl, { max: 2, onnotice: () => {} });
  let failed = false;
  try {
    if (process.env["DRILL_SEED_FIXTURE"] === "1") {
      const seeded = await seedDrillFixture(source);
      console.log(
        seeded
          ? "[drill] source seeded with the 0098 drill fixture"
          : "[drill] source already holds the drill fixture",
      );
    }
    const report = await runDrill({
      source,
      target,
      workRoot: path.resolve(process.cwd(), "backups"),
      files,
    });
    console.log(
      `[drill] restore: ${report.restore.tablesRestored} tables, ${report.restore.totalRowsRestored} rows`,
    );
    console.log(
      `[drill] logins: ${report.loginsCompared} accounts compared; files: ${report.filesVerified} ` +
        `verified after encrypt and decrypt (${files ? "from the local Storage API" : "sample files"})`,
    );
    if (report.mismatches.length > 0) {
      failed = true;
      console.error("[drill] FAILED: content digests differ after restore:");
      for (const m of report.mismatches) console.error(`  ${m}`);
    }
    for (const check of report.failedChecks) {
      failed = true;
      console.error(`[drill] FAILED: ${check}`);
    }
    if (!failed) {
      console.log(
        `[drill] PASSED: all ${report.tablesCompared} tables match by content digest; post-restore checks passed.`,
      );
    }
  } catch (err) {
    failed = true;
    console.error(
      `[drill] FAILED: ${(err as { message?: string } | null)?.message ?? err}`,
    );
  } finally {
    await source.end();
    await target.end();
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.main) {
  main();
}
