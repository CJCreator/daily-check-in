/**
 * After migration 0074 (step 3.2 HR/admin split), no live public policy depends on the combined
 * hr_admin role literal or on is_admin(). Those rules are expressed through permissions now.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: no legacy hr_admin policies (0074)",
  () => {
    test("no live public policy mentions hr_admin or is_admin()", async () => {
      await asRole("owner", async (tx) => {
        const rows = await tx`
        SELECT tablename, policyname FROM pg_policies
        WHERE schemaname = 'public'
          AND (coalesce(qual, '') || coalesce(with_check, '')) ~ '(hr_admin|is_admin\(\))'`;
        expect(
          rows.map(
            (r: { tablename: string; policyname: string }) =>
              `${r.tablename}.${r.policyname}`,
          ),
        ).toEqual([]);
      });
    });
  },
);
