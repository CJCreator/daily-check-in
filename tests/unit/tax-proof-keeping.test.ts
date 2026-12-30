import { readFileSync } from "node:fs";

import { describe, expect, test } from "bun:test";

import { TAX_PROOF_MIN_YEARS } from "@/features/retention/pii-retention";
import { removeKeptProofs } from "@/lib/tax-proof-removal.server";

function fakeDb(removeError: { message: string } | null) {
  const calls: string[] = [];
  const db = {
    rpc: async (name: string) => {
      calls.push(name);
      return {
        data:
          name === "pii_proof_files_to_remove"
            ? [{ storage_path: "a/tax-proof-1.pdf" }]
            : null,
        error: null,
      };
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          calls.push(`remove ${paths.length}`);
          return { error: removeError };
        },
      }),
    },
  };
  return { db: db as never, calls };
}

describe("removing kept tax proofs", () => {
  test("removes the files, then clears the list", async () => {
    const { db, calls } = fakeDb(null);
    expect(await removeKeptProofs(db, "e1", "hr1")).toBeNull();
    expect(calls).toEqual([
      "pii_proof_files_to_remove",
      "remove 1",
      "pii_remove_kept_proofs",
    ]);
  });

  test("a failed file removal leaves the person on the list", async () => {
    const { db, calls } = fakeDb({ message: "down" });
    expect(await removeKeptProofs(db, "e1", "hr1")).toContain("try again");
    expect(calls).not.toContain("pii_remove_kept_proofs");
  });

  test("the database file and the app name the same figure", () => {
    const sql = readFileSync(
      "drizzle/migrations/0165_anonymise_remaining_identity.sql",
      "utf8",
    );
    const match = /pii_tax_proof_min_years\(\)[\s\S]*?SELECT (\d+)/.exec(sql);
    expect(Number(match?.[1])).toBe(TAX_PROOF_MIN_YEARS);
  });
});
