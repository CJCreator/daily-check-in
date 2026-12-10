/**
 * Complete Backup CLI
 *
 * Tables: every application table as JSON, read as ONE consistent snapshot (a single REPEATABLE READ,
 * READ ONLY transaction over a direct Postgres connection), with a sha256 manifest.
 * Logins (--complete): auth.users, auth.identities and auth.mfa_factors from the same snapshot, so
 * passwords and authenticator apps survive a restore.
 * Files (--complete): every storage bucket (payslips, employee-documents, branding and any other),
 * listed from the same snapshot and downloaded through the Storage API.
 * Upload (--upload): every file is compressed and encrypted (AES-256-GCM, key from
 * BACKUP_ENCRYPTION_KEY) and uploaded to a PRIVATE bucket; the plaintext folder is then deleted.
 *
 * Local files are created readable by the owner only: they hold PAN, bank details and salaries.
 * Output holds counts and table names only, never row data, file names or secrets.
 *
 *   BACKUP_DATABASE_URL=postgresql://... bun scripts/backup-db.ts                       tables only
 *   ... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... bun scripts/backup-db.ts --complete
 *   ... BACKUP_ENCRYPTION_KEY=... BACKUP_STORAGE_URL=... BACKUP_STORAGE_SERVICE_KEY=...
 *       BACKUP_BUCKET=... bun scripts/backup-db.ts --complete --upload                 (nightly job)
 *
 * See docs/runbooks/backup-and-restore.md. The PostgREST backup (one request per table, not a
 * consistent snapshot) was removed (REM-010, DB-16).
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import postgres from "postgres";

/** Any query handle: a connection or a transaction. */
export type Db = postgres.ISql;

/** Rows of storage.buckets and storage.objects as the Complete Backup reads them. */
type BucketRow = { id: string; public: boolean };
type StoredObjectRow = {
  bucket_id: string;
  name: string;
  content_type: string | null;
};

/** Quote a SQL identifier. Table and column names here come from the code, never from users. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

/**
 * The hosts a connection would use, as postgres.js resolves them. This includes a `host` query
 * parameter and comma-separated lists, so it is the host the connection really goes to.
 */
export function connectionHosts(sql: postgres.Sql): string[] {
  return [...sql.options.host];
}

/**
 * The hosts that are not this machine. A unix socket path (leading "/") is local. Returns each
 * remote host once, in its own spelling, for messages.
 */
export function remoteHosts(hosts: readonly string[]): string[] {
  const remote = hosts.filter(
    (h) => !h.startsWith("/") && !LOCAL_HOSTS.has(h.toLowerCase()),
  );
  return [...new Set(remote)];
}

/** Throws unless every host is this machine. For the drill, which never targets a remote database. */
export function assertLoopbackHosts(hosts: readonly string[]): void {
  const remote = remoteHosts(hosts);
  if (remote.length > 0) {
    throw new Error(
      `The drill runs only against a loopback database (localhost, 127.0.0.1 or ::1); ` +
        `refusing host ${remote.join(", ")}. It never runs against a hosted or production database.`,
    );
  }
}

export const ALL_DATABASE_TABLES = [
  "app_config",
  "permissions",
  "role_permissions",
  "approval_chain_stages",
  "approval_chains",
  "asset_assignments",
  "assets",
  "attendance_codes",
  "attendance_entries",
  "audit_logs",
  "bulk_upload_batches",
  "bulk_upload_rows",
  "clearance_checkpoints_catalog",
  "comp_off_credits",
  "company_holidays",
  "company_profile",
  "cron_job_runs",
  "document_expiry_notices",
  "document_types",
  "employee_documents",
  "employee_salary_history",
  "employee_tax_declarations",
  "employees",
  "fnf_clearances",
  "fnf_settings",
  "fnf_settlements",
  "issued_letters",
  "leave_accrual_log",
  "letter_counters",
  "letter_templates",
  "leave_balances",
  "leave_request_events",
  "leave_requests",
  "leave_rules",
  "locations",
  "manager_teams",
  "notification_emails_sent",
  "notification_templates",
  "notifications",
  "onboarding_settings",
  "onboarding_task_reminders",
  "onboarding_task_templates",
  "onboarding_tasks",
  "payroll_run_overrides",
  "payroll_runs",
  "payroll_ytd_accumulators",
  "payslips",
  "probation_review_notices",
  "reimbursement_categories",
  "reimbursement_claims",
  "reimbursement_events",
  "retention_archive",
  "retention_policies",
  "retention_runs",
  "salary_rules",
  "teams",
  "user_roles",
  "work_breaks",
  "work_patterns",
  "work_session_corrections",
  "work_sessions",
  "work_shift_settings",
  // Added by migrations 0120-0138. Skipped while their migration is not applied yet.
  "bank_detail_changes",
  "payment_batches",
  "payroll_one_time_lines",
  "payroll_owners",
  "overtime_requests",
  "employee_previous_employer_income",
  "reimbursement_settings",
  "pii_retention_settings",
  "pii_anonymised_employees",
  "data_requests",
  "secure_document_links",
  "mfa_backup_codes",
  "mfa_recovery_events",
] as const;

