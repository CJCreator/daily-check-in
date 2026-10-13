import { describe, expect, it } from "bun:test";
import {
  exportPayrollRunSummaryFn,
  exportEpfEcrFn,
  exportEsicReturnFn,
  exportPtReturnFn,
  exportForm24QFn,
} from "@/lib/payroll-reports.functions";

describe("Payroll Reports Server Functions Contract", () => {
  it("exports all required statutory and summary report functions", () => {
    expect(typeof exportPayrollRunSummaryFn).toBe("function");
    expect(typeof exportEpfEcrFn).toBe("function");
    expect(typeof exportEsicReturnFn).toBe("function");
    expect(typeof exportPtReturnFn).toBe("function");
    expect(typeof exportForm24QFn).toBe("function");
  });
});
