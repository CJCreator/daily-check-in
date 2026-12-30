import { describe, expect, test } from "bun:test";

import { buildEmployeeDraft } from "../../src/features/employees/employee-draft";
import { EMPLOYEE_BULK_SPEC } from "../../src/lib/bulk-employees";
import { parseSaveEmployeeInput } from "../../src/lib/employee.functions";

const person = {
  id: "e1",
  name: "Test Person",
  email: "test.person@example.com",
  join_date: "2026-01-01",
};
const check = async (gender: string) => {
  const { checkRow } = await import("../../src/lib/bulk-onboarding.functions");
  return checkRow(
    {
      name: "Test Person",
      email: "test.person@example.com",
      employee_code: "EMP-1",
      join_date: "2026-09-01",
      gender,
    },
    {
      byEmail: new Map(),
      byCode: new Set(),
      teamsByName: new Map(),
      hrEmails: new Set(),
      hrEmployeeIds: [],
      locations: [],
    },
    { isHr: true, managedTeamIds: [] },
    { emails: new Set(), codes: new Set() },
  );
};

describe("item 76: gender can be recorded", () => {
  test("the upload takes it, optionally, as the tax rule compares it", async () => {
    expect((await check("Female")).resolved?.gender).toBe("female");
    expect((await check("")).resolved?.gender).toBeNull();
    expect((await check("F?")).errors["gender"]).toContain("female");
  });

  test("an old template without the column still loses its example row", () => {
    const column = EMPLOYEE_BULK_SPEC.columns.find((c) => c.key === "gender");
    expect([column?.example, column?.hint]).toEqual(["", undefined]);
  });

  test("the edit form loads it and saves it", () => {
    const draft = buildEmployeeDraft({
      employee: person as never,
      roles: [],
      canEditTeam: true,
      statutory: { id: "e1", gender: "female" } as never,
    });
    expect(draft.gender).toBe("female");
    expect(parseSaveEmployeeInput({ ...person, gender: "Female" }).gender).toBe(
      "female",
    );
  });
});
