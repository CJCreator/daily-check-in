/**
 * Payslip PDFs are written only by publishing, with the service role (0164). A signed-in user,
 * HR included, can read them and nothing else.
 */
import { describe, expect, test } from "bun:test";

import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const path = (f: Fixture) => `${f.teammateEmployeeId}/${f.payrollRunId}.pdf`;

const planted = {
  persona: "hr_admin" as const,
  extraSeed: async (tx: any, f: Fixture) => {
    await tx`GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated`;
    await tx`INSERT INTO storage.buckets (id, name) VALUES ('payslips', 'payslips') ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO storage.objects (bucket_id, name) VALUES ('payslips', ${path(f)})`;
  },
};

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: published payslip files",
  () => {
    test("HR can read a payslip file", async () => {
      const rows = await asRole(
        "authenticated",
        (tx, f) => tx`SELECT name FROM storage.objects WHERE name = ${path(f)}`,
        planted,
      );
      expect(rows).toHaveLength(1);
    });

    test("password-only HR cannot read it", async () => {
      const rows = await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: f.userId, role: "authenticated", aal: "aal1" })}, true)`;
          return tx`SELECT name FROM storage.objects WHERE name = ${path(f)}`;
        },
        planted,
      );
      expect(rows).toHaveLength(0);
    });

    test("HR cannot add a payslip file", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) =>
            tx`INSERT INTO storage.objects (bucket_id, name) VALUES ('payslips', ${`${path(f)}.forged`})`,
          planted,
        ),
      ).rejects.toThrow(/row-level security/i);
    });

    for (const verb of ["overwrite", "delete"] as const) {
      test(`HR cannot ${verb} a published payslip file`, async () => {
        const rows = await asRole(
          "authenticated",
          (tx, f) =>
            verb === "overwrite"
              ? tx`UPDATE storage.objects SET metadata = '{"forged":true}' WHERE name = ${path(f)} RETURNING id`
              : tx`DELETE FROM storage.objects WHERE name = ${path(f)} RETURNING id`,
          planted,
        );
        expect(rows).toHaveLength(0);
      });
    }
  },
);
