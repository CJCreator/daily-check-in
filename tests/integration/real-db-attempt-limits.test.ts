/** Attempt limits (0166) are counted in the database, so every server instance sees them. */
import { describe, expect, test } from "bun:test";

import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: attempt limits",
  () => {
    test("allows up to the limit, then refuses, per key", async () => {
      const seen = await asRole("service_role", async (tx) => {
        const hit = async (key: string) =>
          (await tx`SELECT public.rate_limit_hit(${key}, 2, 3600) AS ok`)[0].ok;
        return [await hit("a"), await hit("a"), await hit("a"), await hit("b")];
      });
      expect(seen).toEqual([true, true, false, true]);
    });

    test("signed-in and anonymous users cannot call it", async () => {
      for (const role of ["authenticated", "anon"] as const) {
        await expect(
          asRole(role, (tx) => tx`SELECT public.rate_limit_hit('a', 2, 3600)`),
        ).rejects.toThrow(/permission denied/i);
      }
    });
  },
);
