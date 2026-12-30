/**
 * Issue 33 (migration 0168): two approvals at the same moment cannot overdraw a balance.
 * Uses two real connections and committed rows, removed afterwards (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const YEAR = 2027;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "leave approval race (0168)",
  () => {
    let sql: postgres.Sql;
    // Ids are chosen here, so the clean-up works however far the set-up got.
    const userId = randomUUID();
    const hrId = randomUUID();
    const ownerId = randomUUID();
    const codeId = randomUUID();
    const requestIds = [randomUUID(), randomUUID()];

    beforeAll(async () => {
      sql = postgres(testDbUrl!, { max: 4, onnotice: () => {} });
      const tag = Math.random().toString(36).slice(2, 8).toUpperCase();
      // Triggers off while seeding: sign-ups are closed to a plain insert into auth.users.
      await sql.begin(async (tx) => {
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`
      INSERT INTO auth.users (id, email) VALUES (${userId}, ${`race-${tag}@example.test`})`;
        await tx`
      INSERT INTO public.employees (id, user_id, name, email)
      VALUES (${hrId}, ${userId}, 'Race HR', ${`race-hr-${tag}@example.test`})`;
        await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${userId}, 'hr_admin')`;
        await tx`
      INSERT INTO public.employees (id, name, email)
      VALUES (${ownerId}, 'Race Owner', ${`race-owner-${tag}@example.test`})`;
        await tx`
      INSERT INTO public.attendance_codes (id, short_code, label, requires_approval, payroll_treatment)
      VALUES (${codeId}, ${`R${tag}`}, 'Race code', true, 'leave_deduction')`;
        await tx`
      INSERT INTO public.leave_rules (code_id, requires_balance_check)
      VALUES (${codeId}, true)`;
        await tx`
      INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days)
      VALUES (${ownerId}, ${YEAR}, ${codeId}, 1)`;
        for (const [i, id] of requestIds.entries()) {
          await tx`
        INSERT INTO public.leave_requests (id, employee_id, code_id, date, status)
        VALUES (${id}, ${ownerId}, ${codeId}, ${`${YEAR}-03-0${i + 1}`}, 'pending')`;
        }
      });
    });

    afterAll(async () => {
      const employeeIds = [hrId, ownerId];
      // Triggers off: the last-HR guard would refuse removing the only HR user we made. That also
      // turns off cascades, so every table the set-up or an approval writes is cleared here.
      await sql.begin(async (tx) => {
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`DELETE FROM public.notifications
          WHERE user_id = ${userId} OR related_entity_id IN ${tx(requestIds)}`;
        await tx`DELETE FROM public.audit_logs
          WHERE actor_user_id = ${userId} OR entity_id IN ${tx(requestIds)}`;
        await tx`DELETE FROM public.attendance_entries WHERE employee_id = ${ownerId}`;
        await tx`DELETE FROM public.leave_request_events WHERE request_id IN ${tx(requestIds)}`;
        await tx`DELETE FROM public.leave_requests WHERE employee_id = ${ownerId}`;
        await tx`DELETE FROM public.leave_balances WHERE employee_id = ${ownerId}`;
        await tx`DELETE FROM public.leave_rules WHERE code_id = ${codeId}`;
        await tx`DELETE FROM public.attendance_codes WHERE id = ${codeId}`;
        await tx`DELETE FROM public.user_roles WHERE user_id = ${userId}`;
        await tx`DELETE FROM public.employees WHERE id IN ${tx(employeeIds)}`;
        await tx`DELETE FROM auth.users WHERE id = ${userId}`;
      });
      await sql.end();
    });

    function approve(requestId: string, hold: Promise<void>) {
      return sql.begin(async (tx) => {
        const claims = JSON.stringify({
          sub: userId,
          role: "authenticated",
          aal: "aal2",
        });
        await tx`SELECT set_config('request.jwt.claims', ${claims}, true)`;
        await tx`SELECT set_config('request.jwt.claim.sub', ${userId}, true)`;
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT public.transition_request(${requestId}, 'force_approve', 'race')`;
        // Keep the first transaction open so the second has to meet its lock.
        await hold;
      });
    }

    test("only one of two approvals for the last day succeeds", async () => {
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      const both = Promise.allSettled(
        requestIds.map((id) => approve(id, hold)),
      );
      await new Promise((resolve) => setTimeout(resolve, 750));
      release();
      const results = await both;

      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const failed = results.find((r) => r.status === "rejected");
      expect(String((failed as PromiseRejectedResult).reason)).toContain(
        "Insufficient leave balance",
      );
      const [balance] = await sql`
      SELECT used_days::float AS used FROM public.leave_balances
      WHERE employee_id = ${ownerId} AND code_id = ${codeId}`;
      expect(balance!["used"]).toBe(1);
    });
  },
);
