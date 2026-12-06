/**
 * HR letters (WP 6.4), against a real Postgres (TEST_DATABASE_URL) with migration 0093.
 * Every case seeds its own rows as the connection owner and rolls back, except the concurrency
 * case, which needs real concurrent connections and cleans up after itself.
 *
 * Matrix: HR (letters.issue, org) reads templates and every issued letter; an employee reads only
 * their own issued letters and no templates; a colleague sees nothing of someone else's; anon sees
 * nothing; the browser roles cannot write; the service role (the server path) can; letter numbers
 * never repeat under concurrency; an experience or relieving letter needs an employee in offboarding.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const run = async (q: PromiseLike<unknown>) => {
  await q;
};

async function failsWith(
  tx: postgres.TransactionSql,
  fn: () => Promise<unknown>,
  pattern: RegExp,
) {
  let message = "";
  try {
    await tx.savepoint(async () => {
      await fn();
    });
  } catch (e) {
    message = (e as Error).message;
  }
  expect(message).toMatch(pattern);
}

let counter = 0;
const nextNumber = (prefix = "OFF") =>
  `${prefix}/2099/${String(++counter + Math.floor(Math.random() * 1e6)).padStart(7, "0")}`;

async function seedLetters(tx: postgres.TransactionSql, f: Fixture) {
  await tx`INSERT INTO public.user_roles (user_id, role)
           SELECT ${f.userId}, 'employee'
           WHERE NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = ${f.userId})`;
  const add = async (employeeId: string, key = "offer") => {
    const [row] = await tx`
      INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
      VALUES (${employeeId}, ${key}, ${nextNumber()})
      RETURNING id`;
    return row.id as string;
  };
  return {
    own: await add(f.employeeId),
    colleague: await add(f.colleagueEmployeeId),
  };
}

type LetterIds = Awaited<ReturnType<typeof seedLetters>>;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: HR letters (0093)",
  () => {
    test("the four default templates are seeded", async () => {
      const rows = await asRole<
        { key: string; enabled: boolean; body: string }[]
      >(
        "service_role",
        (tx) =>
          tx`SELECT key, enabled, body FROM public.letter_templates ORDER BY key`,
      );
      expect(rows.map((r) => r.key)).toEqual([
        "appointment",
        "experience",
        "offer",
        "relieving",
      ]);
      expect(
        rows.every((r) => r.enabled && r.body.includes("{{employee_name}}")),
      ).toBe(true);
    });

    describe("reads", () => {
      test("HR reads templates and every issued letter", async () => {
        let ids!: LetterIds;
        const out = await asRole(
          "authenticated",
          async (tx) => ({
            templates: await tx`SELECT key FROM public.letter_templates`,
            letters: await tx`SELECT id FROM public.issued_letters
                            WHERE id IN (${ids.own}, ${ids.colleague})`,
          }),
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              ids = await seedLetters(tx, f);
            },
          },
        );
        expect(out.templates.length).toBe(4);
        expect(out.letters.length).toBe(2);
      });

      test("an employee reads only their own letters, and no templates", async () => {
        let ids!: LetterIds;
        const out = await asRole(
          "authenticated",
          async (tx) => ({
            templates: await tx`SELECT key FROM public.letter_templates`,
            letters: await tx`SELECT id FROM public.issued_letters`,
          }),
          {
            extraSeed: async (tx, f) => {
              ids = await seedLetters(tx, f);
            },
          },
        );
        expect(out.templates).toEqual([]);
        expect(out.letters.map((r: { id: string }) => r.id)).toEqual([ids.own]);
      });

      test("a colleague cannot read someone else's letter by id", async () => {
        let ids!: LetterIds;
        const rows = await asRole(
          "authenticated",
          (tx) =>
            tx`SELECT id FROM public.issued_letters WHERE id = ${ids.colleague}`,
          {
            extraSeed: async (tx, f) => {
              ids = await seedLetters(tx, f);
            },
          },
        );
        expect(rows).toEqual([]);
      });

      for (const persona of ["team_lead", "manager"] as const) {
        test(`a ${persona} reads only their own letter, not their team's`, async () => {
          let ids!: LetterIds;
          const rows = await asRole<{ id: string }[]>(
            "authenticated",
            (tx) => tx`SELECT id FROM public.issued_letters`,
            {
              persona,
              extraSeed: async (tx, f) => {
                ids = await seedLetters(tx, f);
                await tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
                       VALUES (${f.teammateEmployeeId}, 'offer', ${nextNumber()})`;
              },
            },
          );
          expect(rows.map((r) => r.id)).toEqual([ids.own]);
        });
      }

      test("anon reads nothing", async () => {
        for (const table of ["issued_letters", "letter_templates"]) {
          await expect(
            asRole("anon", (tx) => tx.unsafe(`SELECT * FROM public.${table}`)),
          ).rejects.toThrow(/permission denied/i);
        }
      });

      test("the letter counters are invisible to employees and HR", async () => {
        for (const persona of ["employee", "hr_admin"] as const) {
          await expect(
            asRole(
              "authenticated",
              (tx) => tx`SELECT * FROM public.letter_counters`,
              {
                persona,
              },
            ),
          ).rejects.toThrow(/permission denied/i);
        }
      });
    });

    describe("writes are server-only", () => {
      for (const persona of ["employee", "hr_admin"] as const) {
        const denied = (
          write: (
            tx: postgres.TransactionSql,
            f: Fixture,
          ) => PromiseLike<unknown>,
        ) =>
          expect(
            asRole("authenticated", (tx, f) => run(write(tx, f)), { persona }),
          ).rejects.toThrow(/permission denied/i);

        test(`${persona} cannot insert an issued letter`, () =>
          denied(
            (tx, f) =>
              tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
               VALUES (${f.employeeId}, 'offer', ${nextNumber()})`,
          ));
        test(`${persona} cannot edit a template`, () =>
          denied(
            (tx) =>
              tx`UPDATE public.letter_templates SET body = 'x' WHERE key = 'offer'`,
          ));
        test(`${persona} cannot delete a template`, () =>
          denied((tx) => tx`DELETE FROM public.letter_templates`));
        test(`${persona} cannot take a letter number`, () =>
          denied((tx) => tx`SELECT public.next_letter_number('offer', 2099)`));
      }

      test("anon cannot take a letter number or write", async () => {
        await expect(
          asRole(
            "anon",
            (tx) => tx`SELECT public.next_letter_number('offer', 2099)`,
          ),
        ).rejects.toThrow(/permission denied/i);
        await expect(
          asRole("anon", (tx) => tx`DELETE FROM public.issued_letters`),
        ).rejects.toThrow(/permission denied/i);
      });

      test("the service role (the server path) can edit a template and issue a letter", async () => {
        const out = await asRole("service_role", async (tx, f) => {
          await tx`UPDATE public.letter_templates SET body = 'Dear {{employee_name}}', updated_at = now()
                 WHERE key = 'offer'`;
          await tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
                 VALUES (${f.employeeId}, 'offer', ${nextNumber()})`;
          return tx`SELECT body FROM public.letter_templates WHERE key = 'offer'`;
        });
        expect(out[0].body).toBe("Dear {{employee_name}}");
      });
    });

    describe("numbering", () => {
      test("numbers count up per type and per year", async () => {
        const out = await asRole("service_role", async (tx) => {
          const a1 =
            await tx`SELECT public.next_letter_number('offer', 2098) AS n`;
          const a2 =
            await tx`SELECT public.next_letter_number('offer', 2098) AS n`;
          const b1 =
            await tx`SELECT public.next_letter_number('relieving', 2098) AS n`;
          const c1 =
            await tx`SELECT public.next_letter_number('offer', 2097) AS n`;
          return [a1[0].n, a2[0].n, b1[0].n, c1[0].n];
        });
        expect(out).toEqual([1, 2, 1, 1]);
      });

      test("a letter number can be used only once", async () => {
        await asRole("service_role", async (tx, f) => {
          const number = nextNumber();
          await tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
                 VALUES (${f.employeeId}, 'offer', ${number})`;
          await failsWith(
            tx,
            () =>
              run(
                tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
                 VALUES (${f.employeeId}, 'offer', ${number})`,
              ),
            /unique|duplicate/i,
          );
        });
      });

      test("a malformed letter number is refused", async () => {
        await asRole("service_role", async (tx, f) => {
          await failsWith(
            tx,
            () =>
              run(
                tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
                 VALUES (${f.employeeId}, 'offer', 'letter-7')`,
              ),
            /issued_letters_number_format|check/i,
          );
        });
      });

      test("concurrent issues never receive the same number", async () => {
        const { default: postgres } = await import("postgres");
        const sql = postgres(testDbUrl!, { max: 8, onnotice: () => {} });
        const year = 2090;
        try {
          await sql`DELETE FROM public.letter_counters WHERE year = ${year}`;
          const results = await Promise.all(
            Array.from({ length: 24 }, () =>
              sql.begin(async (tx) => {
                await tx.unsafe("SET LOCAL ROLE service_role");
                const [{ n }] =
                  await tx`SELECT public.next_letter_number('appointment', ${year}) AS n`;
                return n as number;
              }),
            ),
          );
          expect(new Set(results).size).toBe(24);
          expect([...results].sort((a, b) => a - b)).toEqual(
            Array.from({ length: 24 }, (_, i) => i + 1),
          );
        } finally {
          await sql`DELETE FROM public.letter_counters WHERE year = ${year}`;
          await sql.end();
        }
      });
    });

    describe("rules held in the table", () => {
      const issue = (tx: postgres.TransactionSql, f: Fixture, key: string) =>
        run(
          tx`INSERT INTO public.issued_letters (employee_id, template_key, letter_number)
           VALUES (${f.employeeId}, ${key}, ${nextNumber()})`,
        );

      for (const key of ["experience", "relieving"]) {
        test(`a ${key} letter is refused for an active employee`, async () => {
          await asRole("service_role", async (tx, f) => {
            await failsWith(
              tx,
              () => issue(tx, f, key),
              /offboarding or has left/,
            );
          });
        });

        for (const status of [
          "notice_period",
          "clearance_pending",
          "settlement_drafted",
          "settled_and_archived",
        ]) {
          test(`a ${key} letter is allowed once the employee is ${status}`, async () => {
            await asRole("service_role", async (tx, f) => {
              await tx`UPDATE public.employees SET offboarding_status = ${status} WHERE id = ${f.employeeId}`;
              await issue(tx, f, key);
              const rows =
                await tx`SELECT 1 FROM public.issued_letters WHERE employee_id = ${f.employeeId}`;
              expect(rows.length).toBe(1);
            });
          });
        }
      }

      for (const key of ["offer", "appointment"]) {
        test(`a ${key} letter needs no offboarding status`, async () => {
          await asRole("service_role", async (tx, f) => {
            await issue(tx, f, key);
          });
        });
      }

      test("re-issuing keeps the earlier letter", async () => {
        await asRole("service_role", async (tx, f) => {
          await issue(tx, f, "offer");
          await issue(tx, f, "offer");
          const rows =
            await tx`SELECT letter_number FROM public.issued_letters WHERE employee_id = ${f.employeeId}`;
          expect(rows.length).toBe(2);
        });
      });

      test("a template key outside the four letter types is refused", async () => {
        await asRole("service_role", async (tx) => {
          await failsWith(
            tx,
            () =>
              run(
                tx`INSERT INTO public.letter_templates (key, label, body) VALUES ('warning', 'x', 'x')`,
              ),
            /letter_templates_key|check/i,
          );
        });
      });
    });
  },
);
