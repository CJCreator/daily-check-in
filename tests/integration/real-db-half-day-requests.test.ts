/**
 * Issue 34 (migration 0170): one request per half of a day. Runs against a real Postgres
 * (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

function book(...slots: string[]) {
  return asRole("owner", async (tx, f) => {
    for (const slot of slots) {
      await tx`
        INSERT INTO public.leave_requests (employee_id, code_id, date, slot, status)
        VALUES (${f.employeeId}, ${f.attendanceCodeId}, '2026-11-10', ${slot}, 'pending')`;
    }
    return slots.length;
  });
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "half-day leave requests (0170)",
  () => {
    test("morning and afternoon on the same day are both accepted", async () => {
      expect(await book("first_half", "second_half")).toBe(2);
    });

    for (const pair of [
      ["full_day", "first_half"],
      ["full_day", "second_half"],
      ["first_half", "full_day"],
      ["second_half", "full_day"],
      ["full_day", "full_day"],
      ["first_half", "first_half"],
      ["second_half", "second_half"],
    ]) {
      test(`${pair[0]} then ${pair[1]} is refused`, async () => {
        await expect(book(...pair)).rejects.toThrow("duplicate key");
      });
    }
  },
);
