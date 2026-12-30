import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assertLeaveRequestsMatchDays } from "@/lib/attendance-correction.server";
import { fakeDb, failReads } from "./job-fakes";

// An attendance override takes a leave request ID from the browser. It may only
// withdraw a request of the same person on the same day.
const seed = () =>
  fakeDb({
    leave_requests: [
      { id: "mine", employee_id: "emp-a", date: "2026-11-10" },
      { id: "theirs", employee_id: "emp-b", date: "2026-11-10" },
      { id: "other-day", employee_id: "emp-a", date: "2026-11-11" },
    ],
  });

const claim = (requestId: string | null) => ({
  requestId,
  employeeId: "emp-a",
  date: "2026-11-10",
});

describe("leave request IDs sent with an attendance override", () => {
  test("the person's own request on that day passes", async () => {
    await assertLeaveRequestsMatchDays(seed().client, [claim("mine")]);
  });

  test("no ID at all passes", async () => {
    await assertLeaveRequestsMatchDays(seed().client, [claim(null)]);
  });

  for (const id of ["theirs", "other-day", "no-such-request"]) {
    test(`refuses ${id}`, async () => {
      await expect(
        assertLeaveRequestsMatchDays(seed().client, [claim(id)]),
      ).rejects.toThrow("does not belong");
    });
  }

  test("a failed read refuses the change", async () => {
    await expect(
      assertLeaveRequestsMatchDays(failReads(seed().client, "leave_requests"), [
        claim("mine"),
      ]),
    ).rejects.toThrow();
  });

  test("both override functions check before either write path", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../src/lib/approvals.functions.ts"),
      "utf8",
    );
    for (const name of [
      "overrideAttendanceEntry",
      "batchOverrideAttendanceEntries",
    ]) {
      const start = source.indexOf(`export const ${name} = createServerFn`);
      const next = source.indexOf("export const ", start + 1);
      const body = source.slice(start, next === -1 ? undefined : next);
      const check = body.indexOf("await assertLeaveRequestsMatchDays(");
      expect(check).toBeGreaterThan(0);
      expect(check).toBeLessThan(body.indexOf("applyAttendanceOverrides("));
    }
  });
});