/**
 * Tables created by migrations that may not be applied yet (migrations are applied by hand). The
 * backup skips one of these when the database does not have it, instead of failing; every other
 * table must exist.
 */
export const TABLES_FROM_PENDING_MIGRATIONS: ReadonlySet<string> = new Set([
  "bank_detail_changes",
  "payment_batches",
  "payroll_one_time_lines",
  "payroll_owners",
  "overtime_requests",
  "employee_previous_employer_income",
  "reimbursement_settings",
  "pii_retention_settings",
  "pii_anonymised_employees",
  "data_requests",
  "secure_document_links",
  "mfa_backup_codes",
  "mfa_recovery_events",
]);

export interface TableManifestEntry {
  count: number;
  sha256: string;
  bytes: number;
  file: string;
}

/** One stored file in the Complete Backup. `file` is a safe local name, never the object name. */
export interface StorageObjectEntry {
  file: string;
  sha256: string;
  bytes: number;
  contentType: string | null;
}

export interface BucketManifestEntry {
  public: boolean;
  count: number;
  bytes: number;
  /** Objects listed in the snapshot that the Storage API no longer had (deleted meanwhile). */
  missing: number;
  /** Keyed by the object's name in the bucket. */
  objects: Record<string, StorageObjectEntry>;
}

export interface BackupManifest {
  version: string;
  timestamp: string;
  totalTables: number;
  tables: Record<string, TableManifestEntry>;
  /** Sign-in accounts (Complete Backup only), keyed by auth table name: users, identities, ... */
  auth?: Record<string, TableManifestEntry>;
  /** Stored files (Complete Backup only). */
  storage?: { buckets: Record<string, BucketManifestEntry> };
}

/** Buckets a Complete Backup must contain: payslips, employee documents and the company logo. */
export const REQUIRED_STORAGE_BUCKETS = [
  "payslips",
  "employee-documents",
  "branding",
] as const;

/**
 * Sign-in tables, in restore order. users holds the password hashes, identities the sign-in
 * methods, mfa_factors the authenticator apps of Two-Step Sign-In. Sessions and refresh tokens are
 * left out on purpose: after a restore everyone signs in again. Only users is required; the others
 * are skipped when the database does not have them (a bare Postgres test image).
 */
export const AUTH_TABLES = ["users", "identities", "mfa_factors"] as const;

