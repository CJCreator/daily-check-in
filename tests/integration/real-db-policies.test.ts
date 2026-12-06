/**
 * Access-control tests that do NOT use the in-memory stand-in.
 *
 *  1. Always runs: reads the real migration SQL and the browser data layer, so a policy that
 *     re-opens team structure or tax identifiers to every signed-in user fails the build.
 *  2. Runs when TEST_DATABASE_URL points at a Postgres with all migrations applied: seeds its
 *     own rolled-back fixtures, then executes real queries as a plain employee (role
 *     `authenticated`, RLS on) and checks what comes back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const migrationsDir = join(root, "drizzle", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
  .map((f) => ({ file: f, sql: readFileSync(join(migrationsDir, f), "utf8") }));

/** Every `CREATE POLICY ... ON public.<table> FOR SELECT ... USING (true)` in order. */
function openSelectPolicies(table: string) {
  const re = new RegExp(
    `CREATE POLICY\\s+"([^"]+)"\\s+ON\\s+public\\.${table}\\s+FOR SELECT\\s+TO authenticated\\s+USING\\s*\\(\\s*true\\s*\\)`,
    "gi",
  );
  const found: { file: string; name: string; index: number }[] = [];
  migrations.forEach((m, index) => {
    for (const match of m.sql.matchAll(re))
      found.push({ file: m.file, name: match[1]!, index });
  });
  return found;
}

function dropped(name: string, table: string): number {
  return migrations.findIndex((m) =>
    new RegExp(
      `DROP POLICY IF EXISTS\\s+"${name}"\\s+ON\\s+public\\.${table}`,
      "i",
    ).test(m.sql),
  );
}

describe("migrations: sensitive tables are not open to every signed-in user", () => {
  for (const table of ["teams", "manager_teams"]) {
    test(`${table}: no USING (true) SELECT policy survives`, () => {
      for (const policy of openSelectPolicies(table)) {
        const droppedAt = migrations.findIndex(
          (m, i) =>
            i > policy.index &&
            new RegExp(
              `DROP POLICY IF EXISTS\\s+"${policy.name}"\\s+ON\\s+public\\.${table}`,
              "i",
            ).test(m.sql),
        );
        expect(
          droppedAt,
          `"${policy.name}" on ${table} (from ${policy.file}) is never dropped`,
        ).toBeGreaterThan(-1);
      }
      expect(
        dropped("teams readable by authenticated", "teams"),
      ).toBeGreaterThan(-1);
    });
  }

  test("browser role cannot select tax identifiers from company_profile", () => {
    const sql = migrations.map((m) => m.sql).join("\n");
    expect(sql).toMatch(
      /REVOKE SELECT ON public\.company_profile FROM authenticated/,
    );
    const grant =
      /GRANT SELECT \(([^)]*)\) ON public\.company_profile TO authenticated/i.exec(
        sql,
      );
    expect(grant).not.toBeNull();
    for (const col of ["gstin", "pan", "cin"]) {
      expect(grant![1]!.split(/[\s,]+/)).not.toContain(col);
    }
  });

  test("browser data layer never selects * from company_profile", () => {
    const data = readFileSync(join(root, "src", "lib", "data.ts"), "utf8");
    expect(data).not.toMatch(/from\("company_profile"\)\s*\.select\("\*"\)/);
  });
});

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "live database: plain employee visibility (TEST_DATABASE_URL)",
  () => {
    test("tax identifiers are refused", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx) => tx`SELECT gstin, pan, cin FROM public.company_profile`,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("only their own team is listed, and no other team's managers", async () => {
      const { teams, links } = await asRole("authenticated", async (tx) => ({
        teams: await tx`SELECT id FROM public.teams`,
        links: await tx`SELECT team_id FROM public.manager_teams`,
      }));
      // The fixture creates two teams; exactly one is the employee's own. Asserting the
      // count, not just membership, stops this passing vacuously when nothing is returned.
      expect(teams.length).toBe(1);
      expect(links.length).toBe(0);
    });

    test("their own team is the one that is listed", async () => {
      const { teams, own } = await asRole("authenticated", async (tx, f) => ({
        teams: await tx`SELECT id FROM public.teams`,
        own: f.teamId,
      }));
      expect(teams.map((t: { id: string }) => t.id)).toEqual([own]);
    });
  },
);

