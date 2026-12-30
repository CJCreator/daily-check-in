import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import {
  DEFAULT_DECLARATION,
  type DeclarationFields,
} from "@/lib/tax-declarations";

function render(declaration: Partial<DeclarationFields>, asHr = true) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{ ...DEFAULT_DECLARATION, regime: "old", ...declaration }}
        readOnly={asHr}
        isHr={asHr}
        saving={false}
        onSave={() => {}}
        financialYear="2026-27"
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );
}

function boxValue(html: string, id: string): string | undefined {
  const tag = html.match(new RegExp(`<input[^>]*\\sid="${id}"[^>]*>`))?.[0];
  return tag?.match(/\svalue="([^"]*)"/)?.[1];
}

describe("reopening HR's tax check", () => {
  it("shows the claimed amounts while the check is pending", () => {
    const html = render({
      section_80c: 25000,
      annual_rent_paid: 60000,
      verification_status: "pending",
    });
    expect(boxValue(html, "hr-section_80c")).toBe("25000");
    expect(boxValue(html, "hr-rent")).toBe("60000");
  });

  it("keeps a refused claim at zero after a partial approval", () => {
    const html = render({
      section_80c: 25000,
      section_80c_verified: 0,
      section_80d: 20000,
      section_80d_verified: 15000,
      annual_rent_paid: 60000,
      annual_rent_paid_verified: 0,
      verification_status: "partially_verified",
    });
    expect(boxValue(html, "hr-section_80c")).toBe("0");
    expect(boxValue(html, "hr-section_80d")).toBe("15000");
    expect(boxValue(html, "hr-rent")).toBe("0");
  });

  it("keeps every amount at zero after the proofs were rejected", () => {
    const html = render({
      section_80c: 25000,
      verification_status: "rejected",
    });
    expect(boxValue(html, "hr-section_80c")).toBe("0");
  });

  it("shows HR a claim raised after the check as more than approved, not as approved", () => {
    const html = render({
      section_80c: 90000,
      section_80c_verified: 25000,
      verification_status: "verified",
      changed_after_check: true,
    });
    expect(boxValue(html, "hr-section_80c")).toBe("25000");
    expect(html).toContain("Claimed ₹90,000, more than approved");
  });
});
