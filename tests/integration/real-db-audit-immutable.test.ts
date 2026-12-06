/**
 * audit_logs is append-only (migration 0097): UPDATE, DELETE and TRUNCATE fail for the table
 * owner, service_role and authenticated; INSERT by service_role works; browser roles cannot read.
 * Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";

import { asRole, testDbUrl, type DbRole } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const APPEND_ONLY = /append-only|permission denied|row-level security/i;
const APPEND_ONLY_TRIGGER = /append-only/i;

async function planted(tx: postgres.TransactionSql): Promise<string> {
  // The connection owner writes the row; the caller then drops back to the role under test.
  const [row] = await tx`
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (gen_random_uuid(), 'fixture.immutable', 'fixture', 'e1', '{"k":"v"}'::jsonb)
    RETURNING id`;
  return row.id as string;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: audit_logs is append-only",
  () => {
    test("both triggers exist and are enabled", async () => {
      const rows = await asRole<
        { tgname: string; tgenabled: string; tgtype: number }[]
      >(
        "owner",
        (tx) =>
          tx`SELECT tgname, tgenabled, tgtype FROM pg_trigger
         WHERE tgrelid = 'public.audit_logs'::regclass AND NOT tgisinternal
           AND tgname IN ('audit_logs_no_update_delete', 'audit_logs_no_truncate')
         ORDER BY tgname`,
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        "audit_logs_no_truncate",
        "audit_logs_no_update_delete",
      ]);
      for (const r of rows) expect(r.tgenabled).toBe("O");
      // row trigger (bit 1) for update/delete; statement trigger for truncate.
      const byName = Object.fromEntries(rows.map((r) => [r.tgname, r.tgtype]));
      expect(byName["audit_logs_no_update_delete"] & 1).toBe(1);
      expect(byName["audit_logs_no_truncate"] & 1).toBe(0);
    });

    test("the trigger function is not callable by browser roles", async () => {
      const rows = await asRole<{ anon_x: boolean; auth_x: boolean }[]>(
        "owner",
        (tx) =>
          tx`SELECT has_function_privilege('anon', 'public.guard_audit_logs_append_only()', 'EXECUTE') AS anon_x,
                has_function_privilege('authenticated', 'public.guard_audit_logs_append_only()', 'EXECUTE') AS auth_x`,
      );
      expect(rows[0].anon_x).toBe(false);
      expect(rows[0].auth_x).toBe(false);
    });

    for (const role of ["owner", "service_role", "authenticated"] as DbRole[]) {
      describe(`as ${role}`, () => {
        const run = (
          statement: (
            tx: postgres.TransactionSql,
            id: string,
          ) => Promise<unknown>,
        ) =>
          asRole(role, async (tx) => {
            await tx.unsafe("RESET ROLE");
            const id = await planted(tx);
            if (role !== "owner") await tx.unsafe(`SET LOCAL ROLE ${role}`);
            return statement(tx, id);
          });

        test("UPDATE fails", async () => {
          await expect(
            run(
              (tx, id) =>
                tx`UPDATE public.audit_logs SET action = 'tampered' WHERE id = ${id}`,
            ),
          ).rejects.toThrow(
            role === "authenticated" ? APPEND_ONLY : APPEND_ONLY_TRIGGER,
          );
        });

        test("DELETE fails", async () => {
          await expect(
            run((tx, id) => tx`DELETE FROM public.audit_logs WHERE id = ${id}`),
          ).rejects.toThrow(
            role === "authenticated" ? APPEND_ONLY : APPEND_ONLY_TRIGGER,
          );
        });

        test("TRUNCATE fails", async () => {
          await expect(
            run((tx) => tx`TRUNCATE public.audit_logs`),
          ).rejects.toThrow(
            role === "authenticated" ? APPEND_ONLY : APPEND_ONLY_TRIGGER,
          );
        });
      });
    }

    test("service_role can insert and read the row back unchanged", async () => {
      const rows = await asRole("service_role", async (tx) => {
        const [ins] = await tx`
        INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES (gen_random_uuid(), 'fixture.readback', 'fixture', 'e2', '{"a":1,"b":["x"]}'::jsonb)
        RETURNING id`;
        return tx`SELECT action, entity_type, entity_id, metadata FROM public.audit_logs WHERE id = ${ins.id}`;
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe("fixture.readback");
      expect(rows[0].entity_type).toBe("fixture");
      expect(rows[0].entity_id).toBe("e2");
      expect(rows[0].metadata).toEqual({ a: 1, b: ["x"] });
    });

    test("an employee cannot read or insert audit rows, and anon cannot read", async () => {
      const seen = await asRole("authenticated", async (tx) => {
        await tx.unsafe("RESET ROLE");
        await planted(tx);
        await tx.unsafe("SET LOCAL ROLE authenticated");
        return tx`SELECT id FROM public.audit_logs`;
      });
      expect(seen).toHaveLength(0);
      await expect(
        asRole(
          "authenticated",
          (tx) =>
            tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type) VALUES (gen_random_uuid(), 'forged', 'fixture')`,
        ),
      ).rejects.toThrow(/row-level security|permission denied/i);
      await expect(
        asRole("anon", (tx) => tx`SELECT id FROM public.audit_logs`),
      ).rejects.toThrow(/permission denied/i);
    });
  },
);
