import { describe, expect, it } from "bun:test";

import { handleVerifyTaxDeclaration } from "@/lib/tax.functions";

describe("approved amounts must be numbers", () => {
  for (const bad of ["24,00,000", "abc", Number.NaN, -1]) {
    it(`refuses ${String(bad)} and writes nothing`, async () => {
      const db = {
        from(): never {
          throw new Error("the database was touched");
        },
      };
      await expect(
        handleVerifyTaxDeclaration(db, "emp-hr", "user-hr", {
          employeeId: "emp-1",
          financialYear: "2026-27",
          verifiedAmounts: { section_80c: bad as number },
          verificationStatus: "verified",
          note: null,
        }),
      ).rejects.toThrow("Approved amounts must be numbers");
    });
  }
});
