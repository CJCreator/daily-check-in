/**
 * Anonymisation leaves no identity behind in tax declarations or audit details (0165), and keeps
 * the figures and the audit trail itself.
 */
import { describe, expect, test } from "bun:test";

import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const NAME = "Meera Departed";
const EMAIL = "meera.departed@example.test";
const PAN = "ABCDE1234F";
const LANDLORD = "PQRSX6789Z";

const former = {
  extraSeed: async (tx: any, f: Fixture) => {
    const id = f.colleagueEmployeeId;
    await tx`UPDATE public.employees
             SET name = ${NAME}, email = ${EMAIL}, pan = NULL, active = false,
                 offboarding_status = 'settled_and_archived', exit_date = '2010-01-31'
             WHERE id = ${id}`;
    await tx`INSERT INTO public.employee_tax_declarations
               (employee_id, financial_year, annual_rent_paid, landlord_pan, proof_documents)
             VALUES (${id}, '2009-10', 120000, ${LANDLORD},
                     ${tx.json([{ name: "rent-receipt.pdf", path: `${id}/tax-proof-1.pdf` }])})`;
    await tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, ip_address)
             VALUES
             (gen_random_uuid(), 'employee_updated', 'employees', ${id},
              ${tx.json({ before: { name: NAME, email: EMAIL, pan: PAN }, after: { base_salary: 5000 } })}, '10.0.0.1'),
             (gen_random_uuid(), 'bulk_note', 'batches', 'batch-1',
              ${tx.json({ employeeIds: [id], summary: `Invited ${EMAIL}`, count: 2 })}, NULL),
             (gen_random_uuid(), 'employee_updated', 'employees', ${f.employeeId},
              ${tx.json({ name: "Someone Else", reason: "typo" })}, NULL)`;
    await tx`INSERT INTO storage.buckets (id, name) VALUES ('employee-documents', 'employee-documents') ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO storage.objects (bucket_id, name) VALUES
             ('employee-documents', ${`${id}/tax-proof-1.pdf`}),
             ('employee-documents', ${`${id}/receipt-1.pdf`}),
             ('employee-documents', ${`${f.employeeId}/tax-proof-2.pdf`})`;
  },
};

// verification_note arrives in 0179, which may be applied before 0165, after it, or not yet.
const NOTE = `Rent receipt for ${NAME} is unsigned, sent to ${EMAIL}`;

async function seedNotes(tx: any, f: Fixture) {
  await former.extraSeed(tx, f);
  await tx`ALTER TABLE public.employee_tax_declarations
             ADD COLUMN IF NOT EXISTS verification_note text`;
  await tx`UPDATE public.employee_tax_declarations SET verification_note = ${NOTE}
           WHERE employee_id = ${f.colleagueEmployeeId}`;
  await tx`INSERT INTO public.employee_tax_declarations
             (employee_id, financial_year, verification_note)
           VALUES (${f.employeeId}, '2009-10', 'Someone else''s note')`;
}

/** Label, entity type, entity id and details of one audit entry the app writes. */
type Shape = [
  string,
  string,
  (ownId: string) => string,
  (employeeId: string) => Record<string, string>,
];

async function anonymise(tx: any, f: Fixture) {
  await tx`SELECT public.pii_anonymise_employee(${f.colleagueEmployeeId}, ${f.userId})`;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: anonymising clears the remaining identity",
  () => {
    test("lists only this person's tax proof files for removal", async () => {
      const [rows, id] = await asRole(
        "service_role",
        async (tx, f) => [
          await tx`SELECT storage_path FROM public.pii_proof_files_to_remove(${f.colleagueEmployeeId})`,
          f.colleagueEmployeeId,
        ],
        former,
      );
      expect((rows as any[]).map((r) => r.storage_path)).toEqual([
        `${id}/tax-proof-1.pdf`,
      ]);
    });

    test("clears the landlord's PAN and proof references, keeping the amounts", async () => {
      const [row] = await asRole(
        "service_role",
        async (tx, f) => {
          await anonymise(tx, f);
          return tx`SELECT landlord_pan, proof_documents, annual_rent_paid
                    FROM public.employee_tax_declarations
                    WHERE employee_id = ${f.colleagueEmployeeId}`;
        },
        former,
      );
      expect(row.landlord_pan).toBeNull();
      expect(row.proof_documents).toEqual([]);
      expect(Number(row.annual_rent_paid)).toBe(120000);
    });

    test("clears HR's note on the tax proofs, and nobody else's", async () => {
      const rows = await asRole(
        "service_role",
        async (tx, f) => {
          await anonymise(tx, f);
          return tx`SELECT verification_note FROM public.employee_tax_declarations
                    WHERE financial_year = '2009-10'
                    ORDER BY verification_note NULLS FIRST`;
        },
        { extraSeed: seedNotes },
      );
      expect((rows as any[]).map((r) => r.verification_note)).toEqual([
        null,
        "Someone else's note",
      ]);
    });

    test("works where the note column does not exist yet", async () => {
      const rows = await asRole(
        "service_role",
        async (tx, f) => {
          await anonymise(tx, f);
          return tx`SELECT landlord_pan FROM public.employee_tax_declarations
                    WHERE employee_id = ${f.colleagueEmployeeId}`;
        },
        {
          extraSeed: async (tx, f) => {
            await former.extraSeed(tx, f);
            await tx`ALTER TABLE public.employee_tax_declarations
                       DROP COLUMN IF EXISTS verification_note`;
          },
        },
      );
      expect((rows as any[]).map((r) => r.landlord_pan)).toEqual([null]);
    });

    test("removes identity from audit details and keeps the entries", async () => {
      const rows = await asRole(
        "service_role",
        async (tx, f) => {
          await anonymise(tx, f);
          return tx`SELECT action, entity_id, metadata, ip_address FROM public.audit_logs
                    WHERE action IN ('employee_updated', 'bulk_note')`;
        },
        former,
      );
      const text = JSON.stringify(rows);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      for (const value of [NAME, EMAIL, PAN]) expect(text).not.toContain(value);
      expect(text).toContain("5000");
      expect(text).toContain("Someone Else");
      expect(text).toContain("typo");
    });

    const shapes: Shape[] = [
      [
        "a leave balance change (employee_id)",
        "leave_balance",
        (_id: string) => crypto.randomUUID(),
        (id: string) => ({ employee_id: id, reason: "Private matter" }),
      ],
      [
        "a settlement reason (linked only through the settlement)",
        "fnf_settlements",
        (id: string) => id,
        (_id: string) => ({ reason: "Private matter" }),
      ],
      [
        "a document title",
        "employee_documents",
        (_id: string) => crypto.randomUUID(),
        (id: string) => ({ employeeId: id, title: "Private matter" }),
      ],
    ];
    for (const [label, type, entity, metadata] of shapes) {
      test(`clears free text in ${label}`, async () => {
        const [row] = await asRole(
          "service_role",
          async (tx, f) => {
            await anonymise(tx, f);
            return tx`SELECT metadata FROM public.audit_logs WHERE action = 'shape'`;
          },
          {
            extraSeed: async (tx, f) => {
              await former.extraSeed(tx, f);
              const id = f.colleagueEmployeeId;
              let ownId = id;
              if (label.startsWith("a settlement")) {
                const [settlement] = await tx`
                INSERT INTO public.fnf_settlements
                  (employee_id, resignation_date, last_working_day, status)
                VALUES (${id}, '2009-12-31', '2010-01-31', 'draft') RETURNING id`;
                ownId = settlement.id;
              }
              await tx`INSERT INTO public.audit_logs
                       (actor_user_id, action, entity_type, entity_id, metadata)
                     VALUES (gen_random_uuid(), 'shape', ${type}, ${entity(ownId)},
                             ${tx.json(metadata(id))})`;
            },
          },
        );
        expect(JSON.stringify((row as any).metadata)).not.toContain(
          "Private matter",
        );
      });
    }

    test("audit rows still cannot be edited outside anonymisation", async () => {
      await expect(
        asRole(
          "service_role",
          async (tx, f) => {
            await tx`SELECT set_config('app.pii_anonymise_employee', ${f.colleagueEmployeeId}, true)`;
            await tx`UPDATE public.audit_logs SET metadata = '{}'::jsonb`;
          },
          former,
        ),
      ).rejects.toThrow(/append-only/);
    });
  },
);
