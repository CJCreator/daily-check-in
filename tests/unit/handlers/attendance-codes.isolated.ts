import { beforeEach, expect, test } from "bun:test";

import { caller, reset, seedPeople, state, UID } from "./harness";

const { saveAttendanceCode } =
  (await import("../../../src/lib/codes.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
  state.tables["attendance_codes"] = ["P", "WO", "WFH", "CL"].map(
    (short_code) => ({ id: short_code, short_code }),
  );
});

const create = (short_code: string) =>
  saveAttendanceCode({
    data: { short_code, label: "New", color: "blue", requires_approval: false },
    context: caller(UID.hr),
  });
const codes = () =>
  state.tables["attendance_codes"]!.map((c) => c["short_code"]);

test("a code already in use is refused", async () => {
  await expect(create("wo")).rejects.toThrow("already exists");
});
test("a new code with an underscore is not mistaken for WO", async () => {
  await create("W_");
  expect(codes()).toContain("W_");
});
test("a new code with a percent sign is not mistaken for the others", async () => {
  await create("W%");
  expect(codes()).toContain("W%");
});
