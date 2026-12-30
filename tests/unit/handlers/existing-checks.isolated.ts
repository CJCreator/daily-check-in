import { beforeEach, describe, expect, test } from "bun:test";

import { caller, EMP, reset, seedPeople, state, UID } from "./harness";

const { saveEmployee, voidSalaryRevision, createTeam } =
  (await import("../../../src/lib/employee.functions")) as any;
const { parseBulkUploadFile, parseHolidayUploadFile } =
  (await import("../../../src/lib/bulk-upload.functions")) as any;
const { createDocumentLink } =
  (await import("../../../src/lib/secure-document-link.functions")) as any;
const { saveCompanyProfile } =
  (await import("../../../src/lib/company.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
});

const row = (table: string, id: unknown) =>
  state.tables[table]!.find((r) => r["id"] === id)!;

describe("item 57: permission is checked before a spreadsheet is decoded", () => {
  const garbage = "%%% not base64 %%%";
  test("an employee sending an unreadable file is refused for permission", async () => {
    for (const specKey of ["employees", "salaries"])
      await expect(
        parseBulkUploadFile({
          data: { contentBase64: garbage, specKey },
          context: caller(UID.staff),
        }),
      ).rejects.toThrow(/not allowed|Only HR/);
    await expect(
      parseHolidayUploadFile({
        data: { contentBase64: garbage },
        context: caller(UID.staff),
      }),
    ).rejects.toThrow("Only HR");
  });
  test("HR sending the same file is told it could not be read", async () => {
    await expect(
      parseBulkUploadFile({
        data: { contentBase64: garbage, specKey: "employees" },
        context: caller(UID.hr),
      }),
    ).rejects.toThrow("could not be read");
  });
});

describe("item 6: withdrawing a revision", () => {
  test("needs salary permission, then a two-step session, before the database is asked", async () => {
    const data = {
      employeeId: EMP.staff,
      revisionId: EMP.staff,
      reason: "Typed wrong",
    };
    await expect(
      voidSalaryRevision({ data, context: caller(UID.staff) }),
    ).rejects.toThrow("salary permission");
    await expect(
      voidSalaryRevision({ data, context: caller(UID.hr, "aal1") }),
    ).rejects.toThrow("Two-Step");
    expect(state.rpcCalls).toEqual([]);
    state.rpcResults["void_salary_revision"] = {
      restored_salary: 1,
      draft_runs_flagged: 0,
      draft_settlement: false,
    };
    await voidSalaryRevision({ data, context: caller(UID.hr) });
    expect(state.rpcCalls).toEqual(["void_salary_revision"]);
  });
});

test("item 48: creating a document link needs a two-step session", async () => {
  await expect(
    createDocumentLink({
      data: {
        employeeId: EMP.staff,
        documents: [{ kind: "form16", financialYear: "2025-26" }],
        expiresInDays: 7,
      },
      context: caller(UID.hr, "aal1"),
    }),
  ).rejects.toThrow("Two-Step");
});

test("item 73: the TAN typed on the company profile is saved", async () => {
  state.tables["company_profile"] = [{ id: 1, legal_name: "Test Company" }];
  await saveCompanyProfile({
    data: { legal_name: "Test Company", tan: "blra12345b" },
    context: caller(UID.hr),
  });
  expect(state.tables["company_profile"]!.at(-1)!["tan"]).toBe("BLRA12345B");
});

describe("item 76", () => {
  const added = {
    name: "New Person",
    email: "new.person@example.com",
    join_date: "2026-01-05",
  };
  test("a new account keeps the gender given", async () => {
    await saveEmployee({
      data: { ...added, gender: "female" },
      context: caller(UID.hr),
    });
    expect(
      state.tables["employees"]!.find((r) => r["email"] === added.email)![
        "gender"
      ],
    ).toBe("female");
  });
  test("a gender that is not on the list is refused", async () => {
    await expect(
      (async () =>
        saveEmployee({
          data: { ...added, gender: "unknown" },
          context: caller(UID.hr),
        }))(),
    ).rejects.toThrow("gender");
    expect(row("employees", EMP.staff)["gender"]).toBeUndefined();
  });
});

test("item 82: a team name with an underscore is not taken for a similar one", async () => {
  state.tables["teams"] = [{ id: "t1", name: "Ops.A" }];
  await createTeam({ data: { name: "Ops_A" }, context: caller(UID.hr) });
  expect(state.tables["teams"]!.map((t) => t["name"])).toEqual([
    "Ops.A",
    "Ops_A",
  ]);
});
