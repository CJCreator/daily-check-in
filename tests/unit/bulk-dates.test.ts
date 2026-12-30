import { describe, expect, test } from "bun:test";

import { readSheetDate } from "../../src/lib/bulk-dates";

describe("item 72/74: spreadsheet dates are read the Indian way", () => {
  test("DD/MM/YYYY and DD-MM-YYYY are day first", () => {
    expect(readSheetDate("01/09/2026")).toBe("2026-09-01");
    expect(readSheetDate("5-1-2027")).toBe("2027-01-05");
    expect(readSheetDate("26/01/2027")).toBe("2027-01-26");
    expect(readSheetDate(" 29/02/2028 ")).toBe("2028-02-29");
  });

  test("YYYY-MM-DD is kept as written", () => {
    expect(readSheetDate("2026-09-01")).toBe("2026-09-01");
  });

  test("impossible dates, two-digit years and other shapes are refused", () => {
    for (const bad of [
      "31/02/2026",
      "29/02/2027",
      "2026-13-01",
      "01/09/26",
      "09/26/2026",
      "2026/09/01",
      "01/09-2026",
      "1 Sep 2026",
      "September 1, 2026",
      "46266",
      "0026-09-01",
      "",
    ])
      expect([bad, readSheetDate(bad)]).toEqual([bad, null]);
  });
});

describe("item 72: bulk onboarding join date", () => {
  const existing = {
    byEmail: new Map(),
    byCode: new Set<string>(),
    teamsByName: new Map(),
    hrEmails: new Set<string>(),
    hrEmployeeIds: [],
    locations: [],
  };
  const check = async (joinDate: string) => {
    const { checkRow } =
      await import("../../src/lib/bulk-onboarding.functions");
    return checkRow(
      {
        name: "Test Person",
        email: "test.person@example.com",
        employee_code: "EMP-1",
        join_date: joinDate,
      },
      existing,
      { isHr: true, managedTeamIds: [] },
      { emails: new Set(), codes: new Set() },
    );
  };

  test("01/09/2026 is 1 September, not 9 January", async () => {
    expect((await check("01/09/2026")).resolved?.joinDate).toBe("2026-09-01");
  });

  test("an impossible or two-digit-year date is refused, naming the column", async () => {
    for (const bad of ["31/02/2026", "01/09/26", "09/13/2026"]) {
      const { errors, resolved } = await check(bad);
      expect(resolved).toBeNull();
      expect(errors["join_date"]).toContain("Join Date");
      expect(errors["join_date"]).toContain("DD/MM/YYYY");
    }
  });
});

describe("item 72: bulk salary effective date", () => {
  test("is read day first and refused when impossible", async () => {
    const { checkRow } = await import("../../src/lib/bulk-salaries.functions");
    const person = {
      id: "p1",
      name: "Test Person",
      email: "test.person@example.com",
      code: "emp-1",
      active: true,
      teamId: null,
      joinDate: "2026-01-01",
      baseSalary: 50000,
      latestRevision: null,
    };
    const people = {
      byEmail: new Map([[person.email, person]]),
      byCode: new Map([[person.code, person]]),
    };
    const check = (effective_from: string) =>
      checkRow(
        { employee_code: "EMP-1", base_salary: "60000", effective_from },
        people,
        new Set(),
        { all: true, teamIds: [] },
        "2026-12-30",
      );

    expect(check("01/10/2026").resolved?.effectiveFrom).toBe("2026-10-01");
    expect(check("31/09/2026").errors["effective_from"]).toContain(
      "Effective From",
    );
  });
});
