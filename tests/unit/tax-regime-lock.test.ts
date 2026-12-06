import { describe, expect, it } from "bun:test";

import {
  assertDeclarationEditable,
  assertStoredDocumentRef,
  handleUploadTaxProof,
  handleVerifyTaxDeclaration,
  isDeclarationLocked,
  proofCutoffDate,
} from "@/lib/tax.functions";

const EMP = "11111111-1111-4111-8111-111111111111";

interface MockQuery {
  select: () => MockQuery;
  eq: () => MockQuery;
  maybeSingle: () => Promise<{ data: null }>;
  update: (v: unknown) => MockQuery;
  insert: (v: unknown) => MockQuery;
  then: (resolve: (v: unknown) => void) => void;
}

interface MockDb {
  from: () => MockQuery;
}

function makeDb(): { db: MockDb; writes: unknown[] } {
  const writes: unknown[] = [];
  const db: MockDb = {
    from() {
      const b: MockQuery = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: null }),
        update(v: unknown) {
          writes.push(v);
          return b;
        },
        insert(v: unknown) {
          writes.push(v);
          return b;
        },
        then(resolve: (v: unknown) => void) {
          resolve({ data: null, error: null });
        },
      };
      return b;
    },
  };
  return { db, writes };
}

const proof = (over: Record<string, unknown> = {}) => ({
  financialYear: "2026-27",
  section: "section_80c",
  fileName: "receipt.pdf",
  fileUrl: `${EMP}/tax-proof-abc-receipt.pdf`,
  amount: 1000,
  ...over,
});

describe("proof cutoff", () => {
  it("is 15 Feb of the closing year", () => {
    expect(proofCutoffDate("2026-27")).toBe("2027-02-15");
  });
  it("15 Feb is still open, 16 Feb is locked", () => {
    expect(isDeclarationLocked("2026-27", "2027-02-15")).toBe(false);
    expect(isDeclarationLocked("2026-27", "2027-02-16")).toBe(true);
  });
  it("allows edits before the cutoff", () => {
    expect(() =>
      assertDeclarationEditable("2026-27", "2026-12-01"),
    ).not.toThrow();
    expect(() =>
      assertDeclarationEditable("2027-28", "2027-02-20"),
    ).not.toThrow();
  });
  it("refuses edits after the cutoff in plain English", () => {
    expect(() => assertDeclarationEditable("2026-27", "2027-02-16")).toThrow(
      /closed on 15 Feb 2027/,
    );
  });
  it("refuses years other than current or next", () => {
    expect(() => assertDeclarationEditable("2024-25", "2026-12-01")).toThrow(
      /Other years are closed/,
    );
    expect(() => assertDeclarationEditable("2028-29", "2026-12-01")).toThrow();
  });
});

describe("proof uploads", () => {
  it("accepts a stored path in the employee's own folder", async () => {
    const { db, writes } = makeDb();
    await handleUploadTaxProof(db, EMP, proof(), "2026-12-01");
    expect(writes.length).toBe(1);
  });
  it("accepts a document id", async () => {
    const { db } = makeDb();
    const id = "22222222-2222-4222-8222-222222222222";
    await handleUploadTaxProof(db, EMP, proof({ fileUrl: id }), "2026-12-01");
  });
  it("refuses outside links and data URLs, writing nothing", async () => {
    for (const fileUrl of [
      "https://evil.example/x.pdf",
      "http://evil.example/x.pdf",
      "data:application/pdf;base64,AAAA",
      "//evil.example/x.pdf",
      "javascript:alert(1)",
      `${EMP}/../other/x.pdf`,
      "99999999/other-person.pdf",
    ]) {
      const { db, writes } = makeDb();
      await expect(
        handleUploadTaxProof(db, EMP, proof({ fileUrl }), "2026-12-01"),
      ).rejects.toThrow(/Links to other websites are not accepted/);
      expect(writes.length).toBe(0);
    }
  });
  it("refuses a proof for a closed year or after the cutoff", async () => {
    const { db, writes } = makeDb();
    await expect(
      handleUploadTaxProof(
        db,
        EMP,
        proof({ financialYear: "2024-25" }),
        "2026-12-01",
      ),
    ).rejects.toThrow(/Other years are closed/);
    await expect(
      handleUploadTaxProof(db, EMP, proof(), "2027-02-16"),
    ).rejects.toThrow(/closed on 15 Feb 2027/);
    expect(writes.length).toBe(0);
  });
  it("storage path check works on its own", () => {
    expect(() => assertStoredDocumentRef(`${EMP}/a.pdf`, EMP)).not.toThrow();
    expect(() => assertStoredDocumentRef(" ", EMP)).toThrow();
  });
});

describe("HR still cannot verify their own declaration", () => {
  it("refuses", async () => {
    const { db, writes } = makeDb();
    await expect(
      handleVerifyTaxDeclaration(db, EMP, "u1", {
        employeeId: EMP,
        financialYear: "2026-27",
        verifiedAmounts: {},
        verificationStatus: "verified",
        note: null,
      }),
    ).rejects.toThrow(/can't verify your own/);
    expect(writes.length).toBe(0);
  });
});
