/**
 * Spec 4.3 admin role on a real Postgres (ISS-11, ISS-12; decision Q-16; migration 0114).
 *
 * Covers: the admin grants in the database are exactly the spec 4.3 set and equal
 * ROLE_PERMISSIONS.admin; an admin-only user holds the self-service permissions for their own record
 * and not for a colleague; an admin-only user confirms a full and final settlement an HR user
 * prepared (D11, 0084) and is recorded as the confirmer; an admin-only user who prepared a
 * settlement cannot confirm it.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { ROLE_PERMISSIONS } from "../../src/lib/permissions";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const SELF_SERVICE = [
  "attendance.mark",
  "leave.apply",
  "regularization.request",
  "reimbursement.claim",
  "payslip.view",
  "documents.view",
] as const;

/** Spec 4.3, admin column, as `permission|scope`. */
const ADMIN_SPEC = [
  ...SELF_SERVICE.map((p) => `${p}|self`),
  "announcements.send|org",
  "payroll.publish|org",
  "fnf.settle|org",
  "roles.assign|org",
  "settings.manage|org",
  "system.health|org",
  "audit.view|org",
].sort();

type Ids = { settlementId: string; hrUserId: string };

function newIds(): Ids {
  return { settlementId: randomUUID(), hrUserId: randomUUID() };
}

/**
 * Planted as the connection owner with triggers off: the fixture user holds only `admin`, a second
 * user holds the HR role and prepares, and the fixture colleague has a draft settlement.
 */
function adminOnlyWithHrPreparer(ids: Ids) {
  return async (tx: postgres.ISql, f: Fixture) => {
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}::uuid, 'admin'::public.app_role)`;
    await tx`INSERT INTO auth.users (id, email) VALUES (${ids.hrUserId}::uuid, ${`hr-${ids.hrUserId}@example.test`})`;
    await tx`
      INSERT INTO public.employees (user_id, name, email)
      VALUES (${ids.hrUserId}::uuid, 'Preparing HR', ${`hr-emp-${ids.hrUserId}@example.test`})`;
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${ids.hrUserId}::uuid, 'hr_admin'::public.app_role)`;
    await tx`
      INSERT INTO public.fnf_settlements (id, employee_id, resignation_date, last_working_day, status)
      VALUES (${ids.settlementId}::uuid, ${f.colleagueEmployeeId}::uuid, '2026-04-01', '2026-06-15', 'draft')`;
  };
}

/**
 * REM-041 (0103): the browser role holds no write on fnf_settlements. The writes below are the
 * server path (finalizeAndSettleFnf): the connection owner with no signed-in user, which is what the
 * service role looks like to the triggers, passing the actor ids explicitly. The server first gates
 * on has_org_permission('fnf.settle'), which these tests check as the signed-in user.
 */
async function toServerPath(tx: postgres.ISql) {
  await tx`RESET ROLE`;
  await tx`SELECT set_config('request.jwt.claims', '', true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
}

async function holdsOrgFnfSettle(tx: postgres.ISql): Promise<boolean> {
  const [row] = await tx`SELECT public.has_org_permission('fnf.settle') AS ok`;
  return row.ok as boolean;
}

/** The server's first call: record the preparer it was given. Returns the rows it reached. */
async function prepare(
  tx: postgres.ISql,
  ids: Ids,
  userId: string,
): Promise<number> {
  const rows = await tx`
    UPDATE public.fnf_settlements
       SET prepared_by_user_id = ${userId}::uuid, updated_at = now()
     WHERE id = ${ids.settlementId}::uuid
    RETURNING id`;
  return rows.length;
}

/** The server's second call: confirm and lock. Returns the rows it reached. */
async function confirm(
  tx: postgres.ISql,
  ids: Ids,
  confirmerId: string,
): Promise<number> {
  const rows = await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), updated_at = now(),
           confirmed_by_user_id = ${confirmerId}::uuid
     WHERE id = ${ids.settlementId}::uuid
    RETURNING id`;
  return rows.length;
}

