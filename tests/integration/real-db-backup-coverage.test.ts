/**
 * Audit N10: the backup and restore tools keep their own hand-written table lists, which stopped at
 * migration 0046. Tax declarations, year-to-date tax, salary history, payouts and the general
 * ledger were absent from every backup, and a restore would have brought the company back without
 * them. Every table in `public` must be backed up and restorable, so a migration that adds a table
 * cannot ship without updating the lists.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); read-only.
 */
import { describe, expect, test } from "bun:test";
import { ALL_DATABASE_TABLES } from "../../scripts/backup-db";
import {
  DEFERRED_RESTORE_COLUMNS,
  RESTORE_TABLE_ORDER,
} from "../../scripts/restore-db";
import { asRole, testDbUrl } from "../fixtures/real-db";

/** Tables deliberately left out of backups. Add here only with a reason. */
const NOT_BACKED_UP: Record<string, string> = {};

describe.skipIf(!testDbUrl)(
  "real Postgres: backup and restore cover every table",
  () => {
    const publicTables = () =>
      asRole(
        "owner",
        (tx) => tx`
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
      ).then((rows) => rows.map((r: any) => r.relname as string));

    test("the scan sees the schema (it is not vacuous)", async () => {
      expect((await publicTables()).length).toBeGreaterThan(30);
    });

    test("every public table is in the backup list", async () => {
      const backed = new Set<string>(ALL_DATABASE_TABLES);
      const missing = (await publicTables()).filter(
        (t) => !backed.has(t) && !(t in NOT_BACKED_UP),
      );
      expect(missing).toEqual([]);
    });

    test("every public table is in the restore order", async () => {
      const restored = new Set<string>(RESTORE_TABLE_ORDER);
      const missing = (await publicTables()).filter(
        (t) => !restored.has(t) && !(t in NOT_BACKED_UP),
      );
      expect(missing).toEqual([]);
    });

    test("the two lists agree, and name no table that does not exist", async () => {
      const tables = new Set(await publicTables());
      const backed = new Set<string>(ALL_DATABASE_TABLES);
      const restored = new Set<string>(RESTORE_TABLE_ORDER);
      expect([...backed].filter((t) => !restored.has(t))).toEqual([]);
      expect([...restored].filter((t) => !backed.has(t))).toEqual([]);
      expect([...backed].filter((t) => !tables.has(t))).toEqual([]);
    });

    test("restore order puts every table after the tables it references (deferred columns aside)", async () => {
      const fks = await asRole(
        "owner",
        (tx) => tx`
        SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent, a.attname AS col
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
      );
      const at = (t: string) =>
        (RESTORE_TABLE_ORDER as readonly string[]).indexOf(t);
      const strip = (name: unknown) => String(name).replace(/^public\./, "");
      const violations = fks
        .map((r: any) => ({
          child: strip(r.child),
          parent: strip(r.parent),
          col: r.col as string,
        }))
        // Self-references and the deliberately deferred columns are written in a second pass.
        .filter((r: any) => r.child !== r.parent)
        .filter((r: any) => !DEFERRED_RESTORE_COLUMNS[r.child]?.includes(r.col))
        .filter((r: any) => at(r.child) !== -1 && at(r.parent) !== -1)
        .filter((r: any) => at(r.parent) > at(r.child))
        .map((r: any) => `${r.child}.${r.col} is restored before ${r.parent}`);
      expect(violations).toEqual([]);
    });

    test("every deferred column is a real foreign key, so the list cannot rot", async () => {
      const fks = await asRole(
        "owner",
        (tx) => tx`
        SELECT c.conrelid::regclass::text AS child, a.attname AS col
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
      );
      const actual = new Set(
        fks.map(
          (r: any) => `${String(r.child).replace(/^public\./, "")}.${r.col}`,
        ),
      );
      const declared = Object.entries(DEFERRED_RESTORE_COLUMNS).flatMap(
        ([t, cols]) => cols.map((c) => `${t}.${c}`),
      );
      expect(declared.filter((d) => !actual.has(d))).toEqual([]);
    });
  },
);