// Migration 0102 (DB-06, DB-33, DB-25). The static checks run without a database.
describe("migration 0102: F&F delete, holiday guard, payslips bucket", () => {
  const m0102 = migrations.find((m) => m.file.startsWith("0102_"));

  test("0102 exists under its reserved file name", () => {
    expect(m0102?.file).toBe(
      "0102_fnf_delete_holiday_guard_payslips_bucket.sql",
    );
  });

  test("F&F lock returns OLD on DELETE and pins search_path (DB-06)", () => {
    const sql = m0102!.sql;
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.check_fnf_settlement_lock\(\)[\s\S]*?SET search_path/,
    );
    expect(sql).toMatch(/IF TG_OP = 'DELETE' THEN\s+RETURN OLD;/);
    expect(sql).toMatch(/RETURN NEW;/);
  });

  test("holiday guard counts only finalized or published runs, returns NEW on UPDATE, pins search_path (DB-33)", () => {
    const sql = m0102!.sql;
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.check_company_holiday_payroll_lock\(\)[\s\S]*?SET search_path/,
    );
    expect(sql).toMatch(/status IN \('finalized', 'published'\)/);
    expect(sql).toMatch(/IF TG_OP = 'DELETE' THEN\s+RETURN OLD;/);
  });

  test("payslips bucket is created private and PDF-only (DB-25)", () => {
    const sql = m0102!.sql;
    expect(sql).toMatch(/INSERT INTO storage\.buckets[\s\S]*?'payslips'/);
    expect(sql).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
  });

  test("verify-production probes all three storage buckets (DB-25)", () => {
    const verify = readFileSync(
      join(root, "scripts", "archive", "verify-production.sql"),
      "utf8",
    );
    expect(verify).toMatch(
      /'branding'[\s\S]{0,200}'employee-documents'[\s\S]{0,200}'payslips'/,
    );
  });

  test("holiday guard trigger fires on every UPDATE, not only UPDATE OF date (REM-038 F1a)", () => {
    const sql = m0102!.sql;
    expect(sql).toMatch(
      /CREATE TRIGGER company_holidays_payroll_guard\s+BEFORE DELETE OR UPDATE ON public\.company_holidays\s+FOR EACH ROW/,
    );
    expect(sql).not.toMatch(/BEFORE DELETE OR UPDATE OF/);
  });

  test("holiday guard checks NEW.date as well as OLD.date against locked runs (REM-038 F1b)", () => {
    const body =
      /CREATE OR REPLACE FUNCTION public\.check_company_holiday_payroll_lock\(\)[\s\S]*?\$\$;/.exec(
        m0102!.sql,
      )?.[0] ?? "";
    expect(body).toMatch(/OLD\.date >= period_start/);
    expect(body).toMatch(/NEW\.date/);
    expect(body).toMatch(/status IN \('finalized', 'published'\)/);
    expect(body).toMatch(/IF TG_OP = 'DELETE' THEN\s+RETURN OLD;/);
    expect(body).toMatch(/RETURN NEW;/);
  });

  test("header records that ON CONFLICT DO NOTHING leaves an existing payslips bucket unchanged (REM-038 F3)", () => {
    const header = m0102!.sql.split("CREATE OR REPLACE FUNCTION")[0]!;
    expect(header).toMatch(/ON CONFLICT DO NOTHING/);
    expect(header).toMatch(/payslips bucket/);
    expect(header).toMatch(/unchanged/i);
    expect(header).toMatch(/scripts\/verify-production\.sql/);
  });

  test("verify-production asserts the payslips bucket config matches 0102 (REM-038 F2)", () => {
    const verify = readFileSync(
      join(root, "scripts", "archive", "verify-production.sql"),
      "utf8",
    );
    const row = /\('A32',[\s\S]*?\$q\$\)/.exec(verify)?.[0] ?? "";
    expect(row).not.toBe("");
    expect(row).toMatch(/'payslips'/);
    expect(row).toMatch(/public\s*=\s*false/);
    expect(row).toMatch(/file_size_limit\s*=\s*10485760/);
    expect(row).toMatch(
      /allowed_mime_types\s*=\s*array\['application\/pdf'\]::text\[\]/,
    );
    expect(row).toMatch(/'true'/);
  });
});