async function readSettlement(tx: postgres.ISql, ids: Ids) {
  const [row] = await tx`
    SELECT status, prepared_by_user_id, confirmed_by_user_id
      FROM public.fnf_settlements WHERE id = ${ids.settlementId}::uuid`;
  return row as {
    status: string;
    prepared_by_user_id: string | null;
    confirmed_by_user_id: string | null;
  };
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: admin role per spec 4.3 (0114)",
  () => {
    test("the database admin grants are exactly the spec 4.3 set and equal ROLE_PERMISSIONS.admin", async () => {
      const fromDb = await asRole("owner", async (tx) => {
        const rows = await tx`
        SELECT permission_key, scope FROM public.role_permissions WHERE role_key = 'admin'`;
        return (rows as { permission_key: string; scope: string }[])
          .map((r) => `${r.permission_key}|${r.scope}`)
          .sort();
      });
      const fromMatrix = Object.entries(ROLE_PERMISSIONS.admin)
        .map(([perm, scope]) => `${perm}|${scope}`)
        .sort();
      expect(fromDb).toEqual(ADMIN_SPEC);
      expect(fromDb).toEqual(fromMatrix);
    });

    test("an admin-only user holds the self-service permissions for their own record, not a colleague's", async () => {
      const ids = newIds();
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const result: Record<string, { own: boolean; colleague: boolean }> =
            {};
          for (const perm of SELF_SERVICE) {
            const [row] = await tx`
            SELECT public.can(${perm}, ${f.employeeId}::uuid) AS own,
                   public.can(${perm}, ${f.colleagueEmployeeId}::uuid) AS colleague`;
            result[perm] = { own: row.own, colleague: row.colleague };
          }
          return result;
        },
        { persona: "employee", extraSeed: adminOnlyWithHrPreparer(ids) },
      );
      for (const perm of SELF_SERVICE) {
        expect({ perm, ...out[perm] }).toEqual({
          perm,
          own: true,
          colleague: false,
        });
      }
    });

    test("an admin-only user confirms a settlement an HR user prepared, and is recorded as the confirmer", async () => {
      const ids = newIds();
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const adminMaySettle = await holdsOrgFnfSettle(tx);
          await toServerPath(tx);
          const prepared = await prepare(tx, ids, ids.hrUserId);
          const confirmed = await confirm(tx, ids, f.userId);
          const row = await readSettlement(tx, ids);
          return {
            adminMaySettle,
            prepared,
            confirmed,
            row,
            adminId: f.userId,
          };
        },
        { persona: "employee", extraSeed: adminOnlyWithHrPreparer(ids) },
      );
      expect(out.adminMaySettle).toBe(true);
      expect(out.prepared).toBe(1);
      expect(out.confirmed).toBe(1);
      expect(out.row.status).toBe("settled");
      expect(out.row.prepared_by_user_id).toBe(ids.hrUserId);
      expect(out.row.confirmed_by_user_id).toBe(out.adminId);
    });

    test("an admin-only user cannot confirm a settlement they prepared", async () => {
      const ids = newIds();
      await expect(
        asRole(
          "authenticated",
          async (tx, f) => {
            await toServerPath(tx);
            const prepared = await prepare(tx, ids, f.userId);
            if (prepared !== 1) {
              throw new Error(
                `the admin could not prepare the settlement (${prepared} rows reached)`,
              );
            }
            const row = await readSettlement(tx, ids);
            if (row.prepared_by_user_id !== f.userId) {
              throw new Error("the admin was not recorded as the preparer");
            }
            await confirm(tx, ids, f.userId);
          },
          { persona: "employee", extraSeed: adminOnlyWithHrPreparer(ids) },
        ),
      ).rejects.toThrow(/needs a different signed-in HR or Admin user/);
    });
  },
);
