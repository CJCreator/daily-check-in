/**
 * Employee documents (WP 6.3), against a real Postgres (TEST_DATABASE_URL) with migration 0090.
 * Every case seeds its own rows as the connection owner and rolls back.
 *
 * Matrix: an employee reads only their own, non-archived documents; HR (documents.manage, org)
 * reads all, archived included; nobody else; nobody writes through the browser roles; anon sees
 * nothing. The private bucket's storage policy gives the same answers as the table.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** The transaction handle the fixture passes to each callback (postgres.js). */
type Tx = postgres.Sql;

/** The rows seedDocs plants, as the read and write tests use them. */
type SeededIds = Awaited<ReturnType<typeof seedDocs>>;

const BUCKET = "employee-documents";

/** postgres.js queries are lazy thenables; run them so a rejection is a real promise. */
const run = async (q: PromiseLike<unknown>) => {
  await q;
};

async function seedDocs(tx: Tx, f: Fixture) {
  // The bare test-database shim grants the browser roles nothing on storage.objects; Supabase's
  // Storage service does. Mirror that here (rolled back with everything else).
  await tx`GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated`;
  // Real employees hold an 'employee' role row (the sign-up trigger adds it); the plain fixture
  // holds none, so give it one unless the persona already has a role.
  await tx`INSERT INTO public.user_roles (user_id, role)
           SELECT ${f.userId}, 'employee'
           WHERE NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = ${f.userId})`;
  const [{ id: typeId }] =
    await tx`SELECT id FROM public.document_types WHERE key = 'id_proof'`;
  const add = async (employeeId: string, name: string, archived = false) => {
    const path = `${employeeId}/${crypto.randomUUID()}-${name}`;
    const [row] = await tx`
      INSERT INTO public.employee_documents
        (employee_id, type_id, title, file_name, storage_path, content_type, size_bytes,
         archived_at)
      VALUES (${employeeId}, ${typeId}, ${name}, ${name}, ${path}, 'application/pdf', 1200,
              ${archived ? new Date().toISOString() : null})
      RETURNING id`;
    await tx`INSERT INTO storage.objects (bucket_id, name) VALUES (${BUCKET}, ${path})`;
    return { id: row.id as string, path };
  };
  const own = await add(f.employeeId, "own.pdf");
  const ownArchived = await add(f.employeeId, "own-old.pdf", true);
  const colleague = await add(f.colleagueEmployeeId, "colleague.pdf");
  return { own, ownArchived, colleague, typeId };
}