/** Primary-key columns of a table (public by default), in key order. */
export async function primaryKeyColumns(
  db: Db,
  table: string,
  schema = "public",
): Promise<string[]> {
  const rows = await db.unsafe(
    `SELECT a.attname AS col
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [`${schema}.${quoteIdent(table)}`],
  );
  return rows.map((r) => String(r.col));
}

function sha256(data: string | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function writePrivateFile(file: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, data, { mode: 0o600 });
}

/**
 * Writes one table to `relFile` under outputDir as a JSON array ordered by primary key, checked
 * against its exact count. The statements are count, primary key, then json_agg.
 */
async function dumpTable(
  db: Db,
  schema: string,
  table: string,
  outputDir: string,
  relFile: string,
): Promise<TableManifestEntry> {
  const ident = `${schema}.${quoteIdent(table)}`;
  const [{ n }] = await db.unsafe(`SELECT count(*)::int AS n FROM ${ident}`);
  const pk = await primaryKeyColumns(db, table, schema);
  const orderBy = pk.length
    ? ` ORDER BY ${pk.map((c) => `t.${quoteIdent(c)}`).join(", ")}`
    : "";
  const [{ body }] = await db.unsafe(
    `SELECT coalesce(json_agg(t${orderBy}), '[]'::json)::text AS body FROM ${ident} AS t`,
  );

  const parsed: unknown[] = JSON.parse(body);
  if (parsed.length !== n) {
    throw new Error(
      `Row count mismatch for table ${schema === "public" ? table : `${schema}.${table}`}: ` +
        `exact count reported ${n}, but the snapshot holds ${parsed.length}`,
    );
  }

  writePrivateFile(path.join(outputDir, relFile), body);
  return {
    count: parsed.length,
    sha256: sha256(Buffer.from(body, "utf-8")),
    bytes: Buffer.byteLength(body, "utf-8"),
    file: relFile,
  };
}

/**
 * Writes one JSON file per table and a manifest, reading through `db`. Pass a transaction that was
 * opened as REPEATABLE READ READ ONLY and every table is read from the same snapshot.
 * Each file holds the rows as a JSON array (the same shape PostgREST returns) and is checked
 * against its exact count before the manifest is written.
 */
export async function writeSnapshot(
  db: Db,
  outputDir: string,
  tables: readonly string[] = ALL_DATABASE_TABLES,
): Promise<BackupManifest> {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const manifestTables: Record<string, TableManifestEntry> = {};

  for (const table of tables) {
    if (
      TABLES_FROM_PENDING_MIGRATIONS.has(table) &&
      !(await tableExists(db, `public.${quoteIdent(table)}`))
    ) {
      continue;
    }
    manifestTables[table] = await dumpTable(
      db,
      "public",
      table,
      outputDir,
      `${table}.json`,
    );
  }

  const manifest: BackupManifest = {
    version: "2.0",
    timestamp: new Date().toISOString(),
    totalTables: Object.keys(manifestTables).length,
    tables: manifestTables,
  };
  writeManifest(outputDir, manifest);
  return manifest;
}

export function writeManifest(
  outputDir: string,
  manifest: BackupManifest,
): void {
  writePrivateFile(
    path.join(outputDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );
}

async function tableExists(db: Db, qualified: string): Promise<boolean> {
  const [{ present }] = await db.unsafe(
    "SELECT to_regclass($1) IS NOT NULL AS present",
    [qualified],
  );
  return Boolean(present);
}

/**
 * Writes the sign-in tables to auth/<table>.json. auth.users must exist; the other tables are
 * skipped when absent. Read through the same snapshot transaction as the application tables.
 */
export async function writeAuthSnapshot(
  db: Db,
  outputDir: string,
): Promise<Record<string, TableManifestEntry>> {
  const out: Record<string, TableManifestEntry> = {};
  for (const table of AUTH_TABLES) {
    if (!(await tableExists(db, `auth.${quoteIdent(table)}`))) {
      if (table === "users") {
        throw new Error(
          "auth.users is missing: a Complete Backup must include the sign-in accounts.",
        );
      }
      continue;
    }
    out[table] = await dumpTable(
      db,
      "auth",
      table,
      outputDir,
      `auth/${table}.json`,
    );
  }
  return out;
}

export interface StorageListing {
  buckets: {
    id: string;
    public: boolean;
    objects: { name: string; contentType: string | null }[];
  }[];
}

/** Every bucket and object, from the storage schema. Read it inside the snapshot transaction. */
export async function listStorageObjects(db: Db): Promise<StorageListing> {
  if (!(await tableExists(db, "storage.objects"))) {
    throw new Error(
      "storage.objects is missing: a Complete Backup must include the stored files.",
    );
  }
  const buckets = await db.unsafe<BucketRow[]>(
    "SELECT id, public FROM storage.buckets ORDER BY id",
  );
  const objects = await db.unsafe<StoredObjectRow[]>(
    `SELECT bucket_id, name, metadata->>'mimetype' AS content_type
       FROM storage.objects WHERE name IS NOT NULL ORDER BY bucket_id, name`,
  );
  return {
    buckets: buckets.map((b) => ({
      id: String(b.id),
      public: Boolean(b.public),
      objects: objects
        .filter((o) => String(o.bucket_id) === String(b.id))
        .map((o) => ({
          name: String(o.name),
          contentType: o.content_type == null ? null : String(o.content_type),
        })),
    })),
  };
}

/** Downloads one stored object. Returns null when the object no longer exists. */
export type ObjectFetcher = (
  bucket: string,
  name: string,
) => Promise<Uint8Array | null>;

const SAFE_BUCKET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Throws unless the URL is https, or http to this machine. Names no credential. */
export function assertStorageBaseUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }
  const local = remoteHosts([url.hostname]).length === 0;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error(`${label} must use https.`);
  }
  return url;
}

function storageHeaders(serviceKey: string): Record<string, string> {
  return { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
}

/** An object path for the Storage REST API: each segment encoded, the slashes kept. */
export function encodeObjectPath(name: string): string {
  return name.split("/").map(encodeURIComponent).join("/");
}

/** Downloads objects through the Supabase Storage API with the service key. */
export function supabaseObjectFetcher(
  baseUrl: string,
  serviceKey: string,
): ObjectFetcher {
  const base = assertStorageBaseUrl(baseUrl, "SUPABASE_URL")
    .toString()
    .replace(/\/$/, "");
  return async (bucket, name) => {
    const res = await fetch(
      `${base}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodeObjectPath(name)}`,
      { headers: storageHeaders(serviceKey) },
    );
    if (res.status === 404 || res.status === 400) {
      // Storage answers 400 "Object not found" as well as 404.
      const text = await res.text();
      if (res.status === 404 || /not.?found/i.test(text)) return null;
      throw new Error(
        `Downloading a file from bucket ${bucket} failed (HTTP 400).`,
      );
    }
    if (!res.ok) {
      throw new Error(
        `Downloading a file from bucket ${bucket} failed (HTTP ${res.status}).`,
      );
    }
    return new Uint8Array(await res.arrayBuffer());
  };
}

/**
 * Downloads every listed object to storage/<bucket>/<hash>. The local name is a hash of the object
 * name, so a name can never escape the backup folder. Throws when a required bucket is missing.
 */
export async function writeStorageBackup(
  listing: StorageListing,
  fetchObject: ObjectFetcher,
  outputDir: string,
  options: { required?: readonly string[]; concurrency?: number } = {},
): Promise<Record<string, BucketManifestEntry>> {
  const required = options.required ?? REQUIRED_STORAGE_BUCKETS;
  const concurrency = Math.max(1, options.concurrency ?? 8);
  const ids = new Set(listing.buckets.map((b) => b.id));
  const absent = required.filter((b) => !ids.has(b));
  if (absent.length > 0) {
    throw new Error(
      `A Complete Backup needs the storage bucket(s) ${absent.join(", ")}, which do not exist.`,
    );
  }

  const out: Record<string, BucketManifestEntry> = {};
  for (const bucket of listing.buckets) {
    if (!SAFE_BUCKET_ID.test(bucket.id)) {
      throw new Error(`Unexpected storage bucket id; refusing to back it up.`);
    }
    const entry: BucketManifestEntry = {
      public: bucket.public,
      count: 0,
      bytes: 0,
      missing: 0,
      objects: {},
    };
    out[bucket.id] = entry;

    let next = 0;
    const worker = async () => {
      while (next < bucket.objects.length) {
        const obj = bucket.objects[next++]!;
        const data = await fetchObject(bucket.id, obj.name);
        if (data === null) {
          entry.missing++;
          continue;
        }
        const file = `storage/${bucket.id}/${sha256(`${bucket.id}/${obj.name}`).slice(0, 40)}`;
        writePrivateFile(path.join(outputDir, file), data);
        entry.objects[obj.name] = {
          file,
          sha256: sha256(data),
          bytes: data.byteLength,
          contentType: obj.contentType,
        };
        entry.count++;
        entry.bytes += data.byteLength;
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));

    // A few files deleted while the backup ran is normal. Many missing (or all of them) means the
    // Storage API is the wrong project or is failing, and the night must not pass as a success.
    const listed = bucket.objects.length;
    const tolerated = Math.max(5, Math.floor(listed * 0.01));
    if (listed > 0 && (entry.count === 0 || entry.missing > tolerated)) {
      throw new Error(
        `Bucket ${bucket.id}: ${entry.missing} of ${listed} listed files could not be downloaded. ` +
          `Check that SUPABASE_URL is the same project as BACKUP_DATABASE_URL.`,
      );
    }
  }
  return out;
}

/** The Complete Backup manifest: the tables' manifest plus logins and files. */
export function buildCompleteManifest(
  base: BackupManifest,
  auth: Record<string, TableManifestEntry>,
  buckets: Record<string, BucketManifestEntry>,
): BackupManifest {
  return { ...base, version: "3.0", auth, storage: { buckets } };
}

/** Every data file a manifest names (tables, logins, stored files), relative to the backup folder. */
export function backupFiles(
  manifest: BackupManifest,
): { file: string; sha256: string }[] {
  const out: { file: string; sha256: string }[] = [];
  for (const [table, meta] of Object.entries(manifest.tables)) {
    out.push({ file: meta.file || `${table}.json`, sha256: meta.sha256 });
  }
  for (const meta of Object.values(manifest.auth ?? {})) {
    out.push({ file: meta.file, sha256: meta.sha256 });
  }
  for (const bucket of Object.values(manifest.storage?.buckets ?? {})) {
    for (const obj of Object.values(bucket.objects)) {
      out.push({ file: obj.file, sha256: obj.sha256 });
    }
  }
  return out;
}

/** Throws unless `file` is a plain relative path inside the backup folder. */
export function assertSafeRelativePath(file: string): void {
  if (
    file === "" ||
    file.includes("\\") ||
    file.startsWith("/") ||
    /^[A-Za-z]:/.test(file) ||
    file.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(
      "The backup manifest names a file outside the backup folder.",
    );
  }
}

/**
 * The Complete Backup: tables, logins and the storage listing from one REPEATABLE READ, READ ONLY
 * transaction, then the files downloaded after it commits. Writes the version 3.0 manifest.
 */
export async function executeCompleteBackup(options: {
  sql: postgres.Sql;
  outputDir: string;
  fetchObject: ObjectFetcher;
  tables?: readonly string[];
}): Promise<BackupManifest> {
  const { sql, outputDir, fetchObject, tables = ALL_DATABASE_TABLES } = options;
  const snap = (await sql.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
      const base = await writeSnapshot(tx, outputDir, tables);
      const auth = await writeAuthSnapshot(tx, outputDir);
      const listing = await listStorageObjects(tx);
      return { base, auth, listing };
    },
  )) as unknown as {
    base: BackupManifest;
    auth: Record<string, TableManifestEntry>;
    listing: StorageListing;
  };
  const buckets = await writeStorageBackup(
    snap.listing,
    fetchObject,
    outputDir,
  );
  const manifest = buildCompleteManifest(snap.base, snap.auth, buckets);
  writeManifest(outputDir, manifest);
  return manifest;
}

/**
 * The backup: every table from one REPEATABLE READ, READ ONLY transaction on a direct connection,
 * in UTC. `sql` must not be a pooled PostgREST or Supabase REST client.
 */
export async function executeSnapshotBackup(options: {
  sql: postgres.Sql;
  outputDir: string;
  tables?: readonly string[];
}): Promise<BackupManifest> {
  const { sql, outputDir, tables = ALL_DATABASE_TABLES } = options;
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
    return writeSnapshot(tx, outputDir, tables);
  });
}

// ---------------------------------------------------------------------------------------------
// Encryption. Each file is gzipped, then sealed with AES-256-GCM under a random 12-byte IV. The
// file's relative path is bound in as additional data, so files cannot be swapped or renamed
// without the decryption failing. Layout: "DCB1" | iv (12) | tag (16) | ciphertext.
// ---------------------------------------------------------------------------------------------

const SEAL_MAGIC = Buffer.from("DCB1", "ascii");

/**
 * The 32-byte key from BACKUP_ENCRYPTION_KEY: base64 (`openssl rand -base64 32`) or 64 hex
 * characters. Fails closed. The messages never include the value.
 */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  const value = (raw ?? "").trim();
  if (value === "") {
    throw new Error(
      "BACKUP_ENCRYPTION_KEY is not set. A Complete Backup is never stored unencrypted.",
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    const key = Buffer.from(value, "base64");
    if (key.length === 32) return key;
  }
  throw new Error(
    "BACKUP_ENCRYPTION_KEY must be 32 random bytes written as base64 (openssl rand -base64 32) " +
      "or as 64 hex characters.",
  );
}

export function encryptBytes(
  plain: Uint8Array,
  key: Buffer,
  label: string,
): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(label, "utf-8"));
  const body = Buffer.concat([
    cipher.update(zlib.gzipSync(plain)),
    cipher.final(),
  ]);
  return Buffer.concat([SEAL_MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptBytes(
  sealed: Uint8Array,
  key: Buffer,
  label: string,
): Buffer {
  const buf = Buffer.from(sealed);
  if (buf.length < 32 || !buf.subarray(0, 4).equals(SEAL_MAGIC)) {
    throw new Error(`${label} is not an encrypted Complete Backup file.`);
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    buf.subarray(4, 16),
  );
  decipher.setAAD(Buffer.from(label, "utf-8"));
  decipher.setAuthTag(buf.subarray(16, 32));
  let gz: Buffer;
  try {
    gz = Buffer.concat([decipher.update(buf.subarray(32)), decipher.final()]);
  } catch {
    throw new Error(
      `Could not decrypt ${label}: the key is wrong or the file was changed.`,
    );
  }
  return zlib.gunzipSync(gz);
}

/** Where encrypted backups are kept. */
export interface BackupDestination {
  /** Throws unless the destination is private. Called before anything is written. */
  assertPrivate(): Promise<void>;
  put(name: string, body: Buffer): Promise<void>;
  get(name: string): Promise<Buffer>;
}

/** A private Supabase Storage bucket (ideally in a separate project from production). */
export function supabaseBucketDestination(
  baseUrl: string,
  serviceKey: string,
  bucket: string,
): BackupDestination {
  const base = assertStorageBaseUrl(baseUrl, "BACKUP_STORAGE_URL")
    .toString()
    .replace(/\/$/, "");
  if (!SAFE_BUCKET_ID.test(bucket)) {
    throw new Error("BACKUP_BUCKET is not a valid bucket name.");
  }
  const headers = storageHeaders(serviceKey);
  return {
    async assertPrivate() {
      const res = await fetch(`${base}/storage/v1/bucket/${bucket}`, {
        headers,
      });
      if (!res.ok) {
        throw new Error(
          `The backup bucket ${bucket} could not be read (HTTP ${res.status}). Create it as a private bucket first.`,
        );
      }
      const info: { public?: unknown } | null = await res.json();
      if (info?.public !== false) {
        throw new Error(
          `Refusing to upload: the backup bucket ${bucket} is public. Make it private first.`,
        );
      }
    },
    async put(name, body) {
      const res = await fetch(
        `${base}/storage/v1/object/${bucket}/${encodeObjectPath(name)}`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/octet-stream",
            "x-upsert": "true",
          },
          body: new Uint8Array(body),
        },
      );
      if (!res.ok) {
        throw new Error(
          `Uploading an encrypted file to ${bucket} failed (HTTP ${res.status}).`,
        );
      }
    },
    async get(name) {
      const res = await fetch(
        `${base}/storage/v1/object/authenticated/${bucket}/${encodeObjectPath(name)}`,
        { headers },
      );
      if (!res.ok) {
        throw new Error(
          `Downloading ${name} from ${bucket} failed (HTTP ${res.status}).`,
        );
      }
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

/** A folder on this machine, used by the drill. */
export function folderDestination(root: string): BackupDestination {
  return {
    async assertPrivate() {},
    async put(name, body) {
      assertSafeRelativePath(name);
      writePrivateFile(path.join(root, name), body);
    },
    async get(name) {
      assertSafeRelativePath(name);
      return fs.readFileSync(path.join(root, name));
    },
  };
}

/**
 * Encrypts every file of a backup folder and uploads it under `prefix/`, the manifest last (so a
 * backup without its manifest is visibly incomplete). Refuses a public destination before any upload.
 */
export async function uploadEncryptedBackup(options: {
  dir: string;
  manifest: BackupManifest;
  destination: BackupDestination;
  key: Buffer;
  prefix: string;
}): Promise<{ files: number; bytes: number }> {
  const { dir, manifest, destination, key, prefix } = options;
  assertSafeRelativePath(prefix);
  await destination.assertPrivate();
  let bytes = 0;
  const files = backupFiles(manifest);
  for (const { file } of files) {
    assertSafeRelativePath(file);
    const sealed = encryptBytes(
      fs.readFileSync(path.join(dir, file)),
      key,
      file,
    );
    await destination.put(`${prefix}/${file}.enc`, sealed);
    bytes += sealed.length;
  }
  const sealedManifest = encryptBytes(
    Buffer.from(JSON.stringify(manifest, null, 2), "utf-8"),
    key,
    "manifest.json",
  );
  await destination.put(`${prefix}/manifest.json.enc`, sealedManifest);
  bytes += sealedManifest.length;
  return { files: files.length + 1, bytes };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `Error: Missing ${name}. See docs/runbooks/backup-and-restore.md.`,
    );
    process.exit(1);
  }
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const complete = args.includes("--complete");
  const upload = args.includes("--upload");
  if (upload && !complete) {
    console.error(
      "Error: --upload is only for a Complete Backup (--complete).",
    );
    process.exit(1);
  }

  const databaseUrl = requireEnv("BACKUP_DATABASE_URL");
  let key: Buffer | null = null;
  let destination: BackupDestination | null = null;
  let fetchObject: ObjectFetcher | null = null;
  try {
    if (complete) {
      fetchObject = supabaseObjectFetcher(
        requireEnv("SUPABASE_URL"),
        requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
      );
    }
    if (upload) {
      // Checked before anything is read, so a missing key never leaves plaintext behind.
      key = parseEncryptionKey(process.env["BACKUP_ENCRYPTION_KEY"]);
      destination = supabaseBucketDestination(
        requireEnv("BACKUP_STORAGE_URL"),
        requireEnv("BACKUP_STORAGE_SERVICE_KEY"),
        requireEnv("BACKUP_BUCKET"),
      );
      await destination.assertPrivate();
    }
  } catch (err) {
    const e = err as { message?: unknown } | null;
    console.error(`Error: ${e?.message ?? err}`);
    process.exit(1);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${complete ? "complete-backup" : "backup"}-${timestamp}`;
  const backupDir = path.resolve(process.cwd(), "backups", name);

  console.log(
    `[Backup] Starting ${complete ? "Complete Backup" : "table backup"}: ${name}`,
  );

  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  let failed = false;
  try {
    const manifest = complete
      ? await executeCompleteBackup({
          sql,
          outputDir: backupDir,
          fetchObject: fetchObject!,
        })
      : await executeSnapshotBackup({
          sql,
          outputDir: backupDir,
          tables: ALL_DATABASE_TABLES,
        });

    let rows = 0;
    for (const meta of Object.values(manifest.tables)) rows += meta.count;
    console.log(
      `  tables: ${manifest.totalTables} (${rows} rows) from one snapshot`,
    );
    for (const [table, meta] of Object.entries(manifest.auth ?? {})) {
      console.log(`  logins: auth.${table} ${meta.count} rows`);
    }
    for (const [bucket, meta] of Object.entries(
      manifest.storage?.buckets ?? {},
    )) {
      console.log(
        `  files: ${bucket} ${meta.count} files, ${meta.bytes} bytes` +
          (meta.missing
            ? ` (${meta.missing} deleted while the backup ran)`
            : ""),
      );
    }

    if (upload) {
      const sent = await uploadEncryptedBackup({
        dir: backupDir,
        manifest,
        destination: destination!,
        key: key!,
        prefix: name,
      });
      console.log(
        `\n SUCCESS: ${sent.files} encrypted files (${sent.bytes} bytes) uploaded as ${name}.`,
      );
    } else {
      console.log(
        `\n SUCCESS: written to ${backupDir}. It is NOT encrypted: keep it private and delete it when done.`,
      );
    }
  } catch (err) {
    failed = true;
    const e = err as { message?: unknown } | null;
    console.error(`\n FAILED: Backup stopped with error:`, e?.message || err);
  } finally {
    await sql.end();
    // An uploaded backup leaves no plaintext behind, whatever happened.
    if (upload) fs.rmSync(backupDir, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.main || process.argv[1]?.includes("backup-db")) {
  main().catch((err) => {
    console.error("Backup script unexpected failure:", err?.message ?? err);
    process.exit(1);
  });
}
