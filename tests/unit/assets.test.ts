import { describe, expect, test } from "bun:test";
import {
  assignBlockedReason,
  canAssign,
  isOpenAssignment,
  manualStatusOptions,
  parseRecoveredValue,
  returnCheckpointName,
} from "@/lib/assets";

describe("asset helpers", () => {
  test("an assignment is open until returned or recovered", () => {
    expect(isOpenAssignment({ returned_on: null, recovered_on: null })).toBe(
      true,
    );
    expect(
      isOpenAssignment({ returned_on: "2026-01-02", recovered_on: null }),
    ).toBe(false);
    expect(
      isOpenAssignment({ returned_on: null, recovered_on: "2026-01-02" }),
    ).toBe(false);
  });
  test("only an available asset can be assigned", () => {
    expect(canAssign("available")).toBe(true);
    for (const s of ["assigned", "lost", "retired"] as const) {
      expect(canAssign(s)).toBe(false);
      expect(assignBlockedReason(s)).toBeTruthy();
    }
    expect(assignBlockedReason("available")).toBeNull();
  });
  test("assigned is never a manual status", () => {
    expect(manualStatusOptions("assigned")).toEqual([]);
    expect(manualStatusOptions("available")).toEqual(["lost", "retired"]);
    expect(manualStatusOptions("lost")).toEqual(["available", "retired"]);
  });
  test("checkpoint name", () => {
    expect(returnCheckpointName("Dell Latitude")).toBe("Return Dell Latitude");
  });
  test("recovered value parsing", () => {
    expect(parseRecoveredValue("1500.456")).toBe(1500.46);
    expect(parseRecoveredValue(0)).toBe(0);
    for (const bad of ["", "abc", -1, null, undefined, NaN])
      expect(() => parseRecoveredValue(bad)).toThrow();
  });
});
