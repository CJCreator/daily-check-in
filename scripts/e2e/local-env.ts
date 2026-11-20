/**
 * Local-only environment for the seeded E2E tooling (REQ-003).
 *
 * Every e2e script builds its environment from `supabase status -o env` (the local Docker
 * stack) and nothing else. The result is fail-closed:
 * - any Supabase or database URL that is already present in the inherited environment and
 *   does not point at 127.0.0.1 / localhost aborts before a single write, naming the variable;
 * - DATABASE_URL and LOVABLE_DB_MIGRATION_URL are removed so the seed can only take the
 *   Supabase-client path against the local API;
 * - outbound integrations (Zoho Cliq, cron heartbeat) are blanked;
 * - key values are never printed, only the API and DB hosts.
 *
 * `.env` is never read or written: package.json runs these scripts with `bun --no-env-file`,
 * and every child `bun` they spawn is started the same way (see noEnvFileArgs).
 */

import { spawnSync } from "node:child_process";

export const LOCAL_HOSTS = ["127.0.0.1", "localhost"] as const;

/** Inherited variables that may point at a database or Supabase project. All must be local or unset. */
export const GUARDED_URL_VARS = [
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "DATABASE_URL",
  "LOVABLE_DB_MIGRATION_URL",
  "TEST_DATABASE_URL",
  "SUPABASE_DB_URL",
] as const;

/** Variables removed from the environment so no script can reach a database by connection string by accident. */
export const UNSET_VARS = ["DATABASE_URL", "LOVABLE_DB_MIGRATION_URL"] as const;

/** Variables forced to the empty string so nothing calls out of the machine. */
export const BLANKED_VARS = [
  "ZOHO_CLIQ_WEBHOOK_URL",
  "CRON_HEARTBEAT_URL",
] as const;

/** Variables whose values are secrets. They are exported, never logged. */
export const SECRET_VARS = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
] as const;

/** Arguments every child `bun` must be started with so it cannot load `.env`. */
export const noEnvFileArgs = ["--no-env-file"] as const;

export class LocalEnvError extends Error {
  constructor(
    message: string,
    /** The variable that caused the refusal, when there is one. */
    public readonly variable?: string,
  ) {
    super(message);
    this.name = "LocalEnvError";
  }
}

export type StatusEnv = Record<string, string>;

export type LocalEnv = {
  env: Record<string, string>;
  /** Safe to print: host and port only, no credentials. */
  summary: { apiHost: string; dbHost: string };
};

/** Parses the `KEY="value"` lines of `supabase status -o env`. Other lines (warnings, notices) are ignored. */
export function parseStatusEnv(text: string): StatusEnv {
  const out: StatusEnv = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[m[1]!] = value;
  }
  return out;
}

/** Host of a URL (no credentials, no port). Returns null for strings that are not URLs. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Host and port, safe to log. */
export function hostPortOf(url: string): string {
  try {
    const u = new URL(url);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return "<unparseable>";
  }
}

export function isLocalUrl(url: string): boolean {
  const host = hostOf(url);
  return host !== null && (LOCAL_HOSTS as readonly string[]).includes(host);
}

/** Throws a LocalEnvError naming the variable when `url` is set and not local. */
function assertLocal(variable: string, url: string | undefined): void {
  if (url === undefined || url === "") return;
  if (!isLocalUrl(url)) {
    throw new LocalEnvError(
      `${variable} points at a non-local host (${hostPortOf(url)}); e2e scripts only run against ${LOCAL_HOSTS.join(" or ")}`,
      variable,
    );
  }
}

/**
 * Builds the environment the e2e scripts run under.
 *
 * @param status  parsed output of `supabase status -o env`
 * @param base    the inherited environment (process.env); checked, then copied with the guarded
 *                variables replaced
 */
