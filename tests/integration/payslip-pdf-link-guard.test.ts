/**
 * Migrations 0147 and 0148: HR cannot write payslip PDFs in storage, and a published payslip
 * accepts its PDF path only on its own.
 *
 * Covers: the three HR write policies on storage.objects are gone; on a published run, a payslip
 * cannot take a PDF path together with an amount change; the PDF path alone is accepted (the
 * publish step); a PDF path that is already set cannot be replaced; amounts cannot change.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** Publish the fixture run while triggers are off, so the attempt under test runs on a published run. */
const publishedRun =
  (pdfUrl: string | null = null) =>
  async (tx: postgres.TransactionSql, f: Fixture) => {
    await tx`
      UPDATE public.payroll_runs
         SET status = 'published', finalized_at = now(), published_at = now()
       WHERE id = ${f.payrollRunId}`;
    if (pdfUrl !== null) {
      await tx`UPDATE public.payslips SET pdf_url = ${pdfUrl} WHERE id = ${f.payslipId}`;
    }
  };

const REFUSED = /Cannot modify payslips belonging to a published payroll run/;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: payslip PDF storage and link guard (0147, 0148)",
  () => {
    test("no HR write, update or delete policy remains on the payslips bucket", async () => {
      const left = await asRole(
        "owner",
        async (tx) => {
          const rows = await tx`
            SELECT policyname FROM pg_policies
             WHERE schemaname = 'storage' AND tablename = 'objects'
               AND policyname IN (
                 'payslips writable by hr admin',
                 'payslips updatable by hr admin',
                 'payslips deletable by hr admin')`;
          return rows.map((r: { policyname: string }) => r.policyname);
        },
        { persona: "hr_admin" },
      );
      expect(left).toEqual([]);
    });

    test("a published payslip refuses a PDF path that comes with an amount change", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`
              UPDATE public.payslips
                 SET pdf_url = 'teammate/run.pdf', net_pay = 999999
               WHERE id = ${f.payslipId}`;
          },
          { persona: "hr_admin", extraSeed: publishedRun() },
        ),
      ).rejects.toThrow(REFUSED);
    });

    test("a published payslip refuses an amount change while it has no PDF path", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payslips SET net_pay = 999999 WHERE id = ${f.payslipId}`;
          },
          { persona: "hr_admin", extraSeed: publishedRun() },
        ),
      ).rejects.toThrow(REFUSED);
    });

    test("a published payslip accepts its PDF path on its own (the publish step)", async () => {
      const pdf = await asRole(
        "owner",
        async (tx, f) => {
          await tx`UPDATE public.payslips SET pdf_url = 'teammate/run.pdf' WHERE id = ${f.payslipId}`;
          const [row] =
            await tx`SELECT pdf_url FROM public.payslips WHERE id = ${f.payslipId}`;
          return row.pdf_url as string;
        },
        { persona: "hr_admin", extraSeed: publishedRun() },
      );
      expect(pdf).toBe("teammate/run.pdf");
    });

    test("a published payslip's PDF path cannot be replaced once set", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payslips SET pdf_url = 'teammate/other.pdf' WHERE id = ${f.payslipId}`;
          },
          { persona: "hr_admin", extraSeed: publishedRun("teammate/run.pdf") },
        ),
      ).rejects.toThrow(REFUSED);
    });
  },
);
