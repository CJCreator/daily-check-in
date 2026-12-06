import { describe, it, expect } from "bun:test";
import * as fnfFunctions from "@/lib/fnf.functions";
import * as payrollFunctions from "@/lib/payroll.functions";

describe("Ticket 06: Decouple Pure Server Function Re-exports from *.functions.ts", () => {
  it("does not re-export pure server helpers from fnf.functions.ts", () => {
    expect(
      (fnfFunctions as Record<string, unknown>).calculateFnfDraftCore,
    ).toBeUndefined();
    expect(
      (fnfFunctions as Record<string, unknown>).finalizeAndSettleFnfCore,
    ).toBeUndefined();
    expect(
      (fnfFunctions as Record<string, unknown>).DRAFT_FIGURES,
    ).toBeUndefined();
  });

  it("does not re-export pure server helpers from payroll.functions.ts", () => {
    expect(
      (payrollFunctions as Record<string, unknown>).isOwnerPayslipWindowOpen,
    ).toBeUndefined();
  });
});
