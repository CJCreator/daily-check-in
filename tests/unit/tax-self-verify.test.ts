import { describe, expect, it } from "bun:test";

import { handleVerifyTaxDeclaration } from "@/lib/tax.functions";
import { NOTHING_APPROVED } from "../fixtures/tax-amounts";

/** The chain the handler uses: a row is read, update and insert record the payload, then resolves. */
interface FakeBuilder {
  select(): FakeBuilder;
  maybeSingle(): Promise<{ data: unknown; error: null }>;
  update(values: unknown): FakeBuilder;
  insert(values: unknown): FakeBuilder;
  eq(): FakeBuilder;
  then(resolve: (v: unknown) => void): void;
}

function makeDb() {
  const writes: unknown[] = [];
  const db = {
    from(): FakeBuilder {
      const builder: FakeBuilder = {
        select() {
          return builder;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        update(values: unknown) {
          writes.push(values);
          return builder;
        },
        insert(values: unknown) {
          writes.push(values);
          return builder;
        },
        eq() {
          return builder;
        },
        then(resolve: (v: unknown) => void) {
          resolve({ data: null, error: null });
        },
      };
      return builder;
    },
  };
  return { db, writes };
}

const input = (employeeId: string) => ({
  employeeId,
  financialYear: "2026-27",
  verifiedAmounts: { ...NOTHING_APPROVED, section_80c: 100000 },
  verificationStatus: "verified" as const,
  note: null,
});

describe("HR cannot verify their own tax declaration", () => {
  it("refuses with a plain message and writes nothing", async () => {
    const { db, writes } = makeDb();
    await expect(
      handleVerifyTaxDeclaration(
        db,
        "emp-hr-1",
        "user-hr-1",
        input("emp-hr-1"),
      ),
    ).rejects.toThrow(
      "You can't verify your own tax declaration. Ask another HR person.",
    );
    expect(writes.length).toBe(0);
  });

  it("still lets HR verify someone else's declaration", async () => {
    const { db, writes } = makeDb();
    const res = await handleVerifyTaxDeclaration(
      db,
      "emp-hr-1",
      "user-hr-1",
      input("emp-500"),
    );
    expect(res.ok).toBe(true);
    expect(writes.length).toBeGreaterThan(0);
  });
});
