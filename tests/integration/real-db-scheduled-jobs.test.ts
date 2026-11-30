/**
 * Every cron route in the application must be reachable by a database schedule: a route with no
 * `cron_secrets` row can never authenticate the scheduler, and one with no `cron.job` entry never
 * fires. Both fail silently, which is how the work-session sweep and approval timeouts went
 * unobserved (audit R1, N8). Checks the real migrated database against the route files on disk.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL) with pg_cron installed; read-only.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

const routesDir = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "src",
  "routes",
  "api",
  "public",
  "cron",
);
const routes = readdirSync(routesDir)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => f.replace(/\.ts$/, ""));

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: scheduled jobs are wired up",
  () => {
    test("the scan sees the cron routes (it is not vacuous)", () => {
      expect(routes.length).toBeGreaterThanOrEqual(5);
    });

    for (const route of routes) {
      const secretName = route.replace(/-/g, "_");

      test(`${route}: a cron_secrets token exists for the database scheduler`, async () => {
        const rows = await asRole<Row[]>(
          "service_role",
          (tx) =>
            tx`SELECT 1 FROM public.cron_secrets WHERE name = ${secretName}`,
        );
        expect(rows.length).toBe(1);
      });

      test(`${route}: a pg_cron job calls it`, async () => {
        const rows = await asRole<Row[]>(
          "owner",
          (tx) =>
            tx`SELECT jobname FROM cron.job WHERE command LIKE ${`%/api/public/cron/${route}'%`}`,
        );
        expect(rows.length).toBeGreaterThanOrEqual(1);
      });
    }
  },
);
