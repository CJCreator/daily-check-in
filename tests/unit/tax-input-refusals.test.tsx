import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import {
  DEFAULT_DECLARATION,
  normalizeDeclaration,
} from "@/lib/tax-declarations";
import { handleUploadTaxProof } from "@/lib/tax.functions";

describe("amounts the declaration server accepts", () => {
  it("refuses what the screen refuses", () => {
    for (const amount of ["1e5", "0x10", true, "ten"])
      expect(() =>
        normalizeDeclaration({ regime: "old", section_80c: amount }),
      ).toThrow("Section 80C must be zero or more.");
  });

  it("still reads grouped amounts", () => {
    expect(
      normalizeDeclaration({ regime: "old", section_80c: "1,50,000" })
        .section_80c,
    ).toBe(150000);
  });
});

describe("the amount on a proof", () => {
  const upload = (amount: unknown) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      insert: async () => ({ error: null }),
    };
    return handleUploadTaxProof(
      { from: () => chain },
      "emp-1",
      {
        financialYear: "2026-27",
        section: "section_80c",
        fileName: "receipt.pdf",
        fileUrl: "emp-1/receipt.pdf",
        amount: amount as number,
      },
      "2026-12-30",
    );
  };

  it("cannot be negative or anything but a number", async () => {
    for (const amount of [-1, NaN, Infinity, "1e5"])
      await expect(upload(amount)).rejects.toThrow(
        "Enter the claimed amount as a number, zero or more.",
      );
  });

  it("can be left out or be a normal number", async () => {
    expect((await upload(50000)).document.amount).toBe(50000);
    expect((await upload(undefined)).ok).toBe(true);
  });
});

const screen = (isHr: boolean, financialYear: string) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{ ...DEFAULT_DECLARATION, regime: "old" }}
        readOnly={isHr}
        isHr={isHr}
        saving={false}
        onSave={() => {}}
        financialYear={financialYear}
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );

describe("a year whose tax rates are not in yet", () => {
  it("asks only HR to go to the accountant", () => {
    expect(screen(true, "2027-28")).toContain("Ask your accountant");
    const employee = screen(false, "2027-28");
    expect(employee).not.toContain("Ask your accountant");
    expect(employee).toContain("Treat them as estimates");
  });
});

describe("the label on HR's note", () => {
  it("says the employee will read it", () => {
    expect(screen(true, "2026-27")).toContain(
      "Note to the employee (optional)",
    );
  });
});
