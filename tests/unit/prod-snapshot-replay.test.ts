import { describe, it, expect } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  APPLIED_BY_HAND_IN_PRODUCTION,
  SNAPSHOT_APPLIED_PREFIX,
  SNAPSHOT_PATH,
  appliedFilesFromLedger,
  compareMigrationFiles,
  listMigrationFiles,
  parseSnapshotApplied,
  pendingMigrations,
  stripPsqlMetaCommands,
} from "../../scripts/e2e/migrations";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

describe("production snapshot header", () => {
  it("reads the applied list from the -- applied: lines only", () => {
    const sql = [
      "-- Production schema snapshot",
      `${SNAPSHOT_APPLIED_PREFIX}0001_a.sql`,
      `${SNAPSHOT_APPLIED_PREFIX}0002_b.sql`,
      "CREATE TABLE public.x (id int);",
      "-- applied: not-a-migration-line-with-no-prefix-match",
    ].join("\n");
    expect(parseSnapshotApplied(sql)).toEqual([
      "0001_a.sql",
      "0002_b.sql",
      "not-a-migration-line-with-no-prefix-match",
    ]);
  });

  it("returns an empty list when the header has none", () => {
    expect(parseSnapshotApplied("CREATE TABLE public.x (id int);")).toEqual([]);
  });
});

describe("stripPsqlMetaCommands", () => {
  it("drops \\restrict and \\unrestrict lines and keeps everything else", () => {
    const dump =
      "\\restrict abc123\nCREATE TABLE public.x (id int);\n\\unrestrict abc123\n";
    expect(stripPsqlMetaCommands(dump)).toBe(
      "CREATE TABLE public.x (id int);\n",
    );
  });

  it("drops CREATE SCHEMA public, which fails on a database where public already exists", () => {
    const dump = "CREATE SCHEMA public;\nCREATE TABLE public.x (id int);\n";
    expect(stripPsqlMetaCommands(dump)).toBe(
      "CREATE TABLE public.x (id int);\n",
    );
  });
});

describe("appliedFilesFromLedger", () => {
  const files = [
    { name: "0001_a.sql", content: "SELECT 1;\n" },
    { name: "0002_b.sql", content: "SELECT 2;\r\n" },
    { name: "0003_c.sql", content: "SELECT 3;\n" },
  ];

  it("matches a file by its exact hash", () => {
    expect(
      appliedFilesFromLedger(files, new Set([sha("SELECT 1;\n")])),
    ).toEqual(["0001_a.sql"]);
  });

  it("matches a CRLF checkout of an LF-recorded file", () => {
    // Production recorded the LF form of 0002; the repo copy has CRLF.
    expect(
      appliedFilesFromLedger(files, new Set([sha("SELECT 2;\n")])),
    ).toEqual(["0002_b.sql"]);
  });

  it("ignores files that production never recorded", () => {
    expect(
      appliedFilesFromLedger(files, new Set([sha("something else")])),
    ).toEqual([]);
  });
});

describe("replay on top of the production snapshot", () => {
  it("runs only 0147-0153 against the snapshot taken 2026-12-15", () => {
    const snapshot = readFileSync(SNAPSHOT_PATH, "utf8");
    const pending = pendingMigrations(listMigrationFiles(), [
      ...parseSnapshotApplied(snapshot),
      ...APPLIED_BY_HAND_IN_PRODUCTION,
    ]);
    expect(pending).toEqual([
      "0147_hr_payslip_storage_write_removed.sql",
      "0148_payslip_pdf_link_guard.sql",
      "0149_leave_slot_overlap.sql",
      "0150_read_policies_scoped_idempotent.sql",
      "0151_access_check_indexes.sql",
      "0152_leave_transition_balance_floor.sql",
      "0153_payslip_path_and_holiday_read_scope.sql",
    ]);
  });
});

describe("pendingMigrations order", () => {
  it("keeps the two 0074 files in dependency order, not alphabetical order", () => {
    const pending = pendingMigrations(
      [
        "0074_employee_documents_asset_register.sql",
        "0074_hr_policies_on_permissions.sql",
        "0075_x.sql",
      ],
      [],
    );
    expect(pending).toEqual([
      "0074_hr_policies_on_permissions.sql",
      "0074_employee_documents_asset_register.sql",
      "0075_x.sql",
    ]);
    expect(compareMigrationFiles(pending[0]!, pending[1]!)).toBeLessThan(0);
  });
});
