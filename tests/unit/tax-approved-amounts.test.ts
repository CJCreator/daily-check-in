import { describe, expect, it } from "bun:test";

import { handleVerifyTaxDeclaration } from "@/lib/tax.functions";

const ALL = {
  section_80c: 0,
  section_80d: 0,
  section_80ccd_1b: 0,
  section_80e: 0,
  section_80g: 0,
  section_80tta: 0,
  section_24b: 0,
  annual_rent_paid: 0,
  other_exemptions: 0,
};

function verify(
  verifiedAmounts: Record<string, unknown>,
  verificationStatus: "verified" | "rejected" = "verified",
) {
  let written: Record<string, unknown> | undefined;
  const db = {
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: null, error: null }),
        update: (values: Record<string, unknown>) => {
          written = values;
          return chain;
        },
        insert: async () => ({ error: null }),
        then: (resolve: (v: unknown) => void) =>
          resolve({ error: null, count: 1 }),
      };
      return chain;
    },
  };
  const done = handleVerifyTaxDeclaration(db, "emp-hr", "user-hr", {
    employeeId: "emp-1",
    financialYear: "2026-27",
    verifiedAmounts: verifiedAmounts as typeof ALL,
    verificationStatus,
  });
  return { done, written: () => written };
}

async function refuses(amounts: Record<string, unknown>, message: string) {
  const { done, written } = verify(amounts);
  await expect(done).rejects.toThrow(message);
  expect(written()).toBeUndefined();
}

describe("the amounts HR approves, as the server takes them", () => {
  it("refuses a missing amount instead of storing zero", async () => {
    const { section_80d: _left, ...missing } = ALL;
    await refuses(missing, "Approved amounts must be numbers");
    await refuses({ ...ALL, section_80d: null }, "Approved amounts must be");
  });

  it("refuses what the employee's save refuses", async () => {
    for (const bad of ["1e5", "0x10", "1,20,000", "", -1, true])
      await refuses({ ...ALL, section_80c: bad }, "Approved amounts must be");
    await refuses(
      { ...ALL, section_80c: 200000 },
      "Section 80C cannot be more than 1,50,000.",
    );
  });

  it("stores good amounts", async () => {
    const { done, written } = verify({ ...ALL, section_80c: 120000 });
    await done;
    expect(written()!["section_80c_verified"]).toBe(120000);
  });

  it("stores zero everywhere for a refusal, whatever was sent", async () => {
    const { done, written } = verify({ section_80c: 90000 }, "rejected");
    await done;
    expect(written()!["section_80c_verified"]).toBe(0);
    expect(written()!["annual_rent_paid_verified"]).toBe(0);
  });
});
