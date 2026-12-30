import { describe, expect, test } from "bun:test";

import {
  callVoidSalaryRevision,
  SALARY_VOID_UNAVAILABLE,
} from "../../src/lib/employee.functions";

const args = {
  employeeId: "e1",
  revisionId: "r1",
  actorUserId: "u1",
  reason: "Typed one zero too many",
};
const db = (result: { data: unknown; error: unknown }) =>
  ({ rpc: async () => result }) as never;

describe("item 6: withdrawing a salary revision", () => {
  test("says which update to apply when the database can't do it yet", async () => {
    await expect(
      callVoidSalaryRevision(
        db({ data: null, error: { code: "PGRST202" } }),
        args,
      ),
    ).rejects.toThrow(SALARY_VOID_UNAVAILABLE);
  });

  test("passes the database's own refusal to the user", async () => {
    await expect(
      callVoidSalaryRevision(
        db({
          data: null,
          error: { code: "P0001", message: "Already paid." },
        }),
        args,
      ),
    ).rejects.toThrow("Already paid.");
  });

  test("returns what changed", async () => {
    await expect(
      callVoidSalaryRevision(
        db({
          data: {
            restored_salary: 66000,
            draft_runs_flagged: 1,
            draft_settlement: false,
          },
          error: null,
        }),
        args,
      ),
    ).resolves.toEqual({
      restoredSalary: 66000,
      draftRunsFlagged: 1,
      draftSettlement: false,
    });
  });
});
