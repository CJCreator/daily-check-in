/** The company logo is part of the letterhead a run freezes for its payslips. */
import { describe, expect, it } from "bun:test";

import { buildCompanyProfileSnapshot, payslipProfile } from "@/lib/payroll";

const live = {
  legal_name: "Acme",
  logo_url: "https://x.test/logo.png",
  logo_pdf_url: "https://x.test/logo.jpg",
};

describe("payslip company logo", () => {
  it("is frozen with the rest of the company profile", () => {
    expect(buildCompanyProfileSnapshot(live)).toMatchObject({
      logo_url: live.logo_url,
      logo_pdf_url: live.logo_pdf_url,
    });
  });

  it("comes from today's profile for a run frozen without it", () => {
    expect(payslipProfile({ legal_name: "Old Name" }, live)).toEqual({
      legal_name: "Old Name",
      logo_url: live.logo_url,
      logo_pdf_url: live.logo_pdf_url,
    });
  });

  it("keeps what the run froze, including no logo", () => {
    const frozen = { legal_name: "Acme", logo_url: null, logo_pdf_url: null };
    expect(payslipProfile(frozen, live)).toEqual(frozen);
    expect(payslipProfile(undefined, live)).toEqual(live);
    expect(payslipProfile(null, live)).toBeNull();
  });
});
