/**
 * Employee save guards: PAN, IFSC and account number are checked, blanks never wipe stored
 * statutory details, and archived (alumni) employees can't be edited.
 */
import { describe, expect, test } from "bun:test";

import {
  ACCOUNT_NUMBER_MESSAGE,
  IFSC_MESSAGE,
  PAN_MESSAGE,
  isEmployeeArchived,
  validateStatutoryFields,
  withoutBlankStatutory,
} from "../../src/lib/employee.functions";
import { planSalaryGuardedFields } from "../../src/lib/bank-detail-change.server";

describe("validateStatutoryFields", () => {
  test("accepts well formed values and blanks", () => {
    expect(
      validateStatutoryFields({
        pan: "abcde1234f",
        bank_ifsc: "hdfc0001234",
        bank_account_number: "123456789",
      }),
    ).toEqual({});
    expect(validateStatutoryFields({ pan: "", bank_ifsc: null })).toEqual({});
  });

  test("rejects a bad PAN, IFSC and account number with plain messages", () => {
    expect(
      validateStatutoryFields({
        pan: "ABCDE12345",
        bank_ifsc: "HDFC1001234",
        bank_account_number: "12345678",
      }),
    ).toEqual({
      pan: PAN_MESSAGE,
      bank_ifsc: IFSC_MESSAGE,
      bank_account_number: ACCOUNT_NUMBER_MESSAGE,
    });
  });

  test("account number limits are 9 and 18 digits, digits only", () => {
    const ok = (n: string) =>
      validateStatutoryFields({ bank_account_number: n })
        .bank_account_number === undefined;
    expect(ok("123456789")).toBe(true);
    expect(ok("123456789012345678")).toBe(true);
    expect(ok("1234567890123456789")).toBe(false);
    expect(ok("1234 56789")).toBe(false);
    expect(ok("12345678A")).toBe(false);
  });
});

describe("no blank wipes", () => {
  test("blank PAN and bank values are dropped from an edit", () => {
    const out = withoutBlankStatutory({
      name: "A",
      pan: null,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
      bank_account_holder_name: null,
    });
    expect(out).toEqual({ name: "A" });
  });

  test("filled values are kept", () => {
    expect(withoutBlankStatutory({ pan: "ABCDE1234F" })).toEqual({
      pan: "ABCDE1234F",
    });
  });

  test("a stored PAN and bank survive a blank save by a salary editor", () => {
    const before = {
      pan: "ABCDE1234F",
      bank_name: "HDFC",
      bank_account_number: "123456789",
      bank_ifsc: "HDFC0001234",
      bank_account_holder_name: "A",
    };
    const plan = planSalaryGuardedFields(
      withoutBlankStatutory({
        name: "A",
        pan: null,
        bank_name: null,
        bank_account_number: null,
        bank_ifsc: null,
        bank_account_holder_name: null,
      }),
      { canEditSalary: true, before },
    );
    expect(plan.bankChange).toBeNull();
    expect("pan" in plan.payload).toBe(false);
  });
});

describe("archived employees", () => {
  test("alumni, settled, archived and deleted rows are refused", () => {
    expect(isEmployeeArchived({ offboarding_status: "alumni" })).toBe(true);
    expect(
      isEmployeeArchived({ offboarding_status: "settled_and_archived" }),
    ).toBe(true);
    expect(isEmployeeArchived({ is_archived: true })).toBe(true);
    expect(isEmployeeArchived({ deleted_at: "2026-01-01T00:00:00Z" })).toBe(
      true,
    );
  });

  test("active and in-notice employees are editable", () => {
    expect(isEmployeeArchived({ offboarding_status: "active" })).toBe(false);
    expect(isEmployeeArchived({ is_archived: false, deleted_at: null })).toBe(
      false,
    );
    expect(isEmployeeArchived(undefined)).toBe(false);
  });
});
