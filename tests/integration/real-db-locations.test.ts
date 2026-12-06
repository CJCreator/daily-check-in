/**
 * WP 6.8 / migration 0095: locations and holiday calendars per location.
 *
 * Covers: who can read and write locations, that browser roles cannot change employees.location_id,
 * the backfill (every employee has a location, the default office exists), the foreign keys, NOT NULL,
 * the deactivation rule (a location with active employees cannot be deactivated), and the holiday
 * uniqueness rules (one all-locations row and one row per location per date).
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** Run a statement that must fail, inside a savepoint so the transaction stays usable. */
async function failsWith(tx: Tx, fn: () => Promise<unknown>, pattern: RegExp) {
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

async function newLocation(tx: Tx, code: string, active = true) {
  const [row] = await tx`
    INSERT INTO public.locations (name, code, active)
    VALUES (${`Office ${code}`}, ${code}, ${active}) RETURNING id`;
  return row.id as string;
}

/** The postgres.js transaction handle the helpers run SQL through. */
type Tx = postgres.TransactionSql;

const HOLIDAY_DATE = "2099-03-03";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: locations (0095)",
  () => {
    describe("seed and backfill", () => {
      test("a default Head Office exists and no employee is without a location", async () => {
        const out = await asRole("service_role", async (tx) => ({
          ho: await tx`SELECT id, name, active FROM public.locations WHERE code = 'HO'`,
          orphans:
            await tx`SELECT count(*)::int AS n FROM public.employees WHERE location_id IS NULL`,
        }));
        expect(out.ho.length).toBe(1);
        expect(out.ho[0].name).toBe("Head Office");
        expect(out.ho[0].active).toBe(true);
        expect(out.orphans[0].n).toBe(0);
      });

      test("an employee inserted without a location lands in Head Office", async () => {
        const out = await asRole("service_role", async (tx, f) => {
          const [row] = await tx`
          SELECT l.code FROM public.employees e
          JOIN public.locations l ON l.id = e.location_id
          WHERE e.id = ${f.employeeId}::uuid`;
          return row.code as string;
        });
        expect(out).toBe("HO");
      });

      test("location_id is NOT NULL and a foreign key", async () => {
        await asRole("service_role", async (tx, f) => {
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.employees SET location_id = NULL WHERE id = ${f.employeeId}::uuid`,
            /null value|not-null/i,
          );
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.employees SET location_id = gen_random_uuid() WHERE id = ${f.employeeId}::uuid`,
            /foreign key/i,
          );
          await failsWith(
            tx,
            () =>
              tx`INSERT INTO public.company_holidays (date, name, year, location_id)
               VALUES (${HOLIDAY_DATE}, 'Ghost', 2099, gen_random_uuid())`,
            /foreign key/i,
          );
        });
      });

      test("a location that employees belong to cannot be deleted", async () => {
        await asRole("service_role", async (tx, f) => {
          const loc = await newLocation(tx, "DEL1");
          await tx`UPDATE public.employees SET location_id = ${loc}::uuid WHERE id = ${f.employeeId}::uuid`;
          await failsWith(
            tx,
            () => tx`DELETE FROM public.locations WHERE id = ${loc}::uuid`,
            /foreign key|violates/i,
          );
        });
      });

      test("code format and unique name and code are enforced", async () => {
        await asRole("service_role", async (tx) => {
          await newLocation(tx, "UNQ1");
          await failsWith(
            tx,
            () => newLocation(tx, "UNQ1"),
            /duplicate|unique/i,
          );
          await failsWith(
            tx,
            () =>
              tx`INSERT INTO public.locations (name, code) VALUES ('Bad', 'lower case')`,
            /check/i,
          );
          await failsWith(
            tx,
            () =>
              tx`INSERT INTO public.locations (name, code) VALUES ('office unq1', 'UNQ2')`,
            /duplicate|unique/i,
          );
        });
      });
    });

    describe("permission matrix", () => {
      test("every signed-in employee can read locations", async () => {
        for (const persona of ["employee", "manager", "hr_admin"] as const) {
          const rows = await asRole<Array<{ code: string }>>(
            "authenticated",
            (tx) => tx`SELECT code FROM public.locations WHERE code = 'HO'`,
            { persona },
          );
          expect(rows.length).toBe(1);
        }
      });

      test("anonymous users cannot read locations", async () => {
        await asRole("anon", async (tx) => {
          await failsWith(
            tx,
            () => tx`SELECT * FROM public.locations`,
            /permission denied/i,
          );
        });
      });

      test("no browser role, not even HR, can write locations", async () => {
        for (const persona of ["employee", "hr_admin"] as const) {
          await asRole(
            "authenticated",
            async (tx) => {
              await failsWith(
                tx,
                () =>
                  tx`INSERT INTO public.locations (name, code) VALUES ('X', 'X1')`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () => tx`UPDATE public.locations SET name = 'Renamed'`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () => tx`DELETE FROM public.locations`,
                /permission denied/i,
              );
            },
            { persona },
          );
        }
      });

      test("the service role (server functions) can write locations", async () => {
        await asRole("service_role", async (tx) => {
          const id = await newLocation(tx, "SRV1");
          await tx`UPDATE public.locations SET city = 'Pune' WHERE id = ${id}::uuid`;
          const [row] =
            await tx`SELECT city FROM public.locations WHERE id = ${id}::uuid`;
          expect(row.city).toBe("Pune");
        });
      });

      test("browser roles can read employees.location_id but never change it", async () => {
        for (const persona of ["employee", "hr_admin"] as const) {
          await asRole(
            "authenticated",
            async (tx, f) => {
              const [row] =
                await tx`SELECT location_id FROM public.employees WHERE id = ${f.employeeId}::uuid`;
              expect(row.location_id).toBeTruthy();
              await failsWith(
                tx,
                () =>
                  tx`UPDATE public.employees SET location_id = location_id WHERE id = ${f.employeeId}::uuid`,
                /permission denied/i,
              );
            },
            { persona },
          );
        }
      });

      test("signed-in users can read the location on a holiday row", async () => {
        const rows = await asRole<Array<{ location_id: string | null }>>(
          "authenticated",
          (tx) =>
            tx`SELECT location_id FROM public.company_holidays WHERE date = ${HOLIDAY_DATE}`,
          {
            persona: "employee",
            extraSeed: async (tx) => {
              await tx`INSERT INTO public.company_holidays (date, name, year)
                     VALUES (${HOLIDAY_DATE}, 'Everyone', 2099)`;
            },
          },
        );
        expect(rows.length).toBe(1);
        expect(rows[0].location_id).toBeNull();
      });
    });

    describe("deactivation rule", () => {
      test("a location with active employees cannot be deactivated", async () => {
        await asRole("service_role", async (tx, f) => {
          const loc = await newLocation(tx, "ACT1");
          await tx`UPDATE public.employees SET location_id = ${loc}::uuid WHERE id = ${f.employeeId}::uuid`;
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.locations SET active = false WHERE id = ${loc}::uuid`,
            /Cannot deactivate location/i,
          );
        });
      });

      test("it can be deactivated once its people have moved, or when they are inactive", async () => {
        await asRole("service_role", async (tx, f) => {
          const loc = await newLocation(tx, "ACT2");
          await tx`UPDATE public.employees SET location_id = ${loc}::uuid WHERE id = ${f.employeeId}::uuid`;
          // Inactive employees do not block.
          await tx`UPDATE public.employees SET active = false WHERE id = ${f.employeeId}::uuid`;
          await tx`UPDATE public.locations SET active = false WHERE id = ${loc}::uuid`;
          const [row] =
            await tx`SELECT active FROM public.locations WHERE id = ${loc}::uuid`;
          expect(row.active).toBe(false);
          // And it can be reactivated.
          await tx`UPDATE public.locations SET active = true WHERE id = ${loc}::uuid`;
        });
      });

      test("an empty location can be deactivated", async () => {
        await asRole("service_role", async (tx) => {
          const loc = await newLocation(tx, "ACT3");
          await tx`UPDATE public.locations SET active = false WHERE id = ${loc}::uuid`;
          const [row] =
            await tx`SELECT active FROM public.locations WHERE id = ${loc}::uuid`;
          expect(row.active).toBe(false);
        });
      });
    });

    describe("holiday uniqueness", () => {
      const holiday = (tx: Tx, loc: string | null, name = "H") =>
        tx`INSERT INTO public.company_holidays (date, name, year, location_id)
         VALUES (${HOLIDAY_DATE}, ${name}, 2099, ${loc}::uuid)`;

      test("only one all-locations holiday per date", async () => {
        await asRole("service_role", async (tx) => {
          await holiday(tx, null);
          await failsWith(tx, () => holiday(tx, null), /duplicate|unique/i);
        });
      });

      test("an all-locations row and a location row may share a date", async () => {
        await asRole("service_role", async (tx) => {
          const a = await newLocation(tx, "HOL1");
          await holiday(tx, null, "Everyone");
          await holiday(tx, a, "Only A");
          const rows = await tx`
          SELECT name FROM public.company_holidays WHERE date = ${HOLIDAY_DATE} ORDER BY name`;
          expect(rows.map((r: { name: string }) => r["name"])).toEqual([
            "Everyone",
            "Only A",
          ]);
        });
      });

      test("one row per location per date, different locations may share a date", async () => {
        await asRole("service_role", async (tx) => {
          const a = await newLocation(tx, "HOL2");
          const b = await newLocation(tx, "HOL3");
          await holiday(tx, a, "A");
          await holiday(tx, b, "B");
          await failsWith(
            tx,
            () => holiday(tx, a, "A again"),
            /duplicate|unique/i,
          );
        });
      });

      test("a location with holidays cannot be deleted", async () => {
        await asRole("service_role", async (tx) => {
          const a = await newLocation(tx, "HOL4");
          await holiday(tx, a);
          await failsWith(
            tx,
            () => tx`DELETE FROM public.locations WHERE id = ${a}::uuid`,
            /foreign key|violates/i,
          );
        });
      });

      test("an employee's holidays on a date are the all-locations rows plus their location's", async () => {
        await asRole("service_role", async (tx, f) => {
          const a = await newLocation(tx, "HOL5");
          const b = await newLocation(tx, "HOL6");
          await holiday(tx, null, "Everyone");
          await holiday(tx, a, "Only A");
          await holiday(tx, b, "Only B");
          await tx`UPDATE public.employees SET location_id = ${a}::uuid WHERE id = ${f.employeeId}::uuid`;
          const rows = await tx`
          SELECT h.name FROM public.company_holidays h
          JOIN public.employees e ON e.id = ${f.employeeId}::uuid
          WHERE h.date = ${HOLIDAY_DATE}
            AND (h.location_id IS NULL OR h.location_id = e.location_id)
          ORDER BY h.name`;
          expect(rows.map((r: { name: string }) => r["name"])).toEqual([
            "Everyone",
            "Only A",
          ]);
        });
      });
    });
  },
);
