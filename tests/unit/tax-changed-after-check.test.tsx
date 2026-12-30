import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import {
  DEFAULT_DECLARATION,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import {
  handleListChangedDeclarations,
  handleSaveTaxDeclaration,
  rowToDeclaration,
} from "@/lib/tax.functions";

const MARK = "Changed after HR&#x27;s check";

function screen(declaration: Partial<DeclarationFields>, readOnly: boolean) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{ ...DEFAULT_DECLARATION, regime: "old", ...declaration }}
        readOnly={readOnly}
        isHr={readOnly}
        saving={false}
        onSave={() => {}}
        financialYear="2026-27"
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );
}

describe("changed after HR's check, on the open declaration", () => {
  const flagged = {
    verification_status: "verified" as const,
    changed_after_check: true,
  };

  it("tells the employee and HR", () => {
    expect(screen(flagged, false)).toContain(MARK);
    expect(screen(flagged, true)).toContain(MARK);
  });

  it("says nothing otherwise", () => {
    expect(screen({ verification_status: "verified" }, false)).not.toContain(
      MARK,
    );
  });
});

describe("changed after HR's check, without the old claims of approval", () => {
  const changed = {
    verification_status: "verified" as const,
    changed_after_check: true,
    section_80c: 150000,
    section_80c_verified: 150000,
    section_80d: 25000,
    section_80d_verified: 0,
    annual_rent_paid: 90000,
    annual_rent_paid_verified: 0,
  };

  it("does not say everything is approved, or show a nil approval", () => {
    const html = screen(changed, false);
    expect(html).not.toContain("approved by HR.");
    expect(html).not.toContain("Verified by HR</");
    expect(html).not.toMatch(/Verified by HR: ₹(<!-- -->)?0</);
    expect(html).toContain("Verified by HR: ₹");
  });

  it("shows HR which claims are more than was approved", () => {
    const html = screen(changed, true);
    expect(html).toContain("Claimed ₹25,000, more than approved");
    expect(html).toContain("Claimed ₹90,000, more than approved");
    expect(html).not.toContain("Claimed ₹1,50,000, more than approved");
  });
});

describe("what counts as changed after HR's check", () => {
  const row = (verification_status: string, verified_at: string | null) =>
    rowToDeclaration({ verification_status, verified_at } as never)
      .changed_after_check;

  it("is a checked declaration whose check stamp was cleared by a change", () => {
    expect(row("verified", null)).toBe(true);
    expect(row("partially_verified", null)).toBe(true);
    expect(row("rejected", null)).toBe(true);
    expect(row("verified", "2026-12-01T00:00:00Z")).toBe(false);
    expect(row("pending", null)).toBe(false);
  });
});

const saved = {
  regime: "old",
  section_80c: "150000.00",
  section_80d: 0,
  section_80ccd_1b: 0,
  section_80e: 0,
  section_80g: 0,
  section_80tta: 0,
  section_24b: 0,
  annual_rent_paid: 0,
  landlord_pan: null,
  metro_city: false,
  other_exemptions: 0,
};

async function save(
  change: Partial<DeclarationFields>,
  readError: unknown = null,
) {
  let written: Record<string, unknown> | undefined;
  const db = {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () =>
          table === "employee_tax_declarations"
            ? { data: readError ? null : saved, error: readError }
            : { data: null, error: null },
        upsert: async (values: Record<string, unknown>) => {
          written = values;
          return { error: null };
        },
        insert: async () => ({ error: null }),
      };
      return chain;
    },
  };
  await handleSaveTaxDeclaration(
    db,
    "emp-1",
    {
      financialYear: "2026-27",
      declaration: {
        ...DEFAULT_DECLARATION,
        regime: "old",
        section_80c: 150000,
        ...change,
      },
    },
    "2026-12-30",
  );
  return written;
}

describe("saving a checked declaration", () => {
  it("keeps HR's check stamp when nothing was changed", async () => {
    const written = await save({});
    expect(written).toBeDefined();
    expect(written).not.toHaveProperty("verified_at");
    expect(written).not.toHaveProperty("verified_by");
  });

  it("clears it when a figure or a choice changes", async () => {
    for (const change of [
      { section_80d: 25000 },
      { metro_city: true },
      { regime: "new" as const },
      { landlord_pan: "ABCDE1234F" },
    ])
      expect(await save(change)).toMatchObject({
        verified_at: null,
        verified_by: null,
      });
  });

  it("stops when the saved declaration cannot be read", async () => {
    await expect(save({}, { message: "boom" })).rejects.toThrow(
      "Could not save employee tax declarations.",
    );
  });
});

describe("changed after HR's check, on HR's list", () => {
  const db = (result: { data: unknown; error: unknown }) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      is: () => chain,
      order: () => chain,
      range: async () => result,
    };
    return { from: () => chain };
  };

  it("returns the employees to mark", async () => {
    expect(
      await handleListChangedDeclarations(
        db({ data: [{ employee_id: "emp-1" }], error: null }),
        "2026-27",
      ),
    ).toEqual(["emp-1"]);
  });

  it("says so when the read fails", async () => {
    await expect(
      handleListChangedDeclarations(
        db({ data: null, error: { message: "boom" } }),
        "2026-27",
      ),
    ).rejects.toThrow("Could not load this list.");
  });
});
