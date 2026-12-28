/**
 * Saving an employee writes only the fields the caller sent. A missing field keeps the stored
 * value on edit, and the create path keeps its defaults. A person whose statutory details never
 * loaded must not have blank UAN, ESI, TDS or bank values written over stored ones.
 */
import { describe, expect, test } from "bun:test";

import type { Employee } from "../../src/lib/data";
import {
  employeeSavePayload,
  parseSaveEmployeeInput,
  type SaveEmployeeInput,
} from "../../src/lib/employee.functions";
import {
  buildEmployeeDraft,
  statutoryLockReason,
  withStatutoryDetails,
} from "../../src/features/employees/employee-draft";

const base: SaveEmployeeInput = {
  id: "e1",
  name: "A",
  email: "a@x.test",
  join_date: "2024-01-01",
};

function editPayload(extra: Partial<SaveEmployeeInput> = {}) {
  return employeeSavePayload(parseSaveEmployeeInput({ ...base, ...extra }));
}

describe("an edit writes only the fields that were sent", () => {
  test("a bare edit writes name, email and join date and nothing else", () => {
    expect(Object.keys(editPayload()).sort()).toEqual(
      ["email", "join_date", "name"].sort(),
    );
  });

  test("a blank phone number is written as null, so it clears", () => {
    expect(editPayload({ phone_number: "" }).phone_number).toBeNull();
  });

  test("a sent false flag is kept", () => {
    expect(editPayload({ is_pf_eligible: false }).is_pf_eligible).toBe(false);
  });

  test("a blank PAN and IFSC are not written, so the stored values stay", () => {
    const payload = editPayload({ pan: "", bank_ifsc: "" });
    expect("pan" in payload).toBe(false);
    expect("bank_ifsc" in payload).toBe(false);
  });

  test("a blank location is not written", () => {
    expect("location_id" in editPayload({ location_id: "" })).toBe(false);
  });

  test("a sent classification is lower-cased and checked", () => {
    expect(editPayload({ classification: "Contractor" }).classification).toBe(
      "contractor",
    );
    expect(() => editPayload({ classification: "boss" })).toThrow(
      "Invalid classification",
    );
  });

  test("a sent tax regime is kept", () => {
    expect(editPayload({ tax_regime: "old" }).tax_regime).toBe("old");
  });

  test("a blank classification or tax regime counts as not sent", () => {
    const payload = editPayload({ classification: "", tax_regime: "  " });
    expect("classification" in payload).toBe(false);
    expect("tax_regime" in payload).toBe(false);
  });
});

describe("a create keeps its defaults", () => {
  const created = employeeSavePayload(
    parseSaveEmployeeInput({
      name: "A",
      email: "a@x.test",
      join_date: "2024-01-01",
    }),
  );

  test("classification, tax regime and pay frequency default", () => {
    expect(created.classification).toBe("full_time");
    expect(created.tax_regime).toBe("new");
    expect(created.pay_frequency).toBe("monthly");
  });

  test("the three eligibility flags default to true and TDS to 0", () => {
    expect(created.is_pf_eligible).toBe(true);
    expect(created.pf_capped).toBe(true);
    expect(created.is_esi_eligible).toBe(true);
    expect(created.monthly_tds).toBe(0);
  });

  test("other missing fields are null, and no location is set", () => {
    expect(created.dob).toBeNull();
    expect(created.pan).toBeNull();
    expect("location_id" in created).toBe(false);
  });
});

const employee = {
  id: "e1",
  name: "A",
  email: "a@x.test",
  join_date: "2024-01-01",
} as unknown as Employee;

describe("the edit form draft", () => {
  test("statutory_loaded is false when the statutory details have not loaded", () => {
    const draft = buildEmployeeDraft({
      employee,
      roles: [],
      canEditTeam: false,
      statutory: undefined,
    });
    expect(draft.statutory_loaded).toBe(false);
  });

  test("statutory_loaded is true when a statutory row is present", () => {
    const draft = buildEmployeeDraft({
      employee,
      roles: [],
      canEditTeam: false,
      statutory: {
        pan: "ABCDE1234F",
        uan: null,
        esi_number: null,
        monthly_tds: 0,
        bank_name: null,
        bank_account_number: null,
        bank_ifsc: null,
        bank_account_holder_name: null,
      } as never,
    });
    expect(draft.statutory_loaded).toBe(true);
  });
});

describe("statutory fields are locked until their details load", () => {
  const edit = {
    ...buildEmployeeDraft({
      employee,
      roles: [],
      canEditTeam: false,
      statutory: undefined,
    }),
  };
  const row = {
    pan: "ABCDE1234F",
    uan: "100200300400",
    esi_number: null,
    monthly_tds: 500,
    bank_name: "HDFC Bank",
    bank_account_number: "1234567890",
    bank_ifsc: "HDFC0001234",
    bank_account_holder_name: "A",
  } as never;

  test("loading shows the loading reason", () => {
    expect(statutoryLockReason({ draft: edit, status: "loading" })).toBe(
      "Loading tax and bank details",
    );
  });

  test("a failed load shows the retry reason", () => {
    expect(statutoryLockReason({ draft: edit, status: "error" })).toBe(
      "Tax and bank details could not be loaded. Close and open this form to try again.",
    );
  });

  test("a viewer without salary permission is not locked (the server reports the drop)", () => {
    expect(
      statutoryLockReason({ draft: edit, status: "not_permitted" }),
    ).toBeNull();
  });

  test("a new employee has nothing to lock", () => {
    const fresh = { ...edit, id: undefined } as never;
    expect(statutoryLockReason({ draft: fresh, status: "loading" })).toBeNull();
  });

  test("once loaded, the fields are unlocked", () => {
    const loaded = withStatutoryDetails(edit, row);
    expect(statutoryLockReason({ draft: loaded, status: "ready" })).toBeNull();
    expect(loaded.pan).toBe("ABCDE1234F");
    expect(loaded.monthly_tds).toBe("500");
    expect(loaded.statutory_loaded).toBe(true);
  });

  test("the loaded draft is the same as one built with the details present", () => {
    const built = buildEmployeeDraft({
      employee,
      roles: [],
      canEditTeam: false,
      statutory: row,
    });
    expect(withStatutoryDetails(edit, row)).toEqual(built);
  });
});