/**
 * REM-041: holiday writes reach company_holidays only through the server (saveCompanyHoliday and
 * deleteCompanyHoliday in holidays.functions.ts, which use the service role). The browser role has
 * no INSERT, UPDATE or DELETE on the table (0103), so those writes are refused. The guard tests
 * below run the same write the server makes, as the connection owner, which bypasses the grant
 * matrix the way the service role does. The 0102 triggers still run on that path, and they are
 * what these tests check.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "live database: holiday payroll guard (0102)",
  () => {
    const HOLIDAY_NAME = "Fixture Holiday";

    async function holidaySeed(tx: postgres.TransactionSql) {
      await tx`INSERT INTO public.company_holidays (date, name, year) VALUES ('2031-01-15', ${HOLIDAY_NAME}, 2031)`;
    }

    async function finalizeFixtureRun(
      tx: postgres.TransactionSql,
      f: { payrollRunId: string },
    ) {
      await tx`UPDATE public.payroll_runs SET status = 'finalized' WHERE id = ${f.payrollRunId}::uuid`;
    }

    test("the browser role cannot move a holiday (REM-041: writes go through saveCompanyHoliday)", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx`UPDATE public.company_holidays SET date = '2031-01-16' WHERE name = ${HOLIDAY_NAME}`;
          },
          { persona: "hr_admin", extraSeed: holidaySeed },
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("the browser role cannot delete a holiday (REM-041: writes go through deleteCompanyHoliday)", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx`DELETE FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          },
          { persona: "hr_admin", extraSeed: holidaySeed },
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("the browser role cannot insert a holiday (REM-041: writes go through saveCompanyHoliday)", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx`INSERT INTO public.company_holidays (date, name, year) VALUES ('2031-03-01', ${HOLIDAY_NAME}, 2031)`;
          },
          { persona: "hr_admin" },
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("HR's holiday move while only a draft run covers the date is stored (server path)", async () => {
      const moved = await asRole(
        "owner",
        async (tx) => {
          await tx`UPDATE public.company_holidays SET date = '2031-01-16' WHERE name = ${HOLIDAY_NAME}`;
          const [row] =
            await tx`SELECT date::text AS d FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          return row.d as string;
        },
        { persona: "hr_admin", extraSeed: holidaySeed },
      );
      expect(moved).toBe("2031-01-16");
    });

    test("a holiday covered by a finalized run cannot be moved (server path)", async () => {
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`UPDATE public.company_holidays SET date = '2031-01-16' WHERE name = ${HOLIDAY_NAME}`;
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await holidaySeed(tx);
              await finalizeFixtureRun(tx, f);
            },
          },
        ),
      ).rejects.toThrow(/Cannot delete or alter holiday/);
    });

    test("HR's holiday delete while only a draft run covers the date is stored (server path)", async () => {
      const remaining = await asRole(
        "owner",
        async (tx) => {
          await tx`DELETE FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          const [row] =
            await tx`SELECT count(*)::int AS n FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          return row.n as number;
        },
        { persona: "hr_admin", extraSeed: holidaySeed },
      );
      expect(remaining).toBe(0);
    });

    // REM-038. The fixture run covers 2031-01-01..2031-01-31; 2031-02-xx is outside it.
    async function holidayOn(tx: postgres.TransactionSql, date: string) {
      await tx`INSERT INTO public.company_holidays (date, name, year) VALUES (${date}, ${HOLIDAY_NAME}, 2031)`;
    }

    test("a holiday moved from an unlocked date into a finalized run's period is refused (REM-038 F1b)", async () => {
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`UPDATE public.company_holidays SET date = '2031-01-16' WHERE name = ${HOLIDAY_NAME}`;
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await holidayOn(tx, "2031-02-15");
              await finalizeFixtureRun(tx, f);
            },
          },
        ),
      ).rejects.toThrow(/Cannot delete or alter holiday/);
    });

    test("a holiday inside a finalized run cannot be moved out to an unlocked date (REM-038 F1b)", async () => {
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`UPDATE public.company_holidays SET date = '2031-02-20' WHERE name = ${HOLIDAY_NAME}`;
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await holidaySeed(tx);
              await finalizeFixtureRun(tx, f);
            },
          },
        ),
      ).rejects.toThrow(/Cannot delete or alter holiday/);
    });

    test("a location-only edit of a holiday covered by a finalized run is refused (REM-038 F1a)", async () => {
      let locationId = "";
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`UPDATE public.company_holidays SET location_id = ${locationId}::uuid WHERE name = ${HOLIDAY_NAME}`;
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await holidaySeed(tx);
              await finalizeFixtureRun(tx, f);
              const [loc] =
                await tx`SELECT id::text AS id FROM public.locations WHERE code = 'HO'`;
              locationId = loc.id as string;
            },
          },
        ),
      ).rejects.toThrow(/Cannot delete or alter holiday/);
    });

    test("a holiday covered by a finalized run cannot be deleted (REM-038 regression)", async () => {
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`DELETE FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await holidaySeed(tx);
              await finalizeFixtureRun(tx, f);
            },
          },
        ),
      ).rejects.toThrow(/Cannot delete or alter holiday/);
    });

    test("a location-only edit with no finalized run is stored (REM-038 F1a)", async () => {
      let locationId = "";
      const stored = await asRole(
        "owner",
        async (tx) => {
          await tx`UPDATE public.company_holidays SET location_id = ${locationId}::uuid WHERE name = ${HOLIDAY_NAME}`;
          const [row] =
            await tx`SELECT location_id::text AS loc FROM public.company_holidays WHERE name = ${HOLIDAY_NAME}`;
          return row.loc as string;
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx) => {
            await holidaySeed(tx);
            const [loc] =
              await tx`SELECT id::text AS id FROM public.locations WHERE code = 'HO'`;
            locationId = loc.id as string;
          },
        },
      );
      expect(stored).toBe(locationId);
    });
  },
);
