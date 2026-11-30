/**
 * Audit Batch 5.1 — negative access tests that execute against a real Postgres.
 *
 * Runs only when TEST_DATABASE_URL points at a database with every migration applied
 * (see tests/README.md). Each assertion opens its own rolled-back transaction, so a
 * `permission denied` error in one case cannot poison the next.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** Salary, statutory identifiers (0029) and the personal/bank/tax data added by 0047 and 0048. */
const SENSITIVE_COLUMNS = [
  "base_salary",
  "pan",
  "uan",
  "esi_number",
  "monthly_tds",
  "bank_name",
  "bank_account_number",
  "bank_ifsc",
  "bank_account_holder_name",
  "dob",
  "gender",
  "emergency_contact_name",
  "emergency_contact_phone",
  "current_address",
  "permanent_address",
  "tax_regime",
] as const;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: salary and statutory identifiers on employees",
  () => {
    for (const column of SENSITIVE_COLUMNS) {
      test(`a signed-in employee cannot select ${column}`, async () => {
        await expect(
          asRole("authenticated", (tx) =>
            tx.unsafe(`SELECT ${column} FROM public.employees`),
          ),
        ).rejects.toThrow(/permission denied/i);
      });
    }

    test("`select *` from employees is refused, so a lazy query cannot leak the columns", async () => {
      await expect(
        asRole("authenticated", (tx) => tx`SELECT * FROM public.employees`),
      ).rejects.toThrow(/permission denied/i);
    });

    test("an HR admin session is refused too — HR reads these only through the service-role functions", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx) => tx`SELECT base_salary FROM public.employees`,
          { hrAdmin: true },
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("a signed-in employee cannot write their own salary", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) =>
            tx`UPDATE public.employees SET base_salary = 1 WHERE id = ${f.employeeId}`,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("the anonymous role cannot read employees at all", async () => {
      await expect(
        asRole("anon", (tx) => tx`SELECT id FROM public.employees`),
      ).rejects.toThrow(/permission denied/i);
    });

    test("control: an employee can read their own non-sensitive columns", async () => {
      const rows = await asRole<{ id: string; name: string }[]>(
        "authenticated",
        (tx, f) =>
          tx`SELECT id, name FROM public.employees WHERE id = ${f.employeeId}`,
      );
      expect(rows.length).toBe(1);
      expect(rows[0].name).toBe("Fixture Employee");
    });

    test("control: an employee on another team is not visible to them", async () => {
      const rows = await asRole<{ id: string }[]>(
        "authenticated",
        (tx, f) =>
          tx`SELECT id FROM public.employees WHERE id = ${f.colleagueEmployeeId}`,
      );
      expect(rows.length).toBe(0);
    });

    test("control: the service role can read the columns (that is how HR reads them)", async () => {
      const { rows, pan } = await asRole("service_role", async (tx, f) => ({
        rows: await tx`SELECT base_salary, pan FROM public.employees WHERE id = ${f.colleagueEmployeeId}`,
        pan: f.colleaguePan,
      }));
      expect(Number(rows[0].base_salary)).toBe(987654);
      expect(rows[0].pan).toBe(pan);
    });
  },
);

describe.skipIf(skipWithoutDb(!!testDbUrl))("real Postgres: audit_logs", () => {
  test("a signed-in employee sees no audit rows", async () => {
    const rows = await asRole("authenticated", async (tx) => {
      // Write the entry as the connection owner, then read it back as the employee.
      await tx.unsafe("RESET ROLE");
      await tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type) VALUES (gen_random_uuid(), 'fixture.entry', 'fixture')`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      return tx`SELECT id FROM public.audit_logs`;
    });
    expect(rows.length).toBe(0);
  });

  test("a signed-in employee cannot forge an audit entry", async () => {
    await expect(
      asRole(
        "authenticated",
        (tx) =>
          tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type) VALUES (gen_random_uuid(), 'forged', 'fixture')`,
      ),
    ).rejects.toThrow(/row-level security|permission denied/i);
  });

  test("an HR admin can read audit rows", async () => {
    const rows = await asRole(
      "authenticated",
      async (tx) => {
        await tx.unsafe("RESET ROLE");
        await tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type) VALUES (gen_random_uuid(), 'fixture.entry', 'fixture')`;
        await tx.unsafe("SET LOCAL ROLE authenticated");
        return tx`SELECT id FROM public.audit_logs`;
      },
      { hrAdmin: true },
    );
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});