export function buildLocalEnv(
  status: StatusEnv,
  base: Record<string, string | undefined>,
): LocalEnv {
  // 1. The inherited environment must not point anywhere remote, even for variables we are
  //    about to unset: a remote value here means the shell is configured for the hosted
  //    project, and we refuse rather than silently override it.
  for (const variable of GUARDED_URL_VARS) {
    assertLocal(variable, base[variable]);
  }

  // 2. The local stack's own endpoints.
  const apiUrl = status["API_URL"];
  const dbUrl = status["DB_URL"];
  const publishableKey = status["PUBLISHABLE_KEY"] || status["ANON_KEY"];
  const serviceRoleKey = status["SERVICE_ROLE_KEY"];

  if (!apiUrl)
    throw new LocalEnvError(
      "supabase status did not report API_URL",
      "API_URL",
    );
  if (!dbUrl)
    throw new LocalEnvError("supabase status did not report DB_URL", "DB_URL");
  if (!publishableKey) {
    throw new LocalEnvError(
      "supabase status did not report PUBLISHABLE_KEY (or ANON_KEY)",
      "PUBLISHABLE_KEY",
    );
  }
  if (!serviceRoleKey) {
    throw new LocalEnvError(
      "supabase status did not report SERVICE_ROLE_KEY",
      "SERVICE_ROLE_KEY",
    );
  }
  assertLocal("API_URL", apiUrl);
  assertLocal("DB_URL", dbUrl);

  // 3. Compose.
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined) env[k] = v;
  }
  for (const variable of UNSET_VARS) delete env[variable];
  for (const variable of BLANKED_VARS) env[variable] = "";

  env["SUPABASE_URL"] = apiUrl;
  env["VITE_SUPABASE_URL"] = apiUrl;
  env["SUPABASE_PUBLISHABLE_KEY"] = publishableKey;
  env["VITE_SUPABASE_PUBLISHABLE_KEY"] = publishableKey;
  env["SUPABASE_SERVICE_ROLE_KEY"] = serviceRoleKey;
  env["TEST_DATABASE_URL"] = dbUrl;

  return {
    env,
    summary: { apiHost: hostPortOf(apiUrl), dbHost: hostPortOf(dbUrl) },
  };
}

/** One line for the log. Contains hosts only. */
export function formatSummary(summary: LocalEnv["summary"]): string {
  return `[local-env] Supabase API ${summary.apiHost}, Postgres ${summary.dbHost} (DATABASE_URL and LOVABLE_DB_MIGRATION_URL unset, outbound webhooks blanked)`;
}

/** Runs `supabase status -o env` and returns its stdout. Throws when the stack is not running. */
export function readSupabaseStatus(): string {
  const res = spawnSync("supabase", ["status", "-o", "env"], {
    encoding: "utf8",
    env: process.env,
    windowsHide: true,
  });
  if (res.error) {
    throw new LocalEnvError(
      `could not run \`supabase status\`: ${res.error.message}. Is the Supabase CLI installed?`,
    );
  }
  if (res.status !== 0) {
    // stderr carries only service names and version notices, never keys.
    throw new LocalEnvError(
      `\`supabase status\` exited ${res.status}. Is the local stack running (supabase start)?\n${res.stderr}`,
    );
  }
  return res.stdout;
}

/**
 * Entry point for the scripts: reads the local stack, builds the guarded environment and logs the
 * hosts. On refusal it prints the reason (variable name and host, never a value) and exits 1.
 */
export function loadLocalEnv(options: { quiet?: boolean } = {}): LocalEnv {
  try {
    const status = parseStatusEnv(readSupabaseStatus());
    const local = buildLocalEnv(status, process.env);
    if (!options.quiet) console.log(formatSummary(local.summary));
    return local;
  } catch (err) {
    if (err instanceof LocalEnvError) {
      console.error(`[local-env] REFUSED: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}

/** The `bun` command line for a child script, always with --no-env-file. */
export function bunArgs(
  script: string,
  args: readonly string[] = [],
): string[] {
  return [...noEnvFileArgs, script, ...args];
}