const seedWithRole =
  (_persona: string, keep: (ids: SeededIds) => void) =>
  async (tx: Tx, f: Fixture) => {
    keep(await seedDocs(tx, f));
  };

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: employee documents",
  () => {
    test("the seed has the ten document types (nine plus receipt from 0096) and contract requires an expiry", async () => {
      const rows = await asRole<{ key: string; requires_expiry: boolean }[]>(
        "owner",
        (tx) =>
          tx`SELECT key, requires_expiry FROM public.document_types ORDER BY sort_order`,
      );
      expect(rows.map((r) => r.key)).toEqual([
        "id_proof",
        "address_proof",
        "education_certificate",
        "experience_certificate",
        "offer_letter",
        "appointment_letter",
        "relieving_letter",
        "contract",
        "other",
        "receipt",
      ]);
      expect(rows.filter((r) => r.requires_expiry).map((r) => r.key)).toEqual([
        "contract",
      ]);
    });

    describe("reads", () => {
      test("an employee sees their own current documents and nobody else's", async () => {
        let ids!: SeededIds;
        const rows = await asRole(
          "authenticated",
          async (tx) =>
            tx`SELECT id, employee_id FROM public.employee_documents`,
          {
            extraSeed: async (tx, f) => {
              ids = await seedDocs(tx, f);
            },
          },
        );
        expect(rows.map((r: { id: string }) => r.id)).toEqual([ids.own.id]);
      });

      test("an employee cannot read a colleague's document by id, nor an archived one of their own", async () => {
        let ids!: SeededIds;
        const rows = await asRole(
          "authenticated",
          async (tx) =>
            tx`SELECT id FROM public.employee_documents WHERE id IN (${ids.colleague.id}, ${ids.ownArchived.id})`,
          {
            extraSeed: async (tx, f) => {
              ids = await seedDocs(tx, f);
            },
          },
        );
        expect(rows).toEqual([]);
      });

      test("HR sees every document, archived included", async () => {
        let ids!: SeededIds;
        const rows = await asRole(
          "authenticated",
          async (tx) =>
            tx`SELECT id FROM public.employee_documents WHERE id IN (${ids.own.id}, ${ids.ownArchived.id}, ${ids.colleague.id})`,
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              ids = await seedDocs(tx, f);
            },
          },
        );
        expect(rows.length).toBe(3);
      });

      for (const persona of ["team_lead", "manager"] as const) {
        test(`a ${persona} sees only their own documents, not their team's`, async () => {
          let ids!: SeededIds;
          const rows = await asRole(
            "authenticated",
            async (tx) => {
              // The teammate shares the persona's team; their document must stay hidden.
              return tx`SELECT id FROM public.employee_documents`;
            },
            {
              persona,
              extraSeed: async (tx, f) => {
                ids = await seedDocs(tx, f);
                const [{ id: typeId }] =
                  await tx`SELECT id FROM public.document_types WHERE key = 'other'`;
                await tx`
                INSERT INTO public.employee_documents
                  (employee_id, type_id, title, file_name, storage_path, content_type, size_bytes)
                VALUES (${f.teammateEmployeeId}, ${typeId}, 't', 't.pdf',
                        ${`${f.teammateEmployeeId}/${crypto.randomUUID()}-t.pdf`}, 'application/pdf', 10)`;
              },
            },
          );
          expect(rows.map((r: { id: string }) => r.id)).toEqual([ids.own.id]);
        });
      }

      test("anon reads nothing", async () => {
        await expect(
          asRole("anon", (tx) => tx`SELECT id FROM public.employee_documents`),
        ).rejects.toThrow(/permission denied/i);
      });

      test("document types are readable by a signed-in employee", async () => {
        const rows = await asRole<{ key: string }[]>(
          "authenticated",
          (tx) => tx`SELECT key FROM public.document_types`,
        );
        expect(rows.length).toBe(10);
      });

      test("expiry reminder records are invisible to employees and HR (service role only)", async () => {
        for (const persona of ["employee", "hr_admin"] as const) {
          await expect(
            asRole(
              "authenticated",
              (tx) => tx`SELECT * FROM public.document_expiry_notices`,
              { persona },
            ),
          ).rejects.toThrow(/permission denied/i);
        }
      });
    });

    describe("writes are server-only", () => {
      for (const persona of ["employee", "hr_admin"] as const) {
        const denied = (
          write: (tx: Tx, f: Fixture, ids: SeededIds) => PromiseLike<unknown>,
        ) => {
          let ids!: SeededIds;
          return expect(
            asRole("authenticated", (tx, f) => run(write(tx, f, ids)), {
              persona,
              extraSeed: seedWithRole(persona, (v) => {
                ids = v;
              }),
            }),
          ).rejects.toThrow(/permission denied/i);
        };

        test(`${persona} cannot insert directly`, () =>
          denied(
            (tx, f, ids) =>
              tx`INSERT INTO public.employee_documents
                 (employee_id, type_id, title, file_name, storage_path, content_type, size_bytes)
               VALUES (${f.employeeId}, ${ids.typeId}, 'x', 'x.pdf',
                       ${`${f.employeeId}/${crypto.randomUUID()}-x.pdf`}, 'application/pdf', 10)`,
          ));
        test(`${persona} cannot update directly`, () =>
          denied(
            (tx, _f, ids) =>
              tx`UPDATE public.employee_documents SET title = 'changed' WHERE id = ${ids.own.id}`,
          ));
        test(`${persona} cannot delete directly`, () =>
          denied(
            (tx, _f, ids) =>
              tx`DELETE FROM public.employee_documents WHERE id = ${ids.own.id}`,
          ));
      }

      test("anon cannot write either", async () => {
        await expect(
          asRole("anon", (tx) => tx`DELETE FROM public.employee_documents`),
        ).rejects.toThrow(/permission denied/i);
      });
    });

    describe("rules held in the table", () => {
      const base = (
        tx: Tx,
        f: Fixture,
        key: string,
        extra: Record<string, unknown>,
      ) => {
        const row = {
          employee_id: f.employeeId,
          title: "Doc",
          file_name: "doc.pdf",
          storage_path: `${f.employeeId}/${crypto.randomUUID()}-doc.pdf`,
          content_type: "application/pdf",
          size_bytes: 100,
          issued_on: null,
          expires_on: null,
          ...extra,
        };
        return tx`
        INSERT INTO public.employee_documents
          (employee_id, type_id, title, file_name, storage_path, content_type, size_bytes, issued_on, expires_on)
        SELECT ${row.employee_id}, id, ${row.title}, ${row.file_name}, ${row.storage_path},
               ${row.content_type}, ${row.size_bytes}, ${row.issued_on}, ${row.expires_on}
        FROM public.document_types WHERE key = ${key}`;
      };

      const refused = async (
        key: string,
        extra: Record<string, unknown>,
        message: RegExp,
      ) => {
        await expect(
          asRole("service_role", async (tx, f) => {
            await base(tx, f, key, extra);
          }),
        ).rejects.toThrow(message);
      };

      test("a contract needs an expiry date", () =>
        refused("contract", {}, /requires an expiry date/i));
      test("a file over 10 MB is refused", () =>
        refused("other", { size_bytes: 10485761 }, /employee_documents_size/));
      test("a content type outside the allow-list is refused", () =>
        refused(
          "other",
          { content_type: "text/html" },
          /employee_documents_content_type/,
        ));
      test("expiry cannot precede issue", () =>
        refused(
          "other",
          { issued_on: "2026-05-01", expires_on: "2026-04-01" },
          /employee_documents_dates/,
        ));
      test("the path must start with the employee's id", () =>
        refused(
          "other",
          {
            storage_path: `${crypto.randomUUID()}/${crypto.randomUUID()}-doc.pdf`,
          },
          /employee_documents_path_layout/,
        ));

      const asService = <T>(
        fn: (tx: Tx, f: Fixture, ids: SeededIds) => Promise<T>,
      ): Promise<T> => {
        let ids!: SeededIds;
        return asRole("service_role", (tx, f) => fn(tx, f, ids), {
          extraSeed: async (tx, f) => {
            ids = await seedDocs(tx, f);
          },
        });
      };

      test("owner cannot change after insert", async () => {
        await expect(
          asService((tx, f, ids) =>
            run(
              tx`UPDATE public.employee_documents SET employee_id = ${f.colleagueEmployeeId} WHERE id = ${ids.own.id}`,
            ),
          ),
        ).rejects.toThrow(/cannot change/i);
      });

      test("the stored file cannot change after insert", async () => {
        await expect(
          asService((tx, _f, ids) =>
            run(
              tx`UPDATE public.employee_documents SET storage_path = storage_path || 'x' WHERE id = ${ids.own.id}`,
            ),
          ),
        ).rejects.toThrow(/cannot change/i);
      });

      test("title and dates can be corrected", async () => {
        const row = await asService(async (tx, _f, ids) => {
          await tx`UPDATE public.employee_documents SET title = 'Renamed', expires_on = '2030-01-01' WHERE id = ${ids.own.id}`;
          const [r] =
            await tx`SELECT title FROM public.employee_documents WHERE id = ${ids.own.id}`;
          return r;
        });
        expect(row.title).toBe("Renamed");
      });

      test("the same expiry window cannot be recorded twice for a document", async () => {
        await expect(
          asService(async (tx, _f, ids) => {
            await tx`INSERT INTO public.document_expiry_notices (document_id, window_days, expires_on) VALUES (${ids.own.id}, 30, '2030-01-01')`;
            await tx`INSERT INTO public.document_expiry_notices (document_id, window_days, expires_on) VALUES (${ids.own.id}, 30, '2030-01-01')`;
          }),
        ).rejects.toThrow(/duplicate key/i);
      });
    });

    describe("storage policy matches the table", () => {
      const visibleObjects = async (tx: Tx) =>
        tx<
          { name: string }[]
        >`SELECT name FROM storage.objects WHERE bucket_id = ${BUCKET}`;

      test("an employee sees only the file of their own current document", async () => {
        let ids!: SeededIds;
        const rows = await asRole<{ name: string }[]>(
          "authenticated",
          visibleObjects,
          {
            extraSeed: async (tx, f) => {
              ids = await seedDocs(tx, f);
            },
          },
        );
        expect(rows.map((r) => r.name)).toEqual([ids.own.path]);
      });

      test("HR sees every file in the bucket", async () => {
        let ids!: SeededIds;
        const rows = await asRole<{ name: string }[]>(
          "authenticated",
          visibleObjects,
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              ids = await seedDocs(tx, f);
            },
          },
        );
        expect(rows.map((r) => r.name).sort()).toEqual(
          [ids.own.path, ids.ownArchived.path, ids.colleague.path].sort(),
        );
      });

      test("a file with no matching row is visible to nobody", async () => {
        const orphan = `${crypto.randomUUID()}/${crypto.randomUUID()}-orphan.pdf`;
        for (const persona of ["employee", "hr_admin"] as const) {
          const rows = await asRole(
            "authenticated",
            (tx) =>
              tx`SELECT name FROM storage.objects WHERE bucket_id = ${BUCKET} AND name = ${orphan}`,
            {
              persona,
              extraSeed: async (tx) => {
                await tx`GRANT SELECT ON storage.objects TO authenticated`;
                await tx`INSERT INTO storage.objects (bucket_id, name) VALUES (${BUCKET}, ${orphan})`;
              },
            },
          );
          expect(rows).toEqual([]);
        }
      });

      for (const persona of ["employee", "hr_admin"] as const) {
        test(`${persona} cannot upload, overwrite or delete objects through the browser role`, async () => {
          await asRole(
            "authenticated",
            async (tx, f) => {
              const path = `${f.employeeId}/${crypto.randomUUID()}-x.pdf`;
              await tx`SAVEPOINT s`;
              let denied = false;
              try {
                await tx`INSERT INTO storage.objects (bucket_id, name) VALUES (${BUCKET}, ${path})`;
              } catch {
                denied = true;
              }
              await tx`ROLLBACK TO SAVEPOINT s`;
              expect(denied).toBe(true);
              // UPDATE and DELETE match no rows, because no policy lets the role see a row to change.
              const upd =
                await tx`UPDATE storage.objects SET name = name WHERE bucket_id = ${BUCKET} RETURNING name`;
              const del =
                await tx`DELETE FROM storage.objects WHERE bucket_id = ${BUCKET} RETURNING name`;
              expect(upd).toEqual([]);
              expect(del).toEqual([]);
            },
            {
              persona,
              extraSeed: async (tx, f) => {
                await seedDocs(tx, f);
              },
            },
          );
        });
      }

      test("the bucket is private with a size and type limit", async () => {
        const [b] = await asRole<
          {
            public: boolean;
            file_size_limit: number | string;
            allowed_mime_types: string[];
          }[]
        >(
          "owner",
          (tx) =>
            tx`SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = ${BUCKET}`,
        );
        expect(b.public).toBe(false);
        expect(Number(b.file_size_limit)).toBe(10485760);
        expect([...b.allowed_mime_types].sort()).toEqual([
          "application/pdf",
          "image/jpeg",
          "image/png",
        ]);
      });
    });
  },
);
