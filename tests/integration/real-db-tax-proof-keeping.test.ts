/**
 * Tax proofs are kept at least 8 years after the exit date, whatever period HR sets (0165), and
 * are removed afterwards only when HR asks. Invented people.
 */
import { describe, expect, test } from "bun:test";

import { TAX_PROOF_MIN_YEARS } from "../../src/features/retention/pii-retention";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** A former employee who left `years` and `days` before today, with one stored tax proof. */
const leaver = (hrYears: number, years: number, days = 0) => ({
  extraSeed: async (tx: any, f: Fixture) => {
    const id = f.colleagueEmployeeId;
    await tx`UPDATE public.pii_retention_settings SET retention_years = ${hrYears}`;
    await tx`UPDATE public.employees
             SET name = 'Ravi Invented', active = false,
                 offboarding_status = 'settled_and_archived',
                 exit_date = ((now() AT TIME ZONE 'Asia/Kolkata')::date
                   - make_interval(years => ${years}, days => ${days}))::date
             WHERE id = ${id}`;
    await tx`INSERT INTO public.employee_tax_declarations
               (employee_id, financial_year, landlord_pan, proof_documents)
             VALUES (${id}, '2019-20', 'PQRSX6789Z',
                     ${tx.json([{ fileName: "receipt.pdf", fileUrl: `${id}/tax-proof-1.pdf` }])})`;
    await tx`INSERT INTO storage.buckets (id, name)
             VALUES ('employee-documents', 'employee-documents') ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO storage.objects (bucket_id, name)
             VALUES ('employee-documents', ${`${id}/tax-proof-1.pdf`})`;
  },
});

async function look(tx: any, id: string) {
  const files =
    await tx`SELECT storage_path FROM public.pii_proof_files_to_remove(${id})`;
  const past =
    await tx`SELECT employee_id, files FROM public.pii_kept_proof_candidates()`;
  const [declaration] = await tx`
    SELECT landlord_pan, proof_documents FROM public.employee_tax_declarations
    WHERE employee_id = ${id}`;
  return {
    removable: files.length,
    listed: past.some((row: any) => row.employee_id === id),
    proofs: declaration.proof_documents.length,
    landlordPan: declaration.landlord_pan,
  };
}

/** Anonymises the leaver, then optionally changes things, and reports what is left. */
function anonymised(
  seed: ReturnType<typeof leaver>,
  then: (tx: any, id: string) => Promise<unknown> = async () => {},
) {
  return asRole(
    "service_role",
    async (tx, f) => {
      const id = f.colleagueEmployeeId;
      const files =
        await tx`SELECT storage_path FROM public.pii_proof_files_to_remove(${id})`;
      await tx`SELECT public.pii_anonymise_employee(${id}, ${f.userId})`;
      await then(tx, id);
      return { removedWithIt: files.length, ...(await look(tx, id)) };
    },
    seed,
  );
}

const kept = {
  removedWithIt: 0,
  removable: 0,
  listed: false,
  proofs: 1,
  landlordPan: null,
};

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: tax proofs are kept at least 8 years",
  () => {
    test("the database and the app agree on the figure", async () => {
      const [row] = await asRole<any[]>(
        "service_role",
        (tx) => tx`SELECT public.pii_tax_proof_min_years() AS years`,
      );
      expect(row.years).toBe(TAX_PROOF_MIN_YEARS);
    });

    test("left 4 years ago with HR's period at 3: proofs and their list are kept", async () => {
      expect(await anonymised(leaver(3, 4))).toEqual(kept);
    });

    test("left 7 years and 364 days ago: still kept", async () => {
      expect(await anonymised(leaver(3, 7, 364))).toEqual(kept);
    });

    test("left 8 years and 1 day ago: removed with the rest", async () => {
      expect(await anonymised(leaver(3, 8, 1))).toEqual({
        removedWithIt: 1,
        removable: 1,
        // This test leaves the file in place, so it is still shown to HR.
        listed: true,
        proofs: 0,
        landlordPan: null,
      });
    });

    test("an already anonymised person is listed once 8 years have passed", async () => {
      const after = await anonymised(
        leaver(3, 4),
        (tx, id) => tx`
        UPDATE public.employees SET exit_date = exit_date - make_interval(years => 4, days => 1)
        WHERE id = ${id}`,
      );
      expect(after).toEqual({ ...kept, removable: 1, listed: true });
    });

    test("a longer period set by HR is followed", async () => {
      const after = await anonymised(leaver(3, 4), async (tx, id) => {
        await tx`UPDATE public.pii_retention_settings SET retention_years = 10`;
        await tx`UPDATE public.employees SET exit_date = exit_date - make_interval(years => 5)
                 WHERE id = ${id}`;
      });
      expect(after).toEqual(kept);
    });

    test("without a leaving date the proofs are kept", async () => {
      const after = await anonymised(
        leaver(3, 4),
        (tx, id) =>
          tx`UPDATE public.employees SET exit_date = NULL WHERE id = ${id}`,
      );
      expect(after).toEqual(kept);
    });

    test("removing kept proofs clears the list and records who did it", async () => {
      const [row, audit, past] = await asRole<any[]>(
        "service_role",
        async (tx, f) => {
          const id = f.colleagueEmployeeId;
          await tx`SELECT public.pii_anonymise_employee(${id}, ${f.userId})`;
          await tx`UPDATE public.employees SET exit_date = exit_date - make_interval(years => 5)
                   WHERE id = ${id}`;
          // Stands in for the storage API, which the server uses to remove the file.
          await tx`RESET ROLE`;
          await tx`SELECT set_config('storage.allow_delete_query', 'true', true)`;
          await tx`DELETE FROM storage.objects WHERE name = ${`${id}/tax-proof-1.pdf`}`;
          await tx`SET LOCAL ROLE service_role`;
          await tx`SELECT public.pii_remove_kept_proofs(${id}, ${f.userId})`;
          const [declaration] = await tx`
            SELECT proof_documents FROM public.employee_tax_declarations WHERE employee_id = ${id}`;
          const [entry] = await tx`
            SELECT actor_user_id = ${f.userId} AS by_hr FROM public.audit_logs
            WHERE action = 'pii_remove_tax_proofs' AND entity_id = ${id}`;
          return [
            declaration,
            entry,
            await tx`SELECT * FROM public.pii_kept_proof_candidates()`,
          ];
        },
        leaver(3, 4),
      );
      expect(row.proof_documents).toEqual([]);
      expect(audit.by_hr).toBe(true);
      expect(past).toHaveLength(0);
    });

    test("kept proofs cannot be removed early", async () => {
      await expect(
        asRole(
          "service_role",
          async (tx, f) => {
            const id = f.colleagueEmployeeId;
            await tx`SELECT public.pii_anonymise_employee(${id}, ${f.userId})`;
            await tx`SELECT public.pii_remove_kept_proofs(${id}, ${f.userId})`;
          },
          leaver(3, 4),
        ),
      ).rejects.toThrow(/kept/);
    });

    test("only the server can use the list and the removal", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx) => tx`SELECT * FROM public.pii_kept_proof_candidates()`,
        ),
      ).rejects.toThrow(/permission denied/);
    });
  },
);
