import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { NOTHING_APPROVED } from "../fixtures/tax-amounts";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { calculateProjectedMonthlyTds } from "@/lib/tax";
import {
  DEFAULT_DECLARATION,
  EMPTY_YTD,
  resolveTds,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import {
  handleSaveTaxDeclaration,
  handleUploadTaxProof,
  handleVerifyTaxDeclaration,
  rowToDeclaration,
  verifyInput,
} from "@/lib/tax.functions";

const FY = "2026-27";

const claims = (over: Partial<DeclarationFields> = {}): DeclarationFields => ({
  ...DEFAULT_DECLARATION,
  regime: "old",
  annual_rent_paid: 480000,
  landlord_pan: "ABCDE1234F",
  ...over,
});

/** `migrated` false is the table before update 0179: it has no claimed-tick column. */
async function world(migrated = true) {
  const db = new InMemoryTestDatabase();
  db.tables.company_profile = [{ id: 1 }];
  db.tables.employee_tax_declarations = [];
  const client = db.createClient();
  await save(client, claims());
  const row = () => db.tables.employee_tax_declarations[0];
  if (migrated) row().metro_city_claimed = null;
  return { db, client, row, read: () => rowToDeclaration(row()) };
}

const save = (client: unknown, declaration: DeclarationFields) =>
  handleSaveTaxDeclaration(
    client,
    "emp-1",
    { financialYear: FY, declaration },
    "2026-12-30",
  );
const check = (client: unknown) =>
  handleVerifyTaxDeclaration(client, "emp-hr", "user-hr", {
    employeeId: "emp-1",
    financialYear: FY,
    verifiedAmounts: { ...NOTHING_APPROVED, annual_rent_paid: 480000 },
    verificationStatus: "verified",
  });

/** April payroll: 1,00,000 a month, basic 50,000, HRA 25,000. */
const april = (declaration: DeclarationFields) =>
  calculateProjectedMonthlyTds({
    ...resolveTds({
      flatMonthlyTds: 0,
      declaration,
      ytd: { ...EMPTY_YTD },
      periodEnd: "2026-04-30",
      cutoffDate: "02-15",
    }).taxProfile!,
    currentMonthGross: 100000,
    basicWageMonthly: 50000,
    hraMonthly: 25000,
  }).annualTaxResult;

const screen = (initial: DeclarationFields, isHr: boolean) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={initial}
        readOnly={isHr}
        isHr={isHr}
        saving={false}
        onSave={() => {}}
        financialYear={FY}
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );

describe("the metro city tick after HR's check", () => {
  it("leaves pay on the tick HR checked", async () => {
    const { client, row, read } = await world();
    await check(client);
    const before = april(read());
    await save(client, claims({ metro_city: true }));
    expect(april(read())).toEqual(before);
    // Payroll and the settlement read this column directly.
    expect(row().metro_city).toBe(false);
    expect(read().metro_city).toBe(true);
    expect(read().changed_after_check).toBe(true);
  });

  it("is shown to HR and the employee as changed", async () => {
    const { client, read } = await world();
    await check(client);
    await save(client, claims({ metro_city: true }));
    expect(screen(read(), true)).toContain(
      "Metro city tick changed after your check: now ticked. Pay uses the earlier choice until you check again.",
    );
    expect(screen(read(), false)).toContain(
      "Pay still uses the metro city choice HR checked.",
    );
  });

  it("takes effect when HR checks again", async () => {
    const { client, row, read } = await world();
    await check(client);
    const before = april(read()).hraExemption;
    await save(client, claims({ metro_city: true }));
    await check(client);
    expect(row().metro_city).toBe(true);
    expect(row().metro_city_claimed).toBeNull();
    expect(april(read()).hraExemption).toBeGreaterThan(before);
  });

  it("forgets a tick that was put back", async () => {
    const { client, row, read } = await world();
    await check(client);
    await save(client, claims({ metro_city: true }));
    await save(client, claims());
    expect(row().metro_city_claimed).toBeNull();
    expect(read().metro_city).toBe(false);
  });

  it("counts at once while HR has never checked", async () => {
    const { client, row } = await world();
    await save(client, claims({ metro_city: true }));
    expect(row().metro_city).toBe(true);
    expect(row().metro_city_claimed).toBeNull();
  });

  it("works as before when update 0179 is missing", async () => {
    const { client, row, read } = await world(false);
    await check(client);
    await save(client, claims({ metro_city: true }));
    await check(client);
    expect(row().metro_city).toBe(true);
    expect(row()).not.toHaveProperty("metro_city_claimed");
    expect(read().metro_city).toBe(true);
  });
});

describe("HR saving from an older copy of the form", () => {
  const seen = (client: unknown, updatedAt: string) =>
    handleVerifyTaxDeclaration(client, "emp-hr", "user-hr", {
      employeeId: "emp-1",
      financialYear: FY,
      verifiedAmounts: { ...NOTHING_APPROVED, annual_rent_paid: 480000 },
      verificationStatus: "verified",
      seenUpdatedAt: updatedAt,
    });

  it("is refused, so the changed mark stays", async () => {
    const { client, row, read } = await world();
    await check(client);
    row().updated_at = "2026-12-30T09:00:00.000Z";
    // HR's screen is loaded here; then the employee adds 80C.
    const loaded = row().updated_at as string;
    await save(client, claims({ section_80c: 150000 }));
    await expect(seen(client, loaded)).rejects.toThrow(
      "This declaration changed while you were checking it. Reload the page and check it again.",
    );
    expect(read().changed_after_check).toBe(true);
    expect(read().section_80c_verified).toBe(0);
  });

  it("is refused from a screen that does not say which copy it loaded", () => {
    const input = {
      employeeId: "emp-1",
      financialYear: FY,
      verifiedAmounts: {},
      verificationStatus: "rejected" as const,
    };
    expect(() => verifyInput(input as never)).toThrow("Reload the page");
    expect(
      verifyInput({ ...input, seenUpdatedAt: "2026-12-30T09:00:00Z" })
        .seenUpdatedAt,
    ).toBe("2026-12-30T09:00:00Z");
  });

  it("goes through from the current copy", async () => {
    const { client, row, read } = await world();
    await save(client, claims({ section_80c: 150000 }));
    await seen(client, row().updated_at as string);
    expect(read().verification_status).toBe("verified");
  });
});

describe("a new proof on a checked form", () => {
  it("shows HR that it changed, and leaves approvals and pay alone", async () => {
    const { client, row, read } = await world();
    await check(client);
    const before = april(read());
    await handleUploadTaxProof(
      client,
      "emp-1",
      {
        financialYear: FY,
        section: "section_80c",
        fileName: "lic.pdf",
        fileUrl: "emp-1/lic.pdf",
        amount: 150000,
      },
      "2026-12-30",
    );
    expect(read().changed_after_check).toBe(true);
    expect(row().verification_status).toBe("verified");
    expect(read().annual_rent_paid_verified).toBe(480000);
    expect(april(read())).toEqual(before);
  });
});
