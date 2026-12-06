/**
 * WP 6.6 / migration 0091: asset register and the exit clearance it feeds.
 *
 * Covers: who can read assets and assignments (HR all, an employee only their own, a colleague
 * nothing of someone else's), that browser roles cannot write, the one-open-assignment rule, the
 * lost/retired rule, return and recovery side effects, and that an open asset blocks clearance
 * until it is returned or recorded as recovered (the amount reaching the F&F asset recovery).
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type { TransactionSql } from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const SETTLEMENT_ID = "00000000-0000-4000-8000-0000000a5e01";

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

/** Run a statement that must fail, inside a savepoint so the transaction stays usable. */
async function failsWith(
  tx: TransactionSql,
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

async function newAsset(
  tx: TransactionSql,
  name: string,
  status = "available",
) {
  const [row] = await tx`
    INSERT INTO public.assets (tag, name, category, status)
    VALUES (${`T-${name}-${Math.random().toString(36).slice(2, 8)}`}, ${name}, 'laptop', ${status})
    RETURNING id`;
  return row.id as string;
}

/** Plants an open settlement for the fixture employee (triggers are off while seeding). */
async function withSettlement(tx: TransactionSql, f: Fixture) {
  await tx`
    INSERT INTO public.fnf_settlements (id, employee_id, resignation_date, last_working_day, status)
    VALUES (${SETTLEMENT_ID}::uuid, ${f.employeeId}::uuid, '2026-04-01', '2026-06-15', 'draft')`;
}

async function assign(tx: TransactionSql, assetId: string, employeeId: string) {
  const [row] = await tx`
    INSERT INTO public.asset_assignments (asset_id, employee_id)
    VALUES (${assetId}::uuid, ${employeeId}::uuid) RETURNING id`;
  return row.id as string;
}

const assetStatus = async (tx: TransactionSql, id: string) =>
  (await tx`SELECT status FROM public.assets WHERE id = ${id}::uuid`)[0]
    .status as string;

const clearances = (tx: TransactionSql) =>
  tx`SELECT id, checkpoint_name, status, recovery_amount, asset_assignment_id
       FROM public.fnf_clearances WHERE settlement_id = ${SETTLEMENT_ID}::uuid
       ORDER BY checkpoint_name`;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: asset register (0091)",
  () => {
    describe("read matrix", () => {
      const seedTwo = async (tx: TransactionSql, f: Fixture) => {
        const mine = await newAsset(tx, "MyLaptop", "assigned");
        const theirs = await newAsset(tx, "ColleagueLaptop", "assigned");
        await tx`INSERT INTO public.asset_assignments (asset_id, employee_id)
               VALUES (${mine}::uuid, ${f.employeeId}::uuid),
                      (${theirs}::uuid, ${f.colleagueEmployeeId}::uuid)`;
      };
      const names = (rows: Row[]) => rows.map((r) => r.name).sort();

      test("HR reads every asset and every assignment", async () => {
        const out = await asRole(
          "authenticated",
          async (tx) => ({
            assets:
              await tx`SELECT name FROM public.assets WHERE name IN ('MyLaptop','ColleagueLaptop')`,
            assignments: await tx`SELECT id FROM public.asset_assignments`,
          }),
          { persona: "hr_admin", extraSeed: seedTwo },
        );
        expect(names(out.assets)).toEqual(["ColleagueLaptop", "MyLaptop"]);
        expect(out.assignments.length).toBeGreaterThanOrEqual(2);
      });

      test("an employee reads only their own assignment and its asset", async () => {
        const out = await asRole(
          "authenticated",
          async (tx, f) => ({
            f,
            assets: await tx`SELECT name FROM public.assets`,
            assignments:
              await tx`SELECT employee_id FROM public.asset_assignments`,
          }),
          { persona: "employee", extraSeed: seedTwo },
        );
        expect(names(out.assets)).toEqual(["MyLaptop"]);
        expect(out.assignments.map((a: Row) => a.employee_id)).toEqual([
          out.f.employeeId,
        ]);
      });

      test("a manager and a team lead get no asset access beyond their own", async () => {
        for (const persona of ["manager", "team_lead"] as const) {
          const out = await asRole(
            "authenticated",
            async (tx) => tx`SELECT name FROM public.assets`,
            { persona, extraSeed: seedTwo },
          );
          expect(names(out)).toEqual(["MyLaptop"]);
        }
      });

      test("anon reads nothing", async () => {
        await asRole(
          "anon",
          async (tx) => {
            await failsWith(
              tx,
              () => tx`SELECT * FROM public.assets`,
              /permission denied/i,
            );
            await failsWith(
              tx,
              () => tx`SELECT * FROM public.asset_assignments`,
              /permission denied/i,
            );
          },
          { extraSeed: seedTwo },
        );
      });
    });

    describe("browser roles cannot write", () => {
      for (const persona of ["hr_admin", "employee"] as const) {
        test(`${persona} cannot insert or update assets and assignments`, async () => {
          await asRole(
            "authenticated",
            async (tx, f) => {
              await failsWith(
                tx,
                () =>
                  tx`INSERT INTO public.assets (tag, name) VALUES ('X-1', 'X')`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () => tx`UPDATE public.assets SET status = 'retired'`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () => tx`INSERT INTO public.asset_assignments (asset_id, employee_id)
                       VALUES (gen_random_uuid(), ${f.employeeId}::uuid)`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () =>
                  tx`UPDATE public.asset_assignments SET returned_on = CURRENT_DATE`,
                /permission denied/i,
              );
              await failsWith(
                tx,
                () =>
                  tx`SELECT public.sync_asset_clearances(${f.employeeId}::uuid)`,
                /permission denied/i,
              );
            },
            { persona },
          );
        });
      }
    });

    describe("assignment rules", () => {
      test("assigning makes the asset assigned; a second open assignment is refused", async () => {
        await asRole("service_role", async (tx, f) => {
          const id = await newAsset(tx, "Laptop");
          await assign(tx, id, f.employeeId);
          expect(await assetStatus(tx, id)).toBe("assigned");
          await failsWith(
            tx,
            () => assign(tx, id, f.teammateEmployeeId),
            /already assigned/i,
          );
        });
      });

      test("the partial unique index holds even when the trigger sees a free asset", async () => {
        let assetId = "";
        await asRole(
          "service_role",
          async (tx, f) => {
            // Seeded with triggers off: an open assignment on an asset still marked available.
            await failsWith(
              tx,
              () => assign(tx, assetId, f.teammateEmployeeId),
              /asset_assignments_one_open|duplicate key/i,
            );
          },
          {
            extraSeed: async (tx, f) => {
              assetId = await newAsset(tx, "Laptop");
              await assign(tx, assetId, f.employeeId);
            },
          },
        );
      });

      test("a lost or retired asset cannot be assigned", async () => {
        await asRole("service_role", async (tx, f) => {
          for (const status of ["lost", "retired"]) {
            const id = await newAsset(tx, `Gone-${status}`, status);
            await failsWith(
              tx,
              () => assign(tx, id, f.employeeId),
              new RegExp(`${status} asset cannot be assigned`, "i"),
            );
          }
        });
      });

      test("a return sets returned_on, frees the asset, and it can be assigned again", async () => {
        await asRole("service_role", async (tx, f) => {
          const id = await newAsset(tx, "Laptop");
          const a = await assign(tx, id, f.employeeId);
          await tx`UPDATE public.asset_assignments
                    SET returned_on = CURRENT_DATE, returned_condition = 'Good'
                  WHERE id = ${a}::uuid`;
          const [row] =
            await tx`SELECT returned_on FROM public.asset_assignments WHERE id = ${a}::uuid`;
          expect(row.returned_on).not.toBeNull();
          expect(await assetStatus(tx, id)).toBe("available");
          await assign(tx, id, f.teammateEmployeeId);
          expect(await assetStatus(tx, id)).toBe("assigned");
        });
      });

      test("a closed assignment cannot be changed again, nor moved to someone else", async () => {
        await asRole("service_role", async (tx, f) => {
          const id = await newAsset(tx, "Laptop");
          const a = await assign(tx, id, f.employeeId);
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.asset_assignments SET employee_id = ${f.teammateEmployeeId}::uuid WHERE id = ${a}::uuid`,
            /cannot be moved/i,
          );
          await tx`UPDATE public.asset_assignments SET returned_on = CURRENT_DATE WHERE id = ${a}::uuid`;
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.asset_assignments SET recovered_on = CURRENT_DATE, recovered_value = 5 WHERE id = ${a}::uuid`,
            /already closed/i,
          );
        });
      });

      test("status cannot be set to assigned by hand, or changed while the asset is out", async () => {
        await asRole("service_role", async (tx, f) => {
          const free = await newAsset(tx, "Free");
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.assets SET status = 'assigned' WHERE id = ${free}::uuid`,
            /only by assigning/i,
          );
          const out = await newAsset(tx, "Out");
          await assign(tx, out, f.employeeId);
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.assets SET status = 'retired' WHERE id = ${out}::uuid`,
            /Record its return or recovery first/i,
          );
        });
      });

      test("a recovery needs a value and marks the asset lost", async () => {
        await asRole("service_role", async (tx, f) => {
          const id = await newAsset(tx, "Laptop");
          const a = await assign(tx, id, f.employeeId);
          await failsWith(
            tx,
            () =>
              tx`UPDATE public.asset_assignments SET recovered_on = CURRENT_DATE WHERE id = ${a}::uuid`,
            /asset_assignment_recovery_has_value/i,
          );
          await tx`UPDATE public.asset_assignments SET recovered_on = CURRENT_DATE, recovered_value = 0 WHERE id = ${a}::uuid`;
          expect(await assetStatus(tx, id)).toBe("lost");
        });
      });
    });

    describe("exit clearance", () => {
      test("an open asset adds a 'Return <asset>' checkpoint that cannot be cleared or waived", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const id = await newAsset(tx, "Dell Latitude");
            await assign(tx, id, f.employeeId);
            const rows = await clearances(tx);
            expect(rows.length).toBe(1);
            expect(rows[0].checkpoint_name).toBe("Return Dell Latitude");
            expect(rows[0].status).toBe("pending");
            for (const status of ["cleared", "waived"]) {
              await failsWith(
                tx,
                () =>
                  tx`UPDATE public.fnf_clearances SET status = ${status} WHERE id = ${rows[0].id}::uuid`,
                /has not been returned/i,
              );
            }
          },
          { extraSeed: withSettlement },
        );
      });

      test("the settlement cannot be settled while an asset is out, even with no checkpoint row", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const id = await newAsset(tx, "Laptop");
            await assign(tx, id, f.employeeId);
            await tx`DELETE FROM public.fnf_clearances WHERE settlement_id = ${SETTLEMENT_ID}::uuid`;
            await failsWith(
              tx,
              () => tx`UPDATE public.fnf_settlements
                        SET status = 'settled', settled_at = now()
                      WHERE id = ${SETTLEMENT_ID}::uuid`,
              /still holds company assets/i,
            );
          },
          { extraSeed: withSettlement },
        );
      });

      test("returning the asset clears the checkpoint with no deduction", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const id = await newAsset(tx, "Laptop");
            const a = await assign(tx, id, f.employeeId);
            await tx`UPDATE public.asset_assignments SET returned_on = CURRENT_DATE WHERE id = ${a}::uuid`;
            const [c] = await clearances(tx);
            expect(c.status).toBe("cleared");
            expect(Number(c.recovery_amount)).toBe(0);
            const [s] =
              await tx`SELECT asset_recovery_amount FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
            expect(Number(s.asset_recovery_amount)).toBe(0);
          },
          { extraSeed: withSettlement },
        );
      });

      test("recording a recovery clears the checkpoint and feeds the F&F asset recovery", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const laptop = await newAsset(tx, "Laptop");
            const phone = await newAsset(tx, "Phone");
            const a = await assign(tx, laptop, f.employeeId);
            const b = await assign(tx, phone, f.employeeId);
            await tx`UPDATE public.asset_assignments
                      SET recovered_on = CURRENT_DATE, recovered_value = 2500.50 WHERE id = ${a}::uuid`;
            const rows = await clearances(tx);
            const byName = Object.fromEntries(
              rows.map((r: Row) => [r.checkpoint_name, r]),
            );
            expect(byName["Return Laptop"].status).toBe("cleared");
            expect(Number(byName["Return Laptop"].recovery_amount)).toBe(
              2500.5,
            );
            expect(byName["Return Phone"].status).toBe("pending");
            const [s] =
              await tx`SELECT asset_recovery_amount, prepared_by_user_id FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
            expect(Number(s.asset_recovery_amount)).toBe(2500.5);
            // The earlier preparation no longer covers the changed total.
            expect(s.prepared_by_user_id).toBeNull();

            // The phone is still out: still cannot settle. Returning it releases the gate.
            await failsWith(
              tx,
              () =>
                tx`UPDATE public.fnf_settlements SET status = 'settled', settled_at = now() WHERE id = ${SETTLEMENT_ID}::uuid`,
              /still holds company assets/i,
            );
            await tx`UPDATE public.asset_assignments SET returned_on = CURRENT_DATE WHERE id = ${b}::uuid`;
            const open = await tx`SELECT 1 FROM public.asset_assignments
                                 WHERE employee_id = ${f.employeeId}::uuid
                                   AND returned_on IS NULL AND recovered_on IS NULL`;
            expect(open.length).toBe(0);
          },
          {
            extraSeed: async (tx, f) => {
              await withSettlement(tx, f);
              await tx`UPDATE public.fnf_settlements SET prepared_by_user_id = ${f.userId}::uuid WHERE id = ${SETTLEMENT_ID}::uuid`;
            },
          },
        );
      });

      test("sync adds checkpoints for assets held before offboarding started, once", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const [first] =
              await tx`SELECT public.sync_asset_clearances(${f.employeeId}::uuid) AS n`;
            expect(first.n).toBe(1);
            const [again] =
              await tx`SELECT public.sync_asset_clearances(${f.employeeId}::uuid) AS n`;
            expect(again.n).toBe(0);
            const rows = await clearances(tx);
            expect(rows.map((r: Row) => r.checkpoint_name)).toEqual([
              "Return Old Laptop",
            ]);
          },
          {
            extraSeed: async (tx, f) => {
              await withSettlement(tx, f);
              const id = await newAsset(tx, "Old Laptop", "assigned");
              await tx`INSERT INTO public.asset_assignments (asset_id, employee_id) VALUES (${id}::uuid, ${f.employeeId}::uuid)`;
            },
          },
        );
      });

      test("a colleague's asset never blocks someone else's clearance", async () => {
        await asRole(
          "service_role",
          async (tx, f) => {
            const id = await newAsset(tx, "Laptop");
            await assign(tx, id, f.colleagueEmployeeId);
            expect((await clearances(tx)).length).toBe(0);
          },
          { extraSeed: withSettlement },
        );
      });
    });
  },
);
