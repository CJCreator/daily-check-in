import { describe, it, expect } from "bun:test";
import * as fnfFunctions from "@/lib/fnf.functions";
import * as payrollFunctions from "@/lib/payroll.functions";

describe("Ticket 06: Decouple Pure Server Function Re-exports from *.functions.ts", () => {
  it("does not re-export pure server helpers from fnf.functions.ts", () => {
    expect((fnfFunctions as any).calculateFnfDraftCore).toBeUndefined();
    expect((fnfFunctions as any).finalizeAndSettleFnfCore).toBeUndefined();
    expect((fnfFunctions as any).DRAFT_FIGURES).toBeUndefined();
  });

  it("does not re-export pure server helpers from payroll.functions.ts", () => {
    expect((payrollFunctions as any).isOwnerPayslipWindowOpen).toBeUndefined();
  });
});
