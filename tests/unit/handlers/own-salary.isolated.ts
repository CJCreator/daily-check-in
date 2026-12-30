import { beforeEach, describe, expect, test } from "bun:test";

import { caller, EMP, reset, seedPeople, state, UID } from "./harness";

const { recordSalaryRevision, voidSalaryRevision } =
  (await import("../../../src/lib/employee.functions")) as any;
const { commitSalaryBatch } =
  (await import("../../../src/lib/bulk-salaries.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
  state.rpcResults["record_salary_revision"] = { arrears_line_ids: [] };
  state.rpcResults["void_salary_revision"] = {
    restored_salary: 1,
    draft_runs_flagged: 0,
    draft_settlement: false,
  };
});

function secondHr(over: object = {}) {
  state.tables["employees"]!.push({
    id: EMP.hr2,
    user_id: UID.hr2,
    name: "Test hr2",
    status: "active",
    active: true,
    exit_date: null,
    ...over,
  });
  state.tables["user_roles"]!.push({ user_id: UID.hr2, role: "hr_admin" });
}

const revise = (employeeId: string) =>
  recordSalaryRevision({
    data: {
      employeeId,
      newBaseSalary: 90000,
      effectiveFrom: "2026-12-01",
      reason: "Annual increment",
    },
    context: caller(UID.hr),
  });
const withdraw = () =>
  voidSalaryRevision({
    data: { employeeId: EMP.hr, revisionId: EMP.hr, reason: "Typed wrong" },
    context: caller(UID.hr),
  });
const notices = () => state.tables["notifications"] ?? [];

describe("HR's own salary with a second HR person", () => {
  beforeEach(() => secondHr());

  test("cannot be recorded or withdrawn by themselves", async () => {
    await expect(revise(EMP.hr)).rejects.toThrow("Another HR person");
    await expect(withdraw()).rejects.toThrow("Another HR person");
    expect(state.rpcCalls).toEqual([]);
  });

  test("someone else's salary is unaffected", async () => {
    await revise(EMP.staff);
    expect(state.rpcCalls).toContain("record_salary_revision");
    expect(notices()).toEqual([]);
  });
});

describe("the only active HR person", () => {
  test("may record and withdraw their own, and each Admin is told without the amount", async () => {
    await revise(EMP.hr);
    await withdraw();
    expect(notices().map((n) => [n["user_id"], n["type"]])).toEqual([
      [UID.admin, "own_salary_changed"],
      [UID.admin, "own_salary_changed"],
    ]);
    for (const n of notices()) expect(n["message"]).not.toMatch(/90|₹/);
  });

  test("an HR person whose last working day has passed does not count", async () => {
    secondHr({ exit_date: "2020-01-01" });
    await revise(EMP.hr);
    expect(state.rpcCalls).toContain("record_salary_revision");
  });
});

test("a bulk upload cannot change the uploader's own salary", async () => {
  secondHr();
  state.tables["bulk_upload_batches"] = [
    { id: "b1", kind: "salaries", uploaded_by: UID.hr },
  ];
  const raw_data = {
    email: "hr@example.com",
    base_salary: "90000",
    effective_from: "2026-12-01",
  };
  state.tables["bulk_upload_rows"] = [
    {
      id: "r1",
      batch_id: "b1",
      row_number: 2,
      raw_data,
      validation_status: "valid",
      committed_employee_id: null,
    },
  ];
  const result = await commitSalaryBatch({
    data: { batchId: "b1", rowNumbers: [] },
    context: caller(UID.hr),
  });
  expect(result.failed[0].error).toContain("Another HR person");
  expect(state.rpcCalls).not.toContain("record_salary_revision");
  expect(
    state.tables["employees"]!.find((r) => r["id"] === EMP.hr)!["base_salary"],
  ).toBe(60000);
});

test("a bulk row with no date cannot change the uploader's own salary either", async () => {
  secondHr();
  // Already on this salary by history, so the row only brings the stored figure into line.
  state.tables["employee_salary_history"] = [
    {
      id: "h1",
      employee_id: EMP.hr,
      effective_from: "2026-01-01",
      base_salary: 90000,
    },
  ];
  state.tables["bulk_upload_batches"] = [
    { id: "b1", kind: "salaries", uploaded_by: UID.hr },
  ];
  state.tables["bulk_upload_rows"] = [
    {
      id: "r1",
      batch_id: "b1",
      row_number: 2,
      raw_data: { email: "hr@example.com", base_salary: "90000" },
      validation_status: "valid",
      committed_employee_id: null,
    },
  ];
  const result = await commitSalaryBatch({
    data: { batchId: "b1", rowNumbers: [] },
    context: caller(UID.hr),
  });
  expect(result.failed[0].error).toContain("Another HR person");
  expect(
    state.tables["employees"]!.find((r) => r["id"] === EMP.hr)!["base_salary"],
  ).toBe(60000);
});
