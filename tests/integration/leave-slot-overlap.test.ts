/**
 * Migration 0149 (BE-AL-09): allow morning and afternoon half-day leave requests on one date,
 * while preventing full-day + half-day, two full-day, or duplicate same-slot active requests.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Tx = postgres.TransactionSql;
type LeaveSlot = "full_day" | "first_half" | "second_half";

const TEST_DATE = "2026-10-15";

async function insertLeave(
  tx: Tx,
  fixture: Fixture,
  slot: LeaveSlot,
  status: "pending" | "approved" = "pending",
): Promise<string> {
  const [{ id }] = await tx`
    INSERT INTO public.leave_requests (employee_id, code_id, date, slot, status)
    VALUES (${fixture.employeeId}, ${fixture.attendanceCodeId}, ${TEST_DATE}, ${slot}, ${status})
    RETURNING id`;
  return id as string;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: leave request slot overlap rules (0149)",
  () => {
    test("first_half and second_half on the same date both save", async () => {
      const ids = await asRole("service_role", async (tx: Tx, f: Fixture) => {
        const firstId = await insertLeave(tx, f, "first_half");
        const secondId = await insertLeave(tx, f, "second_half");
        return [firstId, secondId];
      });
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBeTruthy();
      expect(ids[1]).toBeTruthy();
      expect(ids[0]).not.toBe(ids[1]);
    });

    test("full_day followed by half-day on the same date fails", async () => {
      await expect(
        asRole("service_role", async (tx: Tx, f: Fixture) => {
          await insertLeave(tx, f, "full_day");
          await insertLeave(tx, f, "first_half");
        }),
      ).rejects.toThrow(/conflicts with an existing active leave request/i);
    });

    test("half-day followed by full_day on the same date fails", async () => {
      await expect(
        asRole("service_role", async (tx: Tx, f: Fixture) => {
          await insertLeave(tx, f, "first_half");
          await insertLeave(tx, f, "full_day");
        }),
      ).rejects.toThrow(/conflicts with an existing active leave request/i);
    });

    test("two full_day requests on the same date fail", async () => {
      await expect(
        asRole("service_role", async (tx: Tx, f: Fixture) => {
          await insertLeave(tx, f, "full_day");
          await insertLeave(tx, f, "full_day");
        }),
      ).rejects.toThrow(
        /conflicts with an existing active leave request|duplicate key/i,
      );
    });

    test("two requests for the same half-day slot on the same date fail", async () => {
      await expect(
        asRole("service_role", async (tx: Tx, f: Fixture) => {
          await insertLeave(tx, f, "first_half");
          await insertLeave(tx, f, "first_half");
        }),
      ).rejects.toThrow(/duplicate key|leave_requests_active_slot/i);
    });
  },
);
