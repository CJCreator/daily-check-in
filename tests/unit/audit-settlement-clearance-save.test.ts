/**
 * EMP-07: clearance saves. Only a real, valid change is saved; empty is an error, not ₹0; an
 * unchanged save writes nothing and keeps a prepared settlement prepared; notes are kept.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  clearanceChanges,
  normalizeClearanceUpdateInput,
} from "@/lib/fnf.functions";
import {
  recoveryAmountChanged,
  recoveryAmountError,
} from "@/features/offboarding/format";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const base = {
  clearance_id: "c1",
  settlement_id: "s1",
  status: "cleared" as const,
};

describe("normalizeClearanceUpdateInput", () => {
  it("refuses an empty, missing, negative or non-numeric amount instead of saving 0", () => {
    for (const bad of ["", "  ", "abc", -1, Number.NaN, undefined, null]) {
      expect(() =>
        normalizeClearanceUpdateInput({
          ...base,
          recovery_amount: bad as unknown as number,
        }),
      ).toThrow("Enter a recovery amount of ₹0 or more.");
    }
  });

  it("accepts 0 and decimals", () => {
    expect(
      normalizeClearanceUpdateInput({ ...base, recovery_amount: 0 })
        .recovery_amount,
    ).toBe(0);
    expect(
      normalizeClearanceUpdateInput({ ...base, recovery_amount: "1500.5" })
        .recovery_amount,
    ).toBe(1500.5);
  });

  it("refuses an unknown status", () => {
    expect(() =>
      normalizeClearanceUpdateInput({
        ...base,
        status: "done" as unknown as "cleared",
        recovery_amount: 0,
      }),
    ).toThrow("Choose Pending, Cleared or Waived.");
  });

  it("leaves notes out when they were not sent, so stored notes are kept", () => {
    expect(
      normalizeClearanceUpdateInput({ ...base, recovery_amount: 0 }).notes,
    ).toBeUndefined();
    expect(
      normalizeClearanceUpdateInput({ ...base, recovery_amount: 0, notes: "" })
        .notes,
    ).toBeNull();
    expect(
      normalizeClearanceUpdateInput({
        ...base,
        recovery_amount: 0,
        notes: " laptop ",
      }).notes,
    ).toBe("laptop");
  });
});

describe("clearanceChanges", () => {
  const current = {
    status: "cleared",
    recovery_amount: "1500.00",
    notes: "kept",
  };

  it("is empty when nothing really changed (numeric strings compared to the paisa)", () => {
    expect(
      clearanceChanges(current, { status: "cleared", recovery_amount: 1500 }),
    ).toEqual({});
  });

  it("lists only the fields that changed", () => {
    expect(
      clearanceChanges(current, { status: "cleared", recovery_amount: 1600 }),
    ).toEqual({ recovery_amount: 1600 });
    expect(
      clearanceChanges(current, { status: "waived", recovery_amount: 1500 }),
    ).toEqual({ status: "waived" });
    expect(
      clearanceChanges(current, {
        status: "cleared",
        recovery_amount: 1500,
        notes: null,
      }),
    ).toEqual({ notes: null });
  });
});

describe("updateClearanceCheckpoint handler", () => {
  const src = read("src/lib/fnf.functions.ts");
  const handler = src.slice(
    src.indexOf("export const updateClearanceCheckpoint"),
    src.indexOf("// ---------------------- SETTLEMENT CALCULATION"),
  );

  it("keeps its permission and own-settlement checks", () => {
    expect(handler).toContain('"fnf.settle"');
    expect(handler).toContain("requireHrPreparer(db, context.userId)");
    expect(handler).toContain(
      "refuseOwnSettlement(db, data.settlement_id, context.userId)",
    );
  });

  it("returns before any write or audit row when nothing changed", () => {
    const early = handler.indexOf("if (!changed) {");
    expect(early).toBeGreaterThan(-1);
    expect(handler.indexOf('.from("fnf_settlements")')).toBeGreaterThan(early);
    expect(handler.indexOf("recordCriticalAudit(")).toBeGreaterThan(early);
  });

  it("clears the preparer only when the status or amount changed", () => {
    const guard = handler.indexOf("if (figuresChanged) {");
    expect(guard).toBeGreaterThan(-1);
    expect(handler.indexOf("prepared_by_user_id: null")).toBeGreaterThan(guard);
  });
});

describe("clearance amount field", () => {
  it("treats empty as an error, not zero", () => {
    expect(recoveryAmountError("")).toContain("Use 0");
    expect(recoveryAmountError("-5")).toBe("Enter an amount of ₹0 or more.");
    expect(recoveryAmountError("0")).toBeNull();
  });

  it("enables save only for a valid, different amount", () => {
    expect(recoveryAmountChanged("1500", "1500.00")).toBe(false);
    expect(recoveryAmountChanged("1500.5", 1500)).toBe(true);
    expect(recoveryAmountChanged("", 1500)).toBe(false);
  });

  it("saves on an explicit button, not on blur, with labels and inline errors", () => {
    const dialog = read("src/features/offboarding/ClearanceDialog.tsx");
    expect(dialog).not.toContain("onBlur");
    expect(dialog).toContain('type="submit"');
    expect(dialog).toContain("htmlFor={amountId}");
    expect(dialog).toContain("aria-label={`Status for ${c.checkpoint_name}`}");
    expect(dialog).toContain("aria-invalid={error ? true : undefined}");
    expect(dialog).toContain("<FieldError id={errorId}>");
  });

  it("the hook reloads the figures after a save and always recomputes on open", () => {
    const hook = read("src/features/offboarding/useOffboarding.ts");
    const mutation = hook.slice(
      hook.indexOf("const updateClearanceMutation"),
      hook.indexOf("const saveDraftMutation"),
    );
    expect(mutation).toContain("reloadCalculation(c.settlement_id)");
    const open = hook.slice(
      hook.indexOf("const openClearanceInspector"),
      hook.indexOf("// Download PDF helpers"),
    );
    expect(open).not.toContain("if (\n      !activeCalculation ||");
    expect(open).toContain("computeDraft(");
  });
});
